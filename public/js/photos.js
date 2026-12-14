// Foto-Seite: Raster, Hochladen mit kurzem Text, Großansicht zum Ändern und Löschen.
import { api, apiBlob, apiUpload, newId } from './store.js';

const FULL_EDGE = 1600; // längste Seite des großen Bildes
const THUMB_EDGE = 480;
const FULL_QUALITY = 0.82;
const THUMB_QUALITY = 0.75;

const $ = (sel, root) => (root || document).querySelector(sel);

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function toBlob(canvas, quality) {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/jpeg', quality));
}

async function decode(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch (e) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      await img.decode();
      return img;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
  }
}

// Verkleinert ein Foto auf dem Handy (bessere Ladezeit, weniger Speicher)
export async function prepareImage(file) {
  const src = await decode(file);
  const w = src.width || src.naturalWidth;
  const h = src.height || src.naturalHeight;
  if (!w || !h) throw new Error('size');
  const render = async (edge, q) => {
    const k = Math.min(1, edge / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * k));
    const ch = Math.max(1, Math.round(h * k));
    const c = document.createElement('canvas');
    c.width = cw;
    c.height = ch;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; // PNG mit Transparenz
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(src, 0, 0, cw, ch);
    return { blob: await toBlob(c, q), w: cw, h: ch };
  };
  const full = await render(FULL_EDGE, FULL_QUALITY);
  const thumb = await render(THUMB_EDGE, THUMB_QUALITY);
  if (src.close) src.close();
  return { full: full.blob, thumb: thumb.blob, w: full.w, h: full.h };
}

// Der Speicher zeigt neue Einträge in seiner Liste teils erst nach bis zu einer Minute.
// Deshalb merkt sich das Gerät kurz, was zuletzt hinzugefügt, geändert oder gelöscht wurde.
const RECENT_KEY = 'kr.photos.recent';
const RECENT_MS = 5 * 60 * 1000;

function loadRecent() {
  const out = { added: {}, removed: {} };
  try {
    const r = JSON.parse(localStorage.getItem(RECENT_KEY) || 'null') || {};
    const now = Date.now();
    for (const [id, v] of Object.entries(r.added || {})) if (v && now - v.at < RECENT_MS) out.added[id] = v;
    for (const [id, at] of Object.entries(r.removed || {})) if (now - at < RECENT_MS) out.removed[id] = at;
  } catch (e) {
    /* leer */
  }
  return out;
}

function markRecent(fn) {
  const r = loadRecent();
  fn(r);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(r));
  } catch (e) {
    /* egal */
  }
}

function mergeRecent(list) {
  const r = loadRecent();
  const byId = new Map(list.filter((p) => !r.removed[p.id]).map((p) => [p.id, p]));
  for (const [id, v] of Object.entries(r.added)) if (!r.removed[id]) byId.set(id, v.item);
  return [...byId.values()].sort((a, b) => b.ts - a.ts);
}

function fmtDate(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' });
  } catch (e) {
    return '';
  }
}

export class Photos {
  constructor(root) {
    this.root = root;
    this.grid = $('#ph-grid', root);
    this.empty = $('#ph-empty', root);
    this.status = $('#ph-status', root);
    this.file = $('#ph-file', root);
    this.up = $('#ph-up', root);
    this.view = $('#ph-view', root);
    this.items = [];
    this.thumbs = new Map(); // id -> blob-URL
    this.fulls = new Map();
    this.io = null;
    this.index = -1;
    this.queue = [];
    this.bound = false;
  }

  /* ---------- Start / Ende ---------- */

  async open() {
    this.bind();
    this.setStatus('…');
    this.grid.replaceChildren();
    this.empty.hidden = true;
    try {
      const res = await api('photos', { timeout: 10000 });
      this.items = mergeRecent(res.photos || []);
      this.setStatus('');
    } catch (e) {
      this.items = [];
      if (e.code === 'kv-missing') this.setStatus('Zapis zdjęć nie jest włączony · Foto-Speicher nicht eingerichtet');
      else if (e.status !== 401) this.setStatus('Brak połączenia · Keine Verbindung');
    }
    this.render();
  }

  close() {
    this.closeViewer();
    this.up.hidden = true;
    if (this.io) this.io.disconnect();
    this.io = null;
    for (const u of this.thumbs.values()) URL.revokeObjectURL(u);
    for (const u of this.fulls.values()) URL.revokeObjectURL(u);
    this.thumbs.clear();
    this.fulls.clear();
    this.grid.replaceChildren();
    this.queue = [];
  }

  setStatus(text) {
    this.status.textContent = text;
  }

  /* ---------- Raster ---------- */

