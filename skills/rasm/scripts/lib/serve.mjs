// A tiny static file server (no dependencies). `mounts` maps URL prefixes to folders, longest prefix first,
// so a figure can be served from its own folder while `/__rasm/` always comes from the skill's own engine.
//
// It is a local tool, and it stays local: it listens on 127.0.0.1 only, answers only requests addressed to this
// machine by name (so another web site cannot reach it through a DNS trick), sends no cross-origin permission,
// serves only GET and HEAD, and never leaves the mounted folders.

import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.obj': 'text/plain; charset=utf-8', '.stl': 'model/stl',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.wasm': 'application/wasm', '.map': 'application/json',
};
const LOCAL_NAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * The file a URL path maps to, or a refusal. Pure, so it can be tested without a socket.
 * @param {[string, string][]} table  [prefix ending in '/', absolute folder] pairs, longest prefix first
 * @param {string} rawPath            the request path, still percent-encoded, with or without a query
 * @returns {{ file: string, pathname: string } | { status: number, pathname?: string }}
 */
export function resolvePath(table, rawPath) {
  let pathname;
  try { pathname = decodeURIComponent(new URL(rawPath, 'http://x').pathname); } catch { return { status: 400 }; }
  if (pathname.includes('\0')) return { status: 400, pathname };
  const probe = pathname.endsWith('/') ? pathname : pathname + '/';
  const hit = table.find(([prefix]) => probe.startsWith(prefix));
  if (!hit) return { status: 404, pathname };
  const [prefix, root] = hit;
  const rel = normalize(pathname.slice(Math.min(prefix.length, pathname.length)).replace(/\\/g, '/')).replace(/^([/\\])+/, '');
  const file = join(root, rel);
  if (file !== root && !file.startsWith(root + sep)) return { status: 403, pathname };
  return { file, pathname };
}

/**
 * @param {Record<string,string>} mounts  e.g. { '/': figureDir, '/__rasm/': engineDir }
 * @returns {Promise<{ url: string, port: number, close: () => Promise<void>, hits: string[] }>}
 */
export function serve(mounts, { port = 0, host = '127.0.0.1' } = {}) {
  const table = Object.entries(mounts)
    .map(([prefix, dir]) => [prefix.endsWith('/') ? prefix : prefix + '/', resolve(dir)])
    .sort((a, b) => b[0].length - a[0].length);
  const hits = [];
  const server = createServer((req, res) => {
    const say = (status, text, headers = {}) => { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); res.end(req.method === 'HEAD' ? undefined : text); };
    const name = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
    if (!LOCAL_NAMES.has(name)) return say(403, 'Forbidden: this server only answers requests addressed to 127.0.0.1 or localhost.');
    if (req.method !== 'GET' && req.method !== 'HEAD') return say(405, 'Only GET and HEAD are served.', { Allow: 'GET, HEAD' });
    const r = resolvePath(table, req.url);
    if (r.pathname) hits.push(r.pathname);
    if (r.pathname === '/favicon.ico') { res.writeHead(204).end(); return; }
    if (r.status) return say(r.status, r.status === 403 ? 'Forbidden' : r.status === 400 ? 'Bad request' : `Not found: ${r.pathname}`);
    let file = r.file, st;
    try { st = statSync(file); } catch { st = null; }
    if (st && st.isDirectory()) {
      if (!r.pathname.endsWith('/')) { res.writeHead(301, { Location: r.pathname + '/' }).end(); return; }
      file = join(file, 'index.html');
      try { st = statSync(file); } catch { st = null; }
    }
    if (!st || !st.isFile()) return say(404, `Not found: ${r.pathname}`);
    res.writeHead(200, {
      'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
  return new Promise((ok, fail) => {
    server.once('error', (e) => fail(e.code === 'EADDRINUSE' ? new Error(`Port ${port} is already in use. Pass another one with --port, or stop the other server.`) : e));
    server.listen(port, host, () => {
      const bound = server.address().port;
      ok({
        url: `http://${host}:${bound}`, port: bound, hits,
        close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }),
      });
    });
  });
}
