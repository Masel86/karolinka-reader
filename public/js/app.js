import { Confetti } from './confetti.js';
import { api, keyStore, prefs, loadBook, Sync, localProgress, refreshProgress } from './store.js';
import { BOOKS, T } from './i18n.js';
import { Reader } from './reader.js';
import { Photos } from './photos.js';
import { Gift } from './gift.js';

const $ = (sel, root = document) => root.querySelector(sel);

const views = { landing: $('#v-landing'), library: $('#v-library'), reader: $('#v-reader'), photos: $('#v-photos'), gift: $('#v-gift') };
const gate = $('#gate');
const gateForm = $('#gate-form');
const gateCode = $('#gate-code');
const gateMsg = $('#gate-msg');

let confetti = null;
let introDone = false;
let reader = null;
let kvKnown = null; // true | false | null (unbekannt)
let photos = null;
let photoCount = null; // Anzahl Fotos (null = unbekannt)
let gift = null;

/* ------------------------------------------------------------------ */
/* Passwort-Sperre (nur Sichtschutz auf diesem Gerät, kein Server-Schutz) */
/* ------------------------------------------------------------------ */

const PIN = '1113';
const PIN_KEY = 'kr.pin';
const pinBox = $('#pin');
const pinForm = $('#pin-form');
const pinCode = $('#pin-code');
const pinMsg = $('#pin-msg');

function unlocked() {
  try {
    return localStorage.getItem(PIN_KEY) === '1';
  } catch (e) {
    return sessionStorage.getItem(PIN_KEY) === '1';
  }
}

function rememberUnlock() {
  try {
    localStorage.setItem(PIN_KEY, '1');
  } catch (e) {
    try {
      sessionStorage.setItem(PIN_KEY, '1');
    } catch (e2) {
      /* egal */
    }
  }
}

pinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (pinCode.value.trim() === PIN) {
    rememberUnlock();
    pinBox.hidden = true;
    pinCode.value = '';
    pinMsg.textContent = '';
    route();
  } else {
    pinMsg.textContent = 'Złe hasło · Falsches Passwort';
    pinCode.value = '';
    pinBox.classList.remove('shake');
    void pinBox.offsetWidth;
    pinBox.classList.add('shake');
    pinCode.focus();
  }
});

function show(name) {
  for (const [key, v] of Object.entries(views)) v.hidden = key !== name;
  document.body.dataset.view = name;
}

function navigate(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

/* ------------------------------------------------------------------ */
/* Startseite                                                          */
/* ------------------------------------------------------------------ */

function nameRect() {
  return $('#name').getBoundingClientRect();
}

async function showLanding() {
  show('landing');
  const lock = !unlocked();
  views.landing.classList.toggle('locked', lock);
  pinBox.hidden = !lock;
  if (lock) setTimeout(() => pinCode.focus(), 80);
  if (!confetti) {
    confetti = new Confetti($('#confetti'));
    const nameBtn = $('#name');
    nameBtn.addEventListener('click', () => {
      nameBtn.classList.remove('pop');
      void nameBtn.offsetWidth;
      nameBtn.classList.add('pop');
      confetti.burst(nameRect(), 120);
    });
    $('#enter').addEventListener('click', async () => {
      if (keyStore.get() || !(await codeRequired())) navigate('#/library');
      else openGate('');
    });
  }
  if (lock) return;
  if (!introDone) {
    introDone = true;
    try {
      await Promise.race([document.fonts.load('40px "Alex Brush"', 'Karolinka'), new Promise((r) => setTimeout(r, 1500))]);
    } catch (e) {
      /* egal */
    }
    $('#v-landing').classList.add('ready');
    setTimeout(() => {
      if (document.body.dataset.view !== 'landing') return;
      confetti.burst(nameRect(), 140);
      confetti.rain(nameRect(), 2800);
      setTimeout(() => confetti.burst(nameRect(), 80), 800);
    }, 350);
  }
}

/* ------------------------------------------------------------------ */
/* Zugangscode                                                         */
/* ------------------------------------------------------------------ */

// Fragt den Server, ob ein Zugangscode nötig ist (nur wenn dort READER_KEY gesetzt ist)
async function codeRequired() {
  try {
    const res = await fetch('/api/ping', { headers: { 'x-reader-key': '' }, cache: 'no-store' });
    return res.status === 401;
  } catch (e) {
    return false; // offline: die Bibliothek zeigt dann den Hinweis
  }
}

function openGate(msg) {
  gateMsg.textContent = msg || '';
  gate.hidden = false;
  gateCode.value = '';
  setTimeout(() => gateCode.focus(), 50);
}

gate.addEventListener('click', (e) => {
  if (e.target === gate) gate.hidden = true;
});

gateForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = gateCode.value.trim();
  if (!code) return;
  gateMsg.textContent = '…';
  keyStore.set(code);
  try {
    const info = await api('ping', { timeout: 10000 });
    kvKnown = Boolean(info && info.kv);
    gate.hidden = true;
    navigate('#/library');
  } catch (err) {
    if (err.status === 401) return; // 'kr-auth-fail' zeigt die Meldung
    keyStore.clear();
    gateMsg.textContent = 'Keine Verbindung. Brak połączenia.';
  }
});