  render() {
    if (this.io) this.io.disconnect();
    this.io = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (en.isIntersecting) {
            this.io.unobserve(en.target);
            this.loadThumb(en.target.dataset.id, en.target);
          }
        }
      },
      { root: this.root, rootMargin: '300px' }
    );
    this.grid.replaceChildren();
    this.empty.hidden = this.items.length > 0 || Boolean(this.status.textContent && this.status.textContent !== '…');
    this.items.forEach((it, i) => {
      const card = el('button', 'ph-card');
      card.type = 'button';
      card.dataset.id = it.id;
      const box = el('span', 'ph-img');
      box.append(el('span', 'ph-ph'));
      card.append(box);
      if (it.cap) card.append(el('span', 'ph-cap', it.cap));
      card.addEventListener('click', () => this.openViewer(i));
      this.grid.append(card);
      const url = this.thumbs.get(it.id);
      if (url) this.showThumb(card, url);
      else this.io.observe(card);
    });
  }

  showThumb(card, url) {
    const box = $('.ph-img', card);
    const img = document.createElement('img');
    img.alt = '';
    img.src = url;
    box.replaceChildren(img);
  }

  async loadThumb(id, card) {
    try {
      const blob = await apiBlob('photo/' + id + '/thumb');
      const url = URL.createObjectURL(blob);
      this.thumbs.set(id, url);
      this.showThumb(card, url);
    } catch (e) {
      /* Platzhalter bleibt */
    }
  }

  /* ---------- Hochladen ---------- */

  bind() {
    if (this.bound) return;
    this.bound = true;
    $('#ph-add', this.root).addEventListener('click', () => {
      this.file.value = '';
      this.file.click();
    });
    this.file.addEventListener('change', () => {
      this.queue = [...this.file.files];
      this.nextUpload();
    });
    $('#up-cancel', this.root).addEventListener('click', () => this.nextUpload(true));
    $('#up-save', this.root).addEventListener('click', () => this.saveUpload());
    $('#pv-close', this.root).addEventListener('click', () => this.closeViewer());
    $('#pv-prev', this.root).addEventListener('click', () => this.step(-1));
    $('#pv-next', this.root).addEventListener('click', () => this.step(1));
    $('#pv-edit', this.root).addEventListener('click', () => this.editCaption());
    $('#pv-del', this.root).addEventListener('click', () => this.deletePhoto());
    $('#pv-capsave', this.root).addEventListener('click', () => this.saveCaption());
    $('#pv-capcancel', this.root).addEventListener('click', () => this.showCaption());
    document.addEventListener('keydown', (e) => {
      if (this.view.hidden) return;
      if (e.key === 'Escape') this.closeViewer();
      else if (e.key === 'ArrowLeft') this.step(-1);
      else if (e.key === 'ArrowRight') this.step(1);
    });
    // Wischen in der Großansicht
    let g = null;
    const stage = $('#pv-stage', this.root);
    stage.addEventListener('pointerdown', (e) => {
      g = { x: e.clientX, y: e.clientY };
    });
    stage.addEventListener('pointerup', (e) => {
      if (!g) return;
      const dx = e.clientX - g.x;
      const dy = e.clientY - g.y;
      g = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) this.step(dx < 0 ? 1 : -1);
    });
  }

  async nextUpload(skip) {
    if (skip && this.pendingUrl) this.discardPending();
    if (!this.queue.length) {
      this.up.hidden = true;
      return;
    }
    const file = this.queue.shift();
    const msg = $('#up-msg', this.root);
    msg.textContent = '';
    this.up.hidden = false;
    $('#up-save', this.root).disabled = true;
    $('#up-cap', this.root).value = '';
    const prev = $('#up-prev', this.root);
    prev.removeAttribute('src');
    try {
      this.pending = await prepareImage(file);
    } catch (e) {
      this.pending = null;
      msg.textContent = 'Nie można odczytać tego zdjęcia · Dieses Foto kann nicht gelesen werden';
      $('#up-save', this.root).disabled = true;
      return;
    }
    if (this.pendingUrl) URL.revokeObjectURL(this.pendingUrl);
    this.pendingUrl = URL.createObjectURL(this.pending.thumb);
    prev.src = this.pendingUrl;
    $('#up-save', this.root).disabled = false;
    $('#up-cap', this.root).focus();
  }

  discardPending() {
    if (this.pendingUrl) URL.revokeObjectURL(this.pendingUrl);
    this.pendingUrl = null;
    this.pending = null;
  }

  async saveUpload() {
    const p = this.pending;
    if (!p) return;
    const msg = $('#up-msg', this.root);
    const btn = $('#up-save', this.root);
    const cap = $('#up-cap', this.root).value.trim();
    btn.disabled = true;
    msg.textContent = 'Zapisuję… · Wird gespeichert…';
    const id = newId();
    try {
      await apiUpload('photo/' + id + '/full', p.full);
      await apiUpload('photo/' + id + '/thumb', p.thumb);
      const meta = await api('photo/' + id, { method: 'PUT', body: { cap, w: p.w, h: p.h }, timeout: 15000 });
      this.thumbs.set(id, URL.createObjectURL(p.thumb));
      this.fulls.set(id, URL.createObjectURL(p.full));
      const item = { id, cap: meta.cap, w: meta.w, h: meta.h, ts: meta.ts };
      this.items.unshift(item);
      markRecent((r) => (r.added[id] = { item, at: Date.now() }));
      this.discardPending();
      this.render();
      this.nextUpload();
    } catch (e) {
      btn.disabled = false;
      if (e.status === 401) return;
      if (e.code === 'full') msg.textContent = 'Za dużo zdjęć · Zu viele Fotos';
      else if (e.code === 'kv-missing') msg.textContent = 'Zapis zdjęć nie jest włączony · Foto-Speicher nicht eingerichtet';
      else msg.textContent = 'Nie udało się zapisać. Spróbuj ponownie. · Speichern fehlgeschlagen. Bitte noch einmal versuchen.';
    }
  }

  /* ---------- Großansicht ---------- */

  openViewer(i) {
    this.index = i;
    this.view.hidden = false;
    document.body.classList.add('pv-open');
    this.showCurrent();
  }

  closeViewer() {
    this.view.hidden = true;
    document.body.classList.remove('pv-open');
    this.index = -1;
  }

  step(d) {
    if (this.view.hidden) return;
    const n = this.index + d;
    if (n < 0 || n >= this.items.length) return;
    this.index = n;
    this.showCurrent();
  }

  async showCurrent() {
    const it = this.items[this.index];
    if (!it) return this.closeViewer();
    const img = $('#pv-img', this.root);
    const idAtStart = it.id;
    $('#pv-count', this.root).textContent = this.index + 1 + ' / ' + this.items.length;
    $('#pv-prev', this.root).disabled = this.index === 0;
    $('#pv-next', this.root).disabled = this.index === this.items.length - 1;
    $('#pv-date', this.root).textContent = fmtDate(it.ts);
    this.showCaption();
    const cached = this.fulls.get(it.id) || this.thumbs.get(it.id);
    if (cached) img.src = cached;
    else img.removeAttribute('src');
    if (!this.fulls.has(it.id)) {
      try {
        const blob = await apiBlob('photo/' + it.id + '/full');
        const url = URL.createObjectURL(blob);
        this.fulls.set(it.id, url);
        const cur = this.items[this.index];
        if (cur && cur.id === idAtStart && !this.view.hidden) img.src = url;
      } catch (e) {
        /* Vorschau bleibt */
      }
    }
  }

  showCaption() {
    const it = this.items[this.index];
    const text = it && it.cap ? it.cap : '';
    const p = $('#pv-text', this.root);
    p.textContent = text;
    p.classList.toggle('none', !text);
    if (!text) p.textContent = 'Brak opisu · Kein Text';
    $('#pv-capbox', this.root).hidden = true;
    $('#pv-view', this.root).hidden = false;
  }

  editCaption() {
    const it = this.items[this.index];
    if (!it) return;
    const ta = $('#pv-captext', this.root);
    ta.value = it.cap || '';
    $('#pv-view', this.root).hidden = true;
    $('#pv-capbox', this.root).hidden = false;
    ta.focus();
  }

  async saveCaption() {
    const it = this.items[this.index];
    if (!it) return;
    const cap = $('#pv-captext', this.root).value.trim();
    try {
      const meta = await api('photo/' + it.id, { method: 'PATCH', body: { cap }, timeout: 15000 });
      it.cap = meta.cap;
      markRecent((r) => (r.added[it.id] = { item: { ...it }, at: Date.now() }));
      this.showCaption();
      this.render();
    } catch (e) {
      if (e.status !== 401) alert('Nie udało się zapisać · Speichern fehlgeschlagen');
    }
  }

  async deletePhoto() {
    const it = this.items[this.index];
    if (!it) return;
    if (!confirm('Usunąć to zdjęcie? · Dieses Foto löschen?')) return;
    try {
      await api('photo/' + it.id, { method: 'DELETE', timeout: 15000 });
    } catch (e) {
      if (e.status !== 401) alert('Nie udało się usunąć · Löschen fehlgeschlagen');
      return;
    }
    for (const m of [this.thumbs, this.fulls]) {
      if (m.has(it.id)) {
        URL.revokeObjectURL(m.get(it.id));
        m.delete(it.id);
      }
    }
    markRecent((r) => {
      delete r.added[it.id];
      r.removed[it.id] = Date.now();
    });
    this.items.splice(this.index, 1);
    this.render();
    if (!this.items.length) return this.closeViewer();
    this.index = Math.min(this.index, this.items.length - 1);
    this.showCurrent();
  }
}
