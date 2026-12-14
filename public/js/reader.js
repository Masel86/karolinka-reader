// Der Buch-Leser: Seiten per CSS-Spalten, Umblättern mit 3D-Effekt,
// Lesestand, Markierungen und Notizen.
import { T } from './i18n.js';
import { newId } from './store.js';
import { healHighlights } from './anchors.js';

const FONT_SIZES = [16, 17.5, 19, 21, 23, 26];
const COLOR_KEYS = ['y', 'g', 'p', 'b'];
const COLOR_NAMES = { y: 'colorY', g: 'colorG', p: 'colorP', b: 'colorB' };
const PAPER = { light: '#fbf6ee', sepia: '#f2e6cb', night: '#15111a' };
const TURN_MS = 520;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export class Reader {
  constructor({ root, book, lang, sync, prefs, savePrefs, onExit }) {
    this.root = root;
    this.book = book;
    this.lang = lang;
    this.t = T[lang];
    this.sync = sync;
    this.prefs = prefs;
    this.savePrefs = savePrefs;
    this.onExit = onExit;

    this.stage = root.querySelector('#stage');
    this.measure = root.querySelector('#measure');
    this.probe = root.querySelector('#probe');
    this.bar = root.querySelector('#rtop');
    this.titleEl = root.querySelector('#rtitle');
    this.dot = root.querySelector('#sdot');
    this.selbar = root.querySelector('#selbar');
    this.sheet = root.querySelector('#sheet');
    this.backdrop = root.querySelector('#backdrop');

    this.sections = [{ kind: 'cover', label: '', title: this.t.cover, front: book.front || [] }].concat(
      book.chapters.map((ch) => ({ kind: 'chapter', label: ch.label, title: ch.title, paras: ch.paras }))
    );
    // Zeichenzähler für die Prozentanzeige
    this.secStart = [];
    let sum = 0;
    for (const s of this.sections) {
      this.secStart.push(sum);
      if (s.kind === 'chapter') for (const p of s.paras) sum += p.x.length;
    }
    this.total = sum || 1;

    this.cur = null; // { c, page, pages, el, flow }
    this.busy = false;
    this.sheetOpen = false;
    this.pending = null; // aktuelle Textauswahl
    this.alive = true;
    this.L = null;
    this.basis = null;
  }

  /* ------------------------------------------------------------------ */
  /* Start und Ende                                                      */
  /* ------------------------------------------------------------------ */

  // Prüft, ob alle Markierungen noch auf ihrem Text sitzen (das Buch kann erweitert oder
  // geändert worden sein) und setzt sie bei Bedarf neu. Notizen gehen dabei nie verloren.
  healAnchors() {
    this.lost = new Set();
    if (this.book.fromCache) return; // alter Zwischenspeicher: nicht daran messen
    const res = healHighlights(this.book, this.sync.liveHighlights());
    for (const m of res.moved) {
      const h = this.sync.state.hl[m.id];
      if (h) this.sync.upsertHl({ ...h, c: m.c, s: m.s });
    }
    this.lost = new Set(res.lost);
  }

  async init(start) {
    this.applyPrefs();
    this.setupChrome();
    this.healAnchors();
    await this.loadFonts();
    this.layout();
    const c = start ? Math.min(Math.max(0, start.c), this.sections.length - 1) : 0;
    const built = this.buildPage(c, start && c > 0 ? { p: start.p, o: start.o } : 0);
    this.stage.replaceChildren(built.el);
    this.cur = built;
    this.afterShow(false);
    // Bei erweitertem Buch stimmt der gespeicherte Prozentwert nicht mehr: neu berechnen
    if (start && c > 0) {
      const pos = this.positionNow();
      if (Math.abs(pos.pct - (start.pct || 0)) > 0.3) this.sync.setProgress(pos);
    }
    this.bindEvents();
    this.showBars();
    this.barTimer = setTimeout(() => this.hideBars(), 2600);
  }

  destroy() {
    this.alive = false;
    clearTimeout(this.barTimer);
    clearTimeout(this.selTimer);
    clearTimeout(this.hideTimer);
    clearTimeout(this.resizeTimer);
    clearTimeout(this.sheetTimer);
    for (const [target, type, fn, opt] of this.bound || []) target.removeEventListener(type, fn, opt);
    this.bound = [];
    this.sync.flush({ keepalive: true });
    this.sync.destroy();
    this.stage.replaceChildren();
    this.measure.replaceChildren();
    this.sheet.hidden = true;
    this.sheet.classList.remove('open');
    this.backdrop.hidden = true;
    this.selbar.hidden = true;
    this.root.classList.remove('bars');
  }

  async loadFonts() {
    const sample = 'aąćęłńóśźżÄÖÜäöüß';
    const jobs = [
      document.fonts.load('400 19px Lora', sample),
      document.fonts.load('italic 400 19px Lora', sample),
      document.fonts.load('700 19px Lora', sample),
      document.fonts.load('400 40px "Alex Brush"', 'Aa'),
    ];
    await Promise.race([Promise.all(jobs).catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
  }

  applyPrefs() {
    this.root.style.setProperty('--fs', FONT_SIZES[this.prefs.fs] + 'px');
    this.root.dataset.theme = this.prefs.theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', PAPER[this.prefs.theme]);
  }

  setupChrome() {
    const t = this.t;
    const labels = { back: t.back, look: t.look, toc: t.toc, notes: t.notes };
    this.bar.querySelectorAll('[data-act]').forEach((b) => {
      const k = b.dataset.act;
      if (labels[k]) b.setAttribute('aria-label', labels[k]);
    });
    this.selbar.querySelectorAll('.dot').forEach((b) => b.setAttribute('aria-label', t[COLOR_NAMES[b.dataset.col]]));
    this.selbar.querySelector('[data-act="note"]').textContent = t.note;
    this.selbar.querySelector('[data-act="cancel"]').setAttribute('aria-label', t.cancel);
    this.sync.on((s) => {
      this.dot.dataset.s = s;
      this.dot.title = { synced: t.syncOk, pending: t.syncPending, offline: t.syncOffline, off: t.syncOff, idle: '' }[s] || '';
    });
  }

  on(target, type, fn, opt) {
    target.addEventListener(type, fn, opt);
    (this.bound = this.bound || []).push([target, type, fn, opt]);
  }

  bindEvents() {
    this.bindGestures();
    this.on(document, 'selectionchange', () => {
      clearTimeout(this.selTimer);
      this.selTimer = setTimeout(() => this.evalSelection(), 160);
    });
    this.on(document, 'keydown', (e) => this.onKey(e));
    this.on(window, 'resize', () => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => this.maybeRelayout(), 250);
    });
    this.on(this.bar, 'click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      if (act === 'back') this.onExit();
      else if (act === 'toc') this.sheetToc();
      else if (act === 'notes') this.sheetNotes();
      else if (act === 'look') this.sheetLook();
    });
    // Auswahlleiste: Pointerdown verhindern, damit die Textauswahl bestehen bleibt
    this.on(this.selbar, 'pointerdown', (e) => {
      clearTimeout(this.hideTimer);
      e.preventDefault();
    });
    this.on(this.selbar, 'click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.col) this.createHl(b.dataset.col, false);
      else if (b.dataset.act === 'note') this.createHl('y', true);
      else if (b.dataset.act === 'cancel') {
        getSelection().removeAllRanges();
        this.hideSelbar();
      }
    });
    this.on(this.backdrop, 'click', () => {
      // Der "Klick" nach dem Loslassen, das das Fenster geöffnet hat, darf es nicht gleich wieder schließen
      if (performance.now() - (this.sheetOpenedAt || 0) < 450) return;
      this.closeSheet();
    });
  }

  onKey(e) {
    if (!this.alive || this.sheetOpen) {
      if (e.key === 'Escape') this.closeSheet();
      return;
    }
    if (['INPUT', 'TEXTAREA'].includes((e.target.tagName || '').toUpperCase())) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
      e.preventDefault();
      this.turn(1);
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      e.preventDefault();
      this.turn(-1);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Layout und Seitenaufbau                                             */
  /* ------------------------------------------------------------------ */

  layout() {
    const cs = getComputedStyle(this.probe);
    const safeT = parseFloat(cs.paddingTop) || 0;
    const safeB = parseFloat(cs.paddingBottom) || 0;
    const sw = this.stage.clientWidth;
    const sh = this.stage.clientHeight;
    const padX = Math.min(36, Math.max(18, Math.round(sw * 0.065)));
    const W = Math.floor(Math.min(sw - 2 * padX, 660));
    const top = Math.round(safeT + 28);
    const bottom = Math.round(safeB + 48);
    const H = Math.floor(sh - top - bottom);
    // Zwischen den Seiten (Spalten) liegt ein Abstand, damit überstehende Buchstaben der
    // nächsten Seite nicht in den sichtbaren Bereich ragen.
    const gap = 10;
    this.L = { W, H, gap, stride: W + gap, left: Math.floor((sw - W) / 2), top, safeB };
    this.basis = { w: sw, h: sh };
  }

  maybeRelayout() {
    if (!this.alive || !this.cur || this.sheetOpen || this.busy) return;
    const w = this.stage.clientWidth;
    const h = this.stage.clientHeight;
    if (Math.abs(w - this.basis.w) < 2 && Math.abs(h - this.basis.h) < 120) return;
    this.relayout();
  }

  // Seite neu aufbauen (z. B. nach Drehen oder anderer Schriftgröße), Position bleibt erhalten
  relayout(posOverride) {
    const pos = posOverride !== undefined ? posOverride : this.cur.c === 0 ? null : this.positionNow();
    this.layout();
    const c = this.cur.c;
    const built = this.buildPage(c, pos ? { p: pos.p, o: pos.o } : 0);
    this.stage.replaceChildren(built.el);
    this.cur = built;
    this.afterShow(false);
  }

  sectionHead(sec) {
    return sec.label ? sec.label : sec.title;
  }

  // spec: Zahl | 'last' | { p, o }
  buildPage(c, spec) {
    const L = this.L;
    const sec = this.sections[c];
    const page = el('div', 'page');
    const clip = el('div', 'clip');
    clip.style.left = L.left + 'px';
    clip.style.top = L.top + 'px';
    clip.style.width = L.W + 'px';
    clip.style.height = L.H + 'px';
    const flow = el('div', 'flow');
    flow.lang = this.lang;
    flow.style.width = L.W + 'px';
    flow.style.height = L.H + 'px';
    flow.style.columnWidth = L.W + 'px';
    flow.style.columnGap = L.gap + 'px';
    this.fillFlow(flow, c);
    clip.appendChild(flow);
    const foot = el('div', 'foot');
    foot.style.bottom = Math.round(L.safeB + 16) + 'px';
    page.append(clip, foot);
    this.measure.appendChild(page);

    const pages = Math.max(1, Math.ceil((flow.scrollWidth + L.gap - 2) / L.stride));
    let idx = 0;
    if (typeof spec === 'number') idx = spec;
    else if (spec === 'last') idx = pages - 1;
    else if (spec && typeof spec === 'object') idx = this.pageOfPos(flow, spec.p, spec.o);
    idx = Math.min(pages - 1, Math.max(0, idx));

    const shift = idx * L.stride;
    flow.style.transform = 'translate3d(' + -shift + 'px,0,0)';
    foot.textContent = sec.kind === 'cover' ? '' : this.sectionHead(sec) + ' · ' + (idx + 1) + ' / ' + pages;
    return { c, page: idx, pages, el: page, flow };
  }

  fillFlow(flow, c) {
    const sec = this.sections[c];
    if (sec.kind === 'cover') {
      const f = sec.front;
      const box = el('div', 'cover');
      box.append(
        el('h1', 'cv-title', f[0] || ''),
        el('p', 'cv-sub', f[1] || ''),
        el('div', 'orn', f[2] || '❧'),
        el('p', 'cv-for', f[3] || ''),
        el('p', 'cv-note', f[4] || ''),
        el('p', 'cv-by', f[5] || '')
      );
      flow.appendChild(box);
      return;
    }
    const head = el('header', 'chap-head');
    head.append(el('div', 'chap-label', sec.label), el('h2', 'chap-title', sec.title), el('div', 'orn', '❧'));
    flow.appendChild(head);
    const idx = this.hlIndex(c);
    sec.paras.forEach((para, i) => {
      const p = el('p', (i === 0 ? 'first ' : '') + (para.k === 'sig' ? 'sig' : ''));
      p.dataset.p = String(i);
      this.paintPara(p, para.x, idx.get(i) || []);
      flow.appendChild(p);
    });
  }

  hlIndex(c) {
    const map = new Map();
    for (const h of this.sync.liveHighlights()) {
      if (h.c !== c || this.lost.has(h.id)) continue;
      for (const [p, a, b] of h.s) {
        if (!map.has(p)) map.set(p, []);
        map.get(p).push({ id: h.id, a, b, col: h.col, note: Boolean(h.n), ts: h.ts });
      }
    }
    return map;
  }

  paintPara(pEl, text, items) {
    pEl.textContent = '';
    if (!items.length) {
      pEl.appendChild(document.createTextNode(text));
      return;
    }
    const cuts = new Set([0, text.length]);
    for (const i of items) {
      cuts.add(Math.min(text.length, i.a));
      cuts.add(Math.min(text.length, i.b));
    }
    const pts = [...cuts].sort((x, y) => x - y);
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k];
      const b = pts[k + 1];
      if (b <= a) continue;
      const cover = items.filter((i) => i.a <= a && i.b >= b).sort((x, y) => y.ts - x.ts)[0];
      const slice = text.slice(a, b);
      if (!cover) {
        pEl.appendChild(document.createTextNode(slice));
      } else {
        const m = el('mark', 'hl c-' + cover.col + (cover.note ? ' has-note' : ''), slice);
        m.dataset.id = cover.id;
        pEl.appendChild(m);
      }
    }
  }

  repaintCurrent() {
    const { flow, c } = this.cur;
    const sec = this.sections[c];
    if (sec.kind !== 'chapter') return;
    const idx = this.hlIndex(c);
    flow.querySelectorAll('p[data-p]').forEach((pEl) => {
      const p = Number(pEl.dataset.p);
      this.paintPara(pEl, sec.paras[p].x, idx.get(p) || []);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Position im Text <-> Seite                                          */
  /* ------------------------------------------------------------------ */

  pointAt(pEl, off) {
    const walker = document.createTreeWalker(pEl, NodeFilter.SHOW_TEXT);
    let acc = 0;
    let node;
    while ((node = walker.nextNode())) {
      const len = node.data.length;
      if (off < acc + len) return { node, offset: off - acc };
      acc += len;
    }
    return null;
  }

  // Spalte (= Seite) in der das Zeichen mit Index off steht
  colOf(flow, pEl, off) {
    const pt = this.pointAt(pEl, off);
    if (!pt) return 0;
    const r = document.createRange();
    r.setStart(pt.node, pt.offset);
    r.setEnd(pt.node, pt.offset + 1);
    const rects = r.getClientRects();
    const rc = rects.length ? rects[0] : r.getBoundingClientRect();
    // Der Rahmen und die Zeichen sind gleich verschoben, daher zählt nur der Abstand zwischen beiden.
    const origin = flow.getBoundingClientRect().left;
    return Math.floor((rc.left - origin + 0.5) / this.L.stride);
  }

  pageOfPos(flow, p, o) {
    const pEl = flow.querySelector('p[data-p="' + p + '"]');
    if (!pEl) return 0;
    const n = pEl.textContent.length;
    if (!n) return 0;
    return Math.max(0, this.colOf(flow, pEl, Math.min(o, n - 1)));
  }

  firstCharOnPage(flow, page) {
    const ps = [...flow.querySelectorAll('p[data-p]')];
    for (const pEl of ps) {
      const n = pEl.textContent.length;
      if (!n) continue;
      if (this.colOf(flow, pEl, n - 1) < page) continue;
      let lo = 0;
      let hi = n - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (this.colOf(flow, pEl, mid) >= page) hi = mid;
        else lo = mid + 1;
      }
      return { p: Number(pEl.dataset.p), o: lo };
    }
    const last = ps[ps.length - 1];
    return last ? { p: Number(last.dataset.p), o: Math.max(0, last.textContent.length - 1) } : { p: 0, o: 0 };
  }

  pctOf(c, p, o) {
    const sec = this.sections[c];
    let n = this.secStart[c];
    for (let i = 0; i < p && sec.paras && i < sec.paras.length; i++) n += sec.paras[i].x.length;
    return Math.min(100, Math.round(((n + o) / this.total) * 1000) / 10);
  }

  positionNow() {
    const { c, page, pages, flow } = this.cur;
    if (c === 0) return { c: 0, p: 0, o: 0, pct: 0 };
    const pos = this.firstCharOnPage(flow, page);
    let pct = this.pctOf(c, pos.p, pos.o);
    if (c === this.sections.length - 1 && page === pages - 1) pct = 100;
    return { c, p: pos.p, o: pos.o, pct };
  }

  afterShow(save) {
    const sec = this.sections[this.cur.c];
    this.titleEl.textContent = sec.kind === 'cover' ? sec.title : (sec.label ? sec.label + ' · ' : '') + sec.title;
    this.hideSelbar();
    if (save) this.sync.setProgress(this.positionNow());
  }

  /* ------------------------------------------------------------------ */
  /* Umblättern                                                          */
  /* ------------------------------------------------------------------ */

  async turn(dir) {
    if (this.busy || !this.cur) return;
    const { c, page, pages } = this.cur;
    let tgt = null;
    if (dir > 0) {
      if (page + 1 < pages) tgt = { c, page: page + 1 };
      else if (c + 1 < this.sections.length) tgt = { c: c + 1, page: 0 };
    } else if (page > 0) tgt = { c, page: page - 1 };
    else if (c > 0) tgt = { c: c - 1, page: 'last' };

    if (!tgt) {
      this.nudge(dir);
      return;
    }
    this.busy = true;
    try {
      getSelection().removeAllRanges();
      const built = this.buildPage(tgt.c, tgt.page);
      await this.animateTurn(dir, built);
      this.cur = built;
      this.afterShow(true);
    } finally {
      this.busy = false;
    }
  }

  async animateTurn(dir, built) {
    const old = this.cur.el;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || typeof old.animate !== 'function') {
      this.stage.replaceChildren(built.el);
      return;
    }
    const flip = el('div', 'flip');
    const front = el('div', 'face front');
    const back = el('div', 'face back');
    flip.append(front, back);
    const cast = el('div', 'cast');
    const opts = { duration: TURN_MS, easing: 'cubic-bezier(.42,.05,.2,1)', fill: 'both' };
    let anim;
    if (dir > 0) {
      this.stage.insertBefore(built.el, old);
      front.appendChild(old);
      this.stage.append(cast, flip);
      anim = flip.animate([{ transform: 'rotateY(0deg)' }, { transform: 'rotateY(-180deg)' }], opts);
    } else {
      flip.style.transform = 'rotateY(-180deg)';
      front.appendChild(built.el);
      this.stage.append(cast, flip);
      anim = flip.animate([{ transform: 'rotateY(-180deg)' }, { transform: 'rotateY(0deg)' }], opts);
    }
    cast.animate([{ opacity: 0 }, { opacity: 0.55, offset: 0.5 }, { opacity: 0 }], opts);
    try {
      await anim.finished;
    } catch (e) {
      /* abgebrochen */
    }
    this.stage.replaceChildren(built.el);
  }

  nudge(dir) {
    const page = this.cur && this.cur.el;
    if (!page || typeof page.animate !== 'function') return;
    page.animate(
      [{ transform: 'translateX(0)' }, { transform: 'translateX(' + -dir * 16 + 'px)' }, { transform: 'translateX(0)' }],
      { duration: 240, easing: 'ease-out' }
    );
  }

  // Direkt zu einer Stelle springen (Inhaltsverzeichnis, Notizen)
  jumpTo(c, p, o) {
    if (this.busy) return;
    c = Math.min(Math.max(0, c), this.sections.length - 1);
    const built = this.buildPage(c, c === 0 ? 0 : { p, o });
    const old = this.cur.el;
    this.stage.replaceChildren(old, built.el);
    if (typeof built.el.animate === 'function') {
      const a = built.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220 });
      a.finished.then(() => this.stage.replaceChildren(built.el)).catch(() => this.stage.replaceChildren(built.el));
    } else {
      this.stage.replaceChildren(built.el);
    }
    this.cur = built;
    this.afterShow(true);
  }

  /* ------------------------------------------------------------------ */
  /* Gesten                                                              */
  /* ------------------------------------------------------------------ */

  hasSelection() {
    const s = getSelection();
    if (!s || s.isCollapsed || s.rangeCount === 0 || !this.cur) return false;
    return this.cur.flow.contains(s.getRangeAt(0).commonAncestorContainer);
  }

  bindGestures() {
    const st = this.stage;
    let g = null;
    this.on(st, 'pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      g = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false, hadSel: this.hasSelection() };
    });
    this.on(st, 'pointermove', (e) => {
      if (g && (Math.abs(e.clientX - g.x) > 10 || Math.abs(e.clientY - g.y) > 10)) g.moved = true;
    });
    this.on(st, 'pointercancel', () => {
      g = null;
    });
    this.on(st, 'pointerup', (e) => {
      if (!g) return;
      const d = g;
      g = null;
      if (this.busy || this.sheetOpen) return;
      if (d.hadSel || this.hasSelection()) return; // Auswahl wird gerade bearbeitet oder beendet
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      const dt = performance.now() - d.t;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && dt < 900) {
        this.turn(dx < 0 ? 1 : -1);
        return;
      }
      if (d.moved || dt > 450) return;
      const mark = e.target.closest && e.target.closest('mark.hl');
      if (mark) {
        this.sheetNote(mark.dataset.id, false);
        return;
      }
      const r = st.getBoundingClientRect();
      const rx = (e.clientX - r.left) / r.width;
      const ry = (e.clientY - r.top) / r.height;
      if (this.root.classList.contains('bars')) {
        this.hideBars();
        return;
      }
      if (ry < 0.1) {
        this.showBars();
        return;
      }
      this.turn(rx < 0.3 ? -1 : 1);
    });
  }

  showBars() {
    clearTimeout(this.barTimer);
    this.root.classList.add('bars');
  }
  hideBars() {
    clearTimeout(this.barTimer);
    this.root.classList.remove('bars');
  }

  /* ------------------------------------------------------------------ */
  /* Markieren und Notizen                                               */
  /* ------------------------------------------------------------------ */

  evalSelection() {
    if (!this.alive || !this.cur || this.busy) return;
    const sel = getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !this.hasSelection()) {
      // Leiste mit kleiner Verzögerung ausblenden: manche Handys heben die Auswahl
      // schon beim Antippen eines Knopfes auf, der Klick kommt kurz danach.
      if (!this.selbar.hidden) {
        clearTimeout(this.hideTimer);
        this.hideTimer = setTimeout(() => this.hideSelbar(), 450);
      }
      return;
    }
    const { segs, q } = this.rangeToSegs(sel.getRangeAt(0), this.cur.flow);
    if (!segs.length) {
      this.hideSelbar();
      return;
    }
    clearTimeout(this.hideTimer);
    this.pending = { c: this.cur.c, segs, q };
    this.hideBars();
    this.selbar.hidden = false;
  }

  hideSelbar() {
    clearTimeout(this.hideTimer);
    this.pending = null;
    this.selbar.hidden = true;
  }

  rangeToSegs(range, flow) {
    const segs = [];
    const quotes = [];
    for (const pEl of flow.querySelectorAll('p[data-p]')) {
      if (!range.intersectsNode(pEl)) continue;
      const text = pEl.textContent;
      let a = 0;
      let b = text.length;
      if (pEl.contains(range.startContainer)) {
        const r = document.createRange();
        r.selectNodeContents(pEl);
        r.setEnd(range.startContainer, range.startOffset);
        a = r.toString().length;
      }
      if (pEl.contains(range.endContainer)) {
        const r = document.createRange();
        r.selectNodeContents(pEl);
        r.setEnd(range.endContainer, range.endOffset);
        b = r.toString().length;
      }
      while (a < b && /\s/.test(text[a])) a++;
      while (b > a && /\s/.test(text[b - 1])) b--;
      if (b > a) {
        segs.push([Number(pEl.dataset.p), a, b]);
        quotes.push(text.slice(a, b));
      }
    }
    return { segs, q: quotes.join(' … ') };
  }

  createHl(col, openEditor) {
    const sel = this.pending;
    if (!sel) return;
    const h = { id: newId(), c: sel.c, s: sel.segs, q: sel.q, n: '', col, ts: Date.now() };
    this.sync.upsertHl(h);
    this.lost.delete(h.id);
    getSelection().removeAllRanges();
    this.hideSelbar();
    this.repaintCurrent();
    if (openEditor) this.sheetNote(h.id, true);
  }

  /* ------------------------------------------------------------------ */
  /* Fenster von unten                                                   */
  /* ------------------------------------------------------------------ */

  openSheet(title, body) {
    clearTimeout(this.sheetTimer);
    this.sheetOpen = true;
    this.sheetOpenedAt = performance.now();
    this.hideBars();
    const head = el('div', 'sheet-head');
    const x = el('button', 'ib sheet-x', '✕');
    x.type = 'button';
    x.setAttribute('aria-label', this.t.close);
    x.addEventListener('click', () => this.closeSheet());
    head.append(el('div', 'sheet-title', title), x);
    this.sheet.replaceChildren(head, body);
    this.sheet.hidden = false;
    this.backdrop.hidden = false;
    requestAnimationFrame(() => {
      this.sheet.classList.add('open');
      this.backdrop.classList.add('open');
    });
  }

  closeSheet() {
    if (!this.sheetOpen) return;
    this.sheetOpen = false;
    this.sheet.classList.remove('open');
    this.backdrop.classList.remove('open');
    this.sheetTimer = setTimeout(() => {
      this.sheet.hidden = true;
      this.backdrop.hidden = true;
      this.sheet.replaceChildren();
      this.maybeRelayout();
    }, 240);
  }

  sheetToc() {
    const body = el('div', 'sheet-body');
    this.sections.forEach((sec, c) => {
      const row = el('button', 'row' + (c === this.cur.c ? ' now' : ''));
      row.type = 'button';
      if (sec.kind === 'cover') {
        row.append(el('span', 'row-title', sec.title));
      } else {
        row.append(el('span', 'row-label', sec.label), el('span', 'row-title', sec.title));
      }
      row.addEventListener('click', () => {
        this.closeSheet();
        this.jumpTo(c, 0, 0);
      });
      body.append(row);
    });
    this.openSheet(this.t.toc, body);
    const now = body.querySelector('.now');
    if (now) setTimeout(() => now.scrollIntoView({ block: 'center' }), 60);
  }

  sheetNotes() {
    const body = el('div', 'sheet-body');
    // Markierungen, deren Textstelle sich geändert hat, bleiben mit Notiz in der Liste
    const list = this.sync
      .liveHighlights()
      .sort((a, b) => a.c - b.c || a.s[0][0] - b.s[0][0] || a.s[0][1] - b.s[0][1]);
    if (!list.length) body.append(el('p', 'empty', this.t.noNotes));
    for (const h of list) {
      const isLost = this.lost.has(h.id);
      const sec = this.sections[h.c] || this.sections[0];
      const row = el('div', 'nrow');
      const main = el('button', 'nmain');
      main.type = 'button';
      const where = el('span', 'nwhere');
      // Bei verlorener Stelle ist das gespeicherte Kapitel nicht verlässlich: keinen Kapitelnamen zeigen
      where.append(el('span', 'nchip c-' + h.col), document.createTextNode(isLost ? '—' : (sec.label ? sec.label + ' · ' : '') + sec.title));
      main.append(where, el('span', 'nquote', h.q));
      if (isLost) main.append(el('span', 'nlost', this.t.lostSpot));
      if (h.n) main.append(el('span', 'nnote', h.n));
      main.addEventListener('click', () => {
        if (isLost) this.sheetNote(h.id, false);
        else {
          this.closeSheet();
          this.jumpTo(h.c, h.s[0][0], h.s[0][1]);
        }
      });
      const edit = el('button', 'ib nedit', '✎');
      edit.type = 'button';
      edit.setAttribute('aria-label', this.t.edit);
      edit.addEventListener('click', () => this.sheetNote(h.id, false));
      row.append(main, edit);
      body.append(row);
    }
    this.openSheet(this.t.notes, body);
  }

  sheetNote(id, focus) {
    const h = this.sync.state.hl[id];
    if (!h || h.del) return;
    const t = this.t;
    let col = h.col;
    const body = el('div', 'sheet-body pad');
    body.append(el('blockquote', 'quote', h.q));
    const dots = el('div', 'dots');
    for (const k of COLOR_KEYS) {
      const b = el('button', 'dot c-' + k + (k === col ? ' on' : ''));
      b.type = 'button';
      b.setAttribute('aria-label', t[COLOR_NAMES[k]]);
      b.addEventListener('click', () => {
        col = k;
        dots.querySelectorAll('.dot').forEach((d) => d.classList.remove('on'));
        b.classList.add('on');
      });
      dots.append(b);
    }
    const ta = el('textarea', 'note-input');
    ta.value = h.n;
    ta.placeholder = t.notePlaceholder;
    ta.rows = 5;
    ta.maxLength = 5000;
    const row = el('div', 'btn-row');
    const del = el('button', 'btn danger', t.del);
    del.type = 'button';
    const save = el('button', 'btn primary', t.save);
    save.type = 'button';
    del.addEventListener('click', () => {
      if (!confirm(t.confirmDelete)) return;
      this.sync.deleteHl(id);
      this.closeSheet();
      setTimeout(() => this.repaintCurrent(), 0);
    });
    save.addEventListener('click', () => {
      this.sync.upsertHl({ ...h, n: ta.value.trim(), col });
      this.closeSheet();
      setTimeout(() => this.repaintCurrent(), 0);
    });
    row.append(del, save);
    body.append(dots, ta, row);
    this.openSheet(t.note, body);
    if (focus) setTimeout(() => ta.focus(), 320);
  }

  sheetLook() {
    const t = this.t;
    const body = el('div', 'sheet-body pad');
    const sizeRow = el('div', 'look-row');
    sizeRow.append(el('div', 'look-label', t.textSize));
    const ctl = el('div', 'size-ctl');
    const minus = el('button', 'btn', 'A−');
    const plus = el('button', 'btn', 'A+');
    minus.type = plus.type = 'button';
    const val = el('span', 'size-val', String(this.prefs.fs + 1) + ' / ' + FONT_SIZES.length);
    const step = (d) => {
      const n = Math.min(FONT_SIZES.length - 1, Math.max(0, this.prefs.fs + d));
      if (n === this.prefs.fs) return;
      const pos = this.cur.c === 0 ? null : this.positionNow();
      this.prefs.fs = n;
      this.savePrefs(this.prefs);
      this.applyPrefs();
      val.textContent = n + 1 + ' / ' + FONT_SIZES.length;
      this.relayout(pos);
    };
    minus.addEventListener('click', () => step(-1));
    plus.addEventListener('click', () => step(1));
    ctl.append(minus, val, plus);
    sizeRow.append(ctl);

    const themeRow = el('div', 'look-row');
    themeRow.append(el('div', 'look-label', t.theme));
    const chips = el('div', 'themes');
    for (const [key, label] of [['light', t.themeLight], ['sepia', t.themeSepia], ['night', t.themeNight]]) {
      const b = el('button', 'chip th-' + key + (this.prefs.theme === key ? ' on' : ''), label);
      b.type = 'button';
      b.addEventListener('click', () => {
        this.prefs.theme = key;
        this.savePrefs(this.prefs);
        this.applyPrefs();
        chips.querySelectorAll('.chip').forEach((c) => c.classList.remove('on'));
        b.classList.add('on');
      });
      chips.append(b);
    }
    themeRow.append(chips);
    body.append(sizeRow, themeRow);
    this.openSheet(t.look, body);
  }
}