window.addEventListener('kr-auth-fail', () => {
  closeReader();
  if (document.body.dataset.view !== 'landing') navigate('#/');
  openGate('Zły kod · Falscher Code');
});

/* ------------------------------------------------------------------ */
/* Bibliothek                                                          */
/* ------------------------------------------------------------------ */

function renderCards() {
  const wrap = $('#cards');
  wrap.replaceChildren();
  for (const b of BOOKS) {
    const prog = localProgress(b.id);
    const a = document.createElement('a');
    a.className = 'card ' + b.id;
    a.href = '#/read/' + b.id;
    a.lang = b.lang;

    const tag = document.createElement('span');
    tag.className = 'card-tag';
    tag.textContent = b.tag;
    const title = document.createElement('span');
    title.className = 'card-title';
    title.textContent = b.title;
    const sub = document.createElement('span');
    sub.className = 'card-sub';
    sub.textContent = b.sub;
    const orn = document.createElement('span');
    orn.className = 'card-orn';
    orn.textContent = '❧';
    const foot = document.createElement('span');
    foot.className = 'card-foot';
    const pct = prog ? Math.round(prog.pct) : 0;
    foot.textContent = prog && prog.c > 0 ? b.cont + ' · ' + pct + '%' : b.start;
    const bar = document.createElement('span');
    bar.className = 'card-bar';
    const fill = document.createElement('i');
    fill.style.width = pct + '%';
    bar.append(fill);
    a.append(tag, title, sub, orn, foot, bar);
    wrap.append(a);
  }
  wrap.append(photoCard());
  wrap.append(giftCard());
}

function photoCard() {
  const a = document.createElement('a');
  a.className = 'card photos';
  a.href = '#/photos';
  const tag = document.createElement('span');
  tag.className = 'card-tag';
  tag.textContent = 'Fotos';
  const title = document.createElement('span');
  title.className = 'card-title';
  title.textContent = 'Zdjęcia';
  const sub = document.createElement('span');
  sub.className = 'card-sub';
  sub.textContent = 'Fotos mit kleinen Notizen';
  const orn = document.createElement('span');
  orn.className = 'card-orn';
  orn.textContent = '❧';
  const foot = document.createElement('span');
  foot.className = 'card-foot';
  foot.textContent = photoCount ? photoCount + ' · Zobacz i dodaj · Ansehen & hinzufügen' : 'Zobacz i dodaj · Ansehen & hinzufügen';
  a.append(tag, title, sub, orn, foot);
  return a;
}

function giftCard() {
  const a = document.createElement('a');
  a.className = 'card gift';
  a.href = '#/gift';
  const tag = document.createElement('span');
  tag.className = 'card-tag';
  tag.textContent = 'Prezent';
  const title = document.createElement('span');
  title.className = 'card-title';
  title.textContent = 'Für Karolina';
  const sub = document.createElement('span');
  sub.className = 'card-sub';
  sub.textContent = 'Dla Karoliny';
  const orn = document.createElement('span');
  orn.className = 'card-orn';
  orn.innerHTML =
    '<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="6" y="19" width="36" height="25" rx="2" fill="#e9c46a"/><rect x="3" y="13" width="42" height="9" rx="2" fill="#f3d58a"/><rect x="21" y="13" width="6" height="31" fill="#b3243f"/><path d="M24 13C16 3 8 6 11 11c2 3 9 2 13 2zM24 13c8-10 16-7 13-2-2 3-9 2-13 2z" fill="none" stroke="#b3243f" stroke-width="3" stroke-linejoin="round"/></svg>';
  const foot = document.createElement('span');
  foot.className = 'card-foot';
  foot.textContent = 'Otwórz · Öffnen';
  a.append(tag, title, sub, orn, foot);
  return a;
}

