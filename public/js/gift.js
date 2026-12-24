// Geschenk: erst öffnet sich eine Karte mit der Geschichte, dann kommt das Geschenk, das man aufreißt.
const COLS = 4;
const ROWS = 4;
const PER_TAP = 4; // Papierstücke pro Antippen (nach dem Band)
const IMG = 'img/geschenk.jpg';

const $ = (sel, root = document) => root.querySelector(sel);
const rand = (a, b) => a + Math.random() * (b - a);

export class Gift {
  constructor(root, confetti) {
    this.root = root;
    this.confetti = confetti;
    this.card = $('#gf-card', root);
    this.cover = $('#gf-cover', root);
    this.scroll = $('.gf-scroll', root);
    this.present = $('#gf-present', root);
    this.wrap = $('#gf-wrap', root);
    this.paper = $('#gf-paper', root);
    this.ribbon = $('#gf-ribbon', root);
    this.img = $('#gf-img', root);
    this.hint = $('#gf-hint', root);
    this.text = $('#gf-text', root);
    this.timers = [];
    this.tiles = [];
    this.ribbonOff = false;
    this.done = false;
    this.cover.addEventListener('click', () => this.openCard());
    $('#gf-togift', root).addEventListener('click', () => this.showPresent());
    this.wrap.addEventListener('click', (e) => this.tear(e));
  }

  later(fn, ms) {
    this.timers.push(setTimeout(fn, ms));
  }

  open() {
    this.reset();
  }

  close() {
    this.reset();
  }

  reset() {
    this.timers.forEach(clearTimeout);
    this.timers = [];
    this.card.hidden = false;
    this.card.classList.remove('open', 'gone');
    this.present.hidden = true;
    this.scroll.scrollTop = 0;
    this.paper.replaceChildren();
    this.tiles = [];
    this.ribbon.classList.remove('off');
    this.ribbonOff = false;
    this.done = false;
    this.hint.hidden = false;
    this.text.hidden = true;
    this.text.classList.remove('in');
  }

  openCard() {
    if (this.card.classList.contains('open')) return;
    this.card.classList.add('open');
    this.later(() => this.card.classList.add('gone'), 1300);
  }

  showPresent() {
    this.card.hidden = true;
    this.present.hidden = false;
    this.img.src = IMG;
    this.buildTiles();
  }

  buildTiles() {
    this.paper.replaceChildren();
    this.tiles = [];
    for (let j = 0; j < ROWS; j++) {
      for (let i = 0; i < COLS; i++) {
        const el = document.createElement('div');
        el.className = 'gf-tile';
        el.style.left = (i * 100) / COLS + '%';
        el.style.top = (j * 100) / ROWS + '%';
        el.style.width = 'calc(' + 100 / COLS + '% + 1px)';
        el.style.height = 'calc(' + 100 / ROWS + '% + 1px)';
        el.style.backgroundSize = COLS * 100 + '% ' + ROWS * 100 + '%';
        el.style.backgroundPosition = (i / (COLS - 1)) * 100 + '% ' + (j / (ROWS - 1)) * 100 + '%';
        this.paper.append(el);
        this.tiles.push({ el, cx: (i + 0.5) / COLS, cy: (j + 0.5) / ROWS, torn: false });
      }
    }
  }

  tear(e) {
    if (this.done) return;
    const r = this.wrap.getBoundingClientRect();
    let px = 0.5;
    let py = 0.5;
    if (e.detail > 0 || e.clientX) {
      px = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      py = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    }
    if (!this.ribbonOff) {
      this.ribbonOff = true;
      this.ribbon.classList.add('off');
      return;
    }
    const left = this.tiles.filter((t) => !t.torn);
    left.sort((a, b) => Math.hypot(a.cx - px, a.cy - py) - Math.hypot(b.cx - px, b.cy - py));
    for (const t of left.slice(0, PER_TAP)) {
      t.torn = true;
      let dx = t.cx - px;
      let dy = t.cy - py;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
      const dist = rand(140, 300);
      t.el.style.setProperty('--dx', Math.round(dx * dist + rand(-30, 30)) + 'px');
      t.el.style.setProperty('--dy', Math.round(dy * dist + rand(-30, 30) - 40) + 'px');
      t.el.style.setProperty('--rot', Math.round(rand(-80, 80)) + 'deg');
      t.el.classList.add('torn');
      this.later(() => t.el.remove(), 900);
    }
    if (this.tiles.every((t) => t.torn)) this.finish();
  }

  finish() {
    this.done = true;
    this.hint.hidden = true;
    this.wrap.classList.add('open');
    this.later(() => {
      this.text.hidden = false;
      void this.text.offsetWidth;
      this.text.classList.add('in');
      this.text.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 500);
    const rect = this.wrap.getBoundingClientRect();
    this.confetti.burst(rect, 160);
    this.later(() => this.confetti.rain(rect, 2600), 300);
    this.later(() => this.confetti.burst(rect, 90), 900);
  }
}
