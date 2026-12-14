// Lokaler Speicher, Zugriff auf /api und Abgleich zwischen Geräten.
import { cleanState, emptyState, mergeState, sameState } from './merge.js';

function lsGet(key) {
  try {
    return localStorage.getItem(key);
  } catch (e) {
    return null;
  }
}
function lsSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (e) {
    /* voll oder gesperrt: dann eben ohne Zwischenspeicher */
  }
}
function lsDel(key) {
  try {
    localStorage.removeItem(key);
  } catch (e) {
    /* egal */
  }
}
function lsJSON(key) {
  try {
    return JSON.parse(lsGet(key) || 'null');
  } catch (e) {
    return null;
  }
}

export const keyStore = {
  get: () => lsGet('kr.key') || '',
  set: (v) => lsSet('kr.key', v),
  clear: () => lsDel('kr.key'),
};

export const prefs = {
  load() {
    const p = lsJSON('kr.prefs') || {};
    return {
      fs: Number.isInteger(p.fs) && p.fs >= 0 && p.fs <= 5 ? p.fs : 2,
      theme: ['light', 'sepia', 'night'].includes(p.theme) ? p.theme : 'light',
    };
  },
  save(p) {
    lsSet('kr.prefs', JSON.stringify(p));
  },
};

export class ApiError extends Error {
  constructor(status, code) {
    super(code || 'HTTP ' + status);
    this.status = status;
    this.code = code || '';
  }
}

// Bilder holen (mit Zugangscode im Kopf, daher als Blob statt <img src>)
export async function apiBlob(path, { timeout = 30000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch('/api/' + path, { headers: { 'x-reader-key': encodeURIComponent(keyStore.get()) }, signal: ctrl.signal });
    if (res.status === 401) {
      keyStore.clear();
      window.dispatchEvent(new Event('kr-auth-fail'));
      throw new ApiError(401, 'bad-key');
    }
    if (!res.ok) throw new ApiError(res.status);
    return await res.blob();
  } finally {
    clearTimeout(timer);
  }
}