async function showLibrary() {
  show('library');
  renderCards();
  const note = $('#lib-note');
  note.textContent = '';
  try {
    const info = await api('ping', { timeout: 6000 });
    kvKnown = Boolean(info && info.kv);
    if (!kvKnown) note.textContent = 'Synchronizacja nie jest włączona · Synchronisation ist nicht eingerichtet';
    else {
      await Promise.all(BOOKS.map((b) => refreshProgress(b.id).catch(() => null)));
      try {
        const res = await api('photos', { timeout: 6000 });
        photoCount = (res.photos || []).length;
      } catch (e) {
        photoCount = null;
      }
    }
    if (document.body.dataset.view === 'library') renderCards();
  } catch (e) {
    if (e.status !== 401) note.textContent = 'Brak połączenia · Keine Verbindung';
  }
}

/* ------------------------------------------------------------------ */
/* Fotos                                                               */
/* ------------------------------------------------------------------ */

async function showPhotos() {
  show('photos');
  if (!photos) {
    photos = new Photos(views.photos);
    $('#ph-back').addEventListener('click', () => navigate('#/library'));
  }
  await photos.open();
}

/* ------------------------------------------------------------------ */
/* Geschenk                                                            */
/* ------------------------------------------------------------------ */

function showGift() {
  show('gift');
  if (!gift) {
    gift = new Gift(views.gift, new Confetti($('#confetti')));
    $('#gf-back').addEventListener('click', () => navigate('#/library'));
  }
  gift.open();
}

/* ------------------------------------------------------------------ */
/* Leser                                                               */
/* ------------------------------------------------------------------ */

function setLoading(on, text) {
  const box = $('#loading');
  box.hidden = !on;
  if (text) $('#loading-text').textContent = text;
}

function closeReader() {
  if (reader) {
    reader.destroy();
    reader = null;
  }
  setLoading(false);
}

async function openBook(id) {
  const meta = BOOKS.find((b) => b.id === id);
  if (!meta) return navigate('#/library');
  show('reader');
  setLoading(true, T[meta.lang].loading);
  const sync = new Sync(id);
  let book;
  try {
    [book] = await Promise.all([loadBook(id), sync.pull({ timeout: 3500 })]);
  } catch (e) {
    sync.destroy();
    setLoading(false);
    if (e.status === 401) return;
    alert(T[meta.lang].loadError);
    navigate('#/library');
    return;
  }
  if (location.hash !== '#/read/' + id) {
    sync.destroy();
    return;
  }
  const prog = sync.state.progress;
  const start = prog ? { c: prog.c, p: prog.p, o: prog.o, pct: prog.pct } : null;
  reader = new Reader({
    root: views.reader,
    book,
    lang: meta.lang,
    sync,
    prefs: prefs.load(),
    savePrefs: (p) => prefs.save(p),
    onExit: () => navigate('#/library'),
  });
  try {
    await reader.init(start);
  } catch (e) {
    console.error(e);
    closeReader();
    alert(T[meta.lang].loadError);
    navigate('#/library');
    return;
  }
  setLoading(false);
}

/* ------------------------------------------------------------------ */
/* Routing                                                             */
/* ------------------------------------------------------------------ */

function route() {
  const h = location.hash;
  if (!unlocked()) {
    if (reader) closeReader();
    if (photos) photos.close();
    if (gift) gift.close();
    return showLanding();
  }
  const m = /^#\/read\/(de|pl)$/.exec(h);
  if (reader && !m) closeReader();
  if (photos && h !== '#/photos') photos.close();
  if (gift && h !== '#/gift') gift.close();
  // Ist ein Code nötig, antwortet der Server mit 401 und 'kr-auth-fail' führt zur Eingabe zurück.
  if (m) return openBook(m[1]);
  if (h === '#/library') return showLibrary();
  if (h === '#/photos') return showPhotos();
  if (h === '#/gift') return showGift();
  return showLanding();
}

// Link mit Code:  https://…/#k=MEINCODE  speichert den Code auf diesem Gerät
const km = /^#k=(.+)$/.exec(location.hash);
if (km) {
  try {
    keyStore.set(decodeURIComponent(km[1]));
  } catch (e) {
    /* ungültig, ignorieren */
  }
  history.replaceState(null, '', location.pathname + location.search);
}

window.addEventListener('hashchange', route);
route();
