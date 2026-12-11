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