// Bilddatei senden
export async function apiUpload(path, blob, { timeout = 90000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch('/api/' + path, {
      method: 'PUT',
      headers: { 'x-reader-key': encodeURIComponent(keyStore.get()), 'content-type': 'image/jpeg' },
      body: blob,
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => null);
    if (res.status === 401) {
      keyStore.clear();
      window.dispatchEvent(new Event('kr-auth-fail'));
      throw new ApiError(401, 'bad-key');
    }
    if (!res.ok) throw new ApiError(res.status, data && data.error);
    return data;
  } finally {
    clearTimeout(timer);
  }
}

export async function api(path, { method = 'GET', body, keepalive = false, timeout = 8000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const headers = { 'x-reader-key': encodeURIComponent(keyStore.get()) };
    if (body) headers['content-type'] = 'application/json';
    const res = await fetch('/api/' + path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      keepalive,
      cache: 'no-store',
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => null);
    if (res.status === 401) {
      keyStore.clear();
      window.dispatchEvent(new Event('kr-auth-fail'));
      throw new ApiError(401, 'bad-key');
    }
    if (!res.ok) throw new ApiError(res.status, data && data.error);
    return data;
  } finally {
    clearTimeout(timer);
  }
}

export async function loadBook(id) {
  const cacheKey = 'kr.book.' + id;
  try {
    const book = await api('book/' + id, { timeout: 10000 });
    lsSet(cacheKey, JSON.stringify(book));
    return book;
  } catch (e) {
    if (e.status === 401) throw e;
    const cached = lsJSON(cacheKey);
    if (cached && Array.isArray(cached.chapters)) return { ...cached, fromCache: true };
    throw e;
  }
}

// Lesefortschritt für die Bibliothek (ohne ein Buch zu öffnen)
export function localProgress(id) {
  const s = cleanState(lsJSON('kr.state.' + id) || emptyState());
  return s.progress;
}

export async function refreshProgress(id) {
  const remote = cleanState(await api('state/' + id, { timeout: 6000 }));
  const local = cleanState(lsJSON('kr.state.' + id) || emptyState());
  const merged = mergeState(local, remote);
  lsSet('kr.state.' + id, JSON.stringify(merged));
  return merged.progress;
}

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// Lesestand + Markierungen eines Buches: lokal gespeichert, mit dem Server abgeglichen.
export class Sync {
  constructor(id) {
    this.id = id;
    this.lsKey = 'kr.state.' + id;
    this.state = cleanState(lsJSON(this.lsKey) || emptyState());
    this.status = 'idle'; // idle | synced | pending | offline | off
    this.listeners = new Set();
    this.timer = 0;
    this.dirty = false;
    this.inflight = false;
    this.kvOff = false;
    this.onOnline = () => this.flush();
    this.onVis = () => {
      if (document.visibilityState === 'hidden') this.flush({ keepalive: true });
      else this.pull({ timeout: 4000 });
    };
    addEventListener('online', this.onOnline);
    document.addEventListener('visibilitychange', this.onVis);
    addEventListener('pagehide', this.onVis);
  }

  destroy() {
    clearTimeout(this.timer);
    removeEventListener('online', this.onOnline);
    document.removeEventListener('visibilitychange', this.onVis);
    removeEventListener('pagehide', this.onVis);
    this.listeners.clear();
  }

  on(cb) {
    this.listeners.add(cb);
    cb(this.status);
  }

  setStatus(s) {
    this.status = s;
    this.listeners.forEach((cb) => cb(s));
  }

  save() {
    lsSet(this.lsKey, JSON.stringify(this.state));
  }

  fail(e) {
    if (e && e.code === 'kv-missing') {
      this.kvOff = true;
      this.dirty = false;
      this.setStatus('off');
    } else if (e && e.status === 401) {
      this.setStatus('offline');
    } else {
      this.setStatus('offline');
    }
  }

  async pull({ timeout = 8000 } = {}) {
    if (this.kvOff) return false;
    try {
      const remote = cleanState(await api('state/' + this.id, { timeout }));
      const merged = mergeState(this.state, remote);
      const localHasMore = !sameState(merged, remote);
      this.state = merged;
      this.save();
      this.setStatus(this.dirty || localHasMore ? 'pending' : 'synced');
      if (localHasMore) this.schedule(300);
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    }
  }

  schedule(delay = 2500) {
    this.dirty = true;
    if (!this.kvOff) this.setStatus('pending');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), delay);
  }

  async flush({ keepalive = false } = {}) {
    clearTimeout(this.timer);
    if (!this.dirty || this.kvOff || this.inflight) return;
    this.inflight = true;
    this.dirty = false;
    try {
      const res = cleanState(await api('state/' + this.id, { method: 'PUT', body: this.state, keepalive }));
      this.state = mergeState(this.state, res);
      this.save();
      this.setStatus(this.dirty ? 'pending' : 'synced');
    } catch (e) {
      this.dirty = true;
      this.fail(e);
      if (!this.kvOff && e.status !== 401) this.timer = setTimeout(() => this.flush(), 15000);
    } finally {
      this.inflight = false;
    }
    // Während des Sendens kam eine weitere Änderung dazu
    if (this.dirty && this.status === 'pending') this.schedule(800);
  }

  setProgress(p) {
    this.state.progress = { c: p.c, p: p.p, o: p.o, pct: p.pct, ts: Date.now() };
    this.save();
    this.schedule();
  }

  upsertHl(h) {
    h.ts = Date.now();
    this.state.hl[h.id] = h;
    this.save();
    this.schedule(1200);
  }

  deleteHl(id) {
    this.state.hl[id] = { id, ts: Date.now(), del: 1 };
    this.save();
    this.schedule(1200);
  }

  liveHighlights() {
    return Object.values(this.state.hl).filter((h) => !h.del);
  }
}
