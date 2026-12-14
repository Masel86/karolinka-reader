// Server-Teil: alles unter /api/...
//
//   GET  /api/ping          Prüft den Zugangscode (und ob der Speicher verbunden ist)
//   GET  /api/book/:id      Buchtext (id = de | pl)
//   GET  /api/state/:id     Lesestand + Markierungen/Notizen
//   PUT  /api/state/:id     Stand zusammenführen und speichern
//
// Optionaler Schutz: Ist das Secret READER_KEY gesetzt, braucht jede Anfrage den Header
// x-reader-key (URL-kodiert) mit diesem Code. Ohne Secret ist die Seite offen.
// Notizen liegen im KV-Speicher (Binding "STATE").

import { cleanState, emptyState, mergeState } from '../public/js/merge.js';
import de from '../data/de.json';
import pl from '../data/pl.json';

const BOOKS = { de, pl };
const MAX_BODY = 400 * 1024;
const enc = new TextEncoder();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

// true = Code stimmt, false = falsch, null = READER_KEY ist nicht eingerichtet
async function checkKey(request, env) {
  const secret = typeof env.READER_KEY === 'string' ? env.READER_KEY : '';
  if (!secret) return null;
  let given = request.headers.get('x-reader-key') || '';
  try {
    given = decodeURIComponent(given);
  } catch (e) {
    given = '';
  }
  const [a, b] = await Promise.all([sha256(given), sha256(secret)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/* ------------------------------------------------------------------ */
/* Fotos                                                               */
/* ------------------------------------------------------------------ */
//
//   GET    /api/photos               Liste (id, Text, Größe, Zeit), neueste zuerst
//   PUT    /api/photo/:id/full       Bild (JPEG, groß)
//   PUT    /api/photo/:id/thumb      Vorschaubild (JPEG, klein)
//   PUT    /api/photo/:id            Eintrag anlegen { cap, w, h }  (zuletzt, macht das Foto sichtbar)
//   PATCH  /api/photo/:id            Text ändern { cap }
//   DELETE /api/photo/:id            Foto löschen
//   GET    /api/photo/:id/full|thumb Bild
//
// KV-Schlüssel: pm:<id> (Eintrag, Daten in den Metadaten), pf:<id> (Bild), pt:<id> (Vorschau)

const PHOTO_MAX = 300; // höchstens so viele Fotos (kostenloser Speicher: 1 GB)
const FULL_MAX = 2 * 1024 * 1024;
const THUMB_MAX = 300 * 1024;
const CAP_MAX = 300;

const isPhotoId = (s) => typeof s === 'string' && /^[a-z0-9]{4,40}$/i.test(s);

function isJpeg(buf) {
  if (buf.byteLength < 100) return false;
  const u = new Uint8Array(buf, 0, 3);
  return u[0] === 0xff && u[1] === 0xd8 && u[2] === 0xff;
}

function clampInt(v, min, max) {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min;
}

// KV erlaubt höchstens 1024 Byte Metadaten: Text bei Bedarf kürzen
function fitMeta(meta) {
  let cap = String(meta.cap || '').trim().slice(0, CAP_MAX);
  for (;;) {
    const m = { ...meta, cap };
    if (enc.encode(JSON.stringify(m)).length <= 950 || !cap) return m;
    cap = cap.slice(0, Math.max(0, cap.length - 20));
  }
}

async function readJson(request, max) {
  const text = await request.text();
  if (text.length > max) return null;
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' ? v : null;
  } catch (e) {
    return null;
  }
}

async function listPhotos(env) {
  if (!env.STATE) return json({ error: 'kv-missing' }, 503);
  const photos = [];
  let cursor;
  do {
    const r = await env.STATE.list({ prefix: 'pm:', cursor, limit: 1000 });
    for (const k of r.keys) {
      const m = k.metadata || {};
      photos.push({ id: k.name.slice(3), cap: m.cap || '', w: m.w || 0, h: m.h || 0, ts: m.ts || 0 });
    }
    cursor = r.list_complete ? undefined : r.cursor;
  } while (cursor);
  photos.sort((a, b) => b.ts - a.ts);
  return json({ photos });
}

async function handlePhoto(request, env, id, kind) {
  if (!env.STATE) return json({ error: 'kv-missing' }, 503);
  const method = request.method;

  if (kind === 'full' || kind === 'thumb') {
    const key = (kind === 'full' ? 'pf:' : 'pt:') + id;
    if (method === 'GET') {
      const v = await env.STATE.get(key, 'arrayBuffer');
      if (!v) return json({ error: 'not-found' }, 404);
      return new Response(v, {
        headers: {
          'content-type': 'image/jpeg',
          'cache-control': 'private, max-age=31536000, immutable',
          'x-content-type-options': 'nosniff',
        },
      });
    }
    if (method === 'PUT') {
      const max = kind === 'full' ? FULL_MAX : THUMB_MAX;
      if (Number(request.headers.get('content-length') || 0) > max) return json({ error: 'too-large' }, 413);
      const buf = await request.arrayBuffer();
      if (buf.byteLength > max) return json({ error: 'too-large' }, 413);
      if (!isJpeg(buf)) return json({ error: 'not-jpeg' }, 400);
      await env.STATE.put(key, buf);
      return json({ ok: true });
    }
    return json({ error: 'method' }, 405);
  }

  if (kind !== undefined) return json({ error: 'not-found' }, 404);
  const mkey = 'pm:' + id;

  if (method === 'PUT') {
    const body = await readJson(request, 4096);
    if (!body) return json({ error: 'bad-json' }, 400);
    const existing = await env.STATE.list({ prefix: 'pm:', limit: PHOTO_MAX + 1 });
    const known = existing.keys.some((k) => k.name === mkey);
    if (!known && existing.keys.length >= PHOTO_MAX) return json({ error: 'full' }, 409);
    const meta = fitMeta({
      cap: typeof body.cap === 'string' ? body.cap : '',
      w: clampInt(body.w, 1, 20000),
      h: clampInt(body.h, 1, 20000),
      ts: Date.now(),
    });
    await env.STATE.put(mkey, '1', { metadata: meta });
    return json({ id, ...meta });
  }

  if (method === 'PATCH') {
    const body = await readJson(request, 4096);
    if (!body || typeof body.cap !== 'string') return json({ error: 'bad-json' }, 400);
    const cur = await env.STATE.getWithMetadata(mkey);
    if (cur.value === null) return json({ error: 'not-found' }, 404);
    const meta = fitMeta({ ...(cur.metadata || {}), cap: body.cap });
    await env.STATE.put(mkey, '1', { metadata: meta });
    return json({ id, ...meta });
  }

  if (method === 'DELETE') {
    await Promise.all([env.STATE.delete(mkey), env.STATE.delete('pf:' + id), env.STATE.delete('pt:' + id)]);
    return json({ ok: true });
  }

  return json({ error: 'method' }, 405);
}

export async function handleApi(request, env, parts) {
  // Ist kein READER_KEY eingerichtet, ist die Seite offen (ohne Code erreichbar).
  // Sobald das Secret READER_KEY gesetzt ist, verlangt jede Anfrage den Code.
  const ok = await checkKey(request, env);
  if (ok === false) {
    await new Promise((r) => setTimeout(r, 400)); // bremst Raten
    return json({ error: 'bad-key' }, 401);
  }

  const [route, id] = parts;
  const method = request.method;

  if (route === 'ping' && method === 'GET') {
    return json({ ok: true, kv: Boolean(env.STATE), open: ok === null });
  }

  if (route === 'book' && Object.hasOwn(BOOKS, id)) {
    if (method !== 'GET') return json({ error: 'method' }, 405);
    return json(BOOKS[id]);
  }

  if (route === 'photos' && method === 'GET') return listPhotos(env);
  if (route === 'photo' && isPhotoId(id)) return handlePhoto(request, env, id, parts[2]);

  if (route === 'state' && Object.hasOwn(BOOKS, id)) {
    if (!env.STATE) return json({ error: 'kv-missing' }, 503);
    const key = 'state:' + id;
    const stored = cleanState((await env.STATE.get(key, 'json').catch(() => null)) || emptyState());

    if (method === 'GET') return json(stored);

    if (method === 'PUT') {
      const text = await request.text();
      if (text.length > MAX_BODY) return json({ error: 'too-large' }, 413);
      let body;
      try {
        body = JSON.parse(text);
      } catch (e) {
        return json({ error: 'bad-json' }, 400);
      }
      const merged = mergeState(stored, cleanState(body));
      await env.STATE.put(key, JSON.stringify(merged));
      return json(merged);
    }
    return json({ error: 'method' }, 405);
  }

  return json({ error: 'not-found' }, 404);
}
