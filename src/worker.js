// Einstieg des Cloudflare-Workers.
// Nur Anfragen an /api/* laufen durch den Code (siehe run_worker_first in wrangler.jsonc),
// alles andere liefert Cloudflare direkt aus dem Ordner public/ aus.
import { handleApi } from './api.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      let parts;
      try {
        parts = url.pathname.slice(5).split('/').filter(Boolean).map(decodeURIComponent);
      } catch (e) {
        return new Response('{"error":"bad-path"}', { status: 400, headers: { 'content-type': 'application/json' } });
      }
      return handleApi(request, env, parts);
    }
    return env.ASSETS.fetch(request);
  },
};
