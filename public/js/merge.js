// Gemeinsame Logik für Browser UND Server (functions/api/[[path]].js importiert diese Datei).
//
// Zustand eines Buches:
//   { v:1,
//     progress: { c, p, o, pct, ts } | null,         // Kapitel, Absatz, Zeichen, Prozent, Zeitstempel
//     hl: { <id>: { id, c, s:[[p,a,b],...], q, n, col, ts, del? } } }  // Markierungen und Notizen
//
// Beim Zusammenführen gewinnt je Eintrag der neuere Zeitstempel. Gelöschte
// Markierungen bleiben als "del"-Eintrag erhalten, damit sie auf anderen
// Geräten ebenfalls verschwinden.

export const COLORS = ['y', 'g', 'p', 'b'];
export const emptyState = () => ({ v: 1, progress: null, hl: {} });

const MAX_HL = 2000;

function str(v, max) {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

function int(v, min, max) {
  const n = Math.trunc(Number(v));
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

export function cleanProgress(p) {
  if (!p || typeof p !== 'object') return null;
  const pct = Number(p.pct);
  return {
    c: int(p.c, 0, 999),
    p: int(p.p, 0, 9999),
    o: int(p.o, 0, 100000),
    pct: Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : 0,
    ts: int(p.ts, 0, Number.MAX_SAFE_INTEGER),
  };
}

export function cleanHighlight(h) {
  if (!h || typeof h !== 'object') return null;
  const id = str(h.id, 40);
  if (!/^[a-z0-9]{4,40}$/i.test(id)) return null;
  const ts = int(h.ts, 0, Number.MAX_SAFE_INTEGER);
  if (h.del) return { id, ts, del: 1 };
  const segs = [];
  if (Array.isArray(h.s)) {
    for (const s of h.s.slice(0, 60)) {
      if (!Array.isArray(s) || s.length < 3) continue;
      const p = int(s[0], 0, 9999);
      const a = int(s[1], 0, 100000);
      const b = int(s[2], 0, 100000);
      if (b > a) segs.push([p, a, b]);
    }
  }
  if (!segs.length) return null;
  return {
    id,
    c: int(h.c, 0, 999),
    s: segs,
    q: str(h.q, 3000),
    n: str(h.n, 5000),
    col: COLORS.includes(h.col) ? h.col : 'y',
    ts,
  };
}

export function cleanState(s) {
  const out = emptyState();
  if (!s || typeof s !== 'object') return out;
  out.progress = cleanProgress(s.progress);
  if (s.hl && typeof s.hl === 'object') {
    let n = 0;
    for (const key of Object.keys(s.hl)) {
      if (n >= MAX_HL) break;
      const h = cleanHighlight(s.hl[key]);
      if (h) {
        out.hl[h.id] = h;
        n++;
      }
    }
  }
  return out;
}

function newer(x, y) {
  if (!x) return y;
  if (!y) return x;
  return y.ts >= x.ts ? y : x;
}

export function mergeState(a, b) {
  const out = emptyState();
  out.progress = newer(a.progress, b.progress);
  const ids = new Set([...Object.keys(a.hl), ...Object.keys(b.hl)]);
  for (const id of ids) out.hl[id] = newer(a.hl[id], b.hl[id]);
  return out;
}

export function sameState(a, b) {
  const pa = a.progress ? a.progress.ts : -1;
  const pb = b.progress ? b.progress.ts : -1;
  if (pa !== pb) return false;
  const ka = Object.keys(a.hl);
  if (ka.length !== Object.keys(b.hl).length) return false;
  for (const id of ka) {
    if (!b.hl[id] || b.hl[id].ts !== a.hl[id].ts) return false;
  }
  return true;
}
