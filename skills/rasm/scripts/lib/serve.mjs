// A tiny static file server (no dependencies). `mounts` maps URL prefixes to folders, longest prefix first,
// so a figure can be served from its own folder while `/rasm/` always comes from the skill's own engine.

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

/**
 * @param {Record<string,string>} mounts  e.g. { '/': figureDir, '/rasm/': engineDir }
 * @returns {Promise<{ url: string, port: number, close: () => Promise<void>, hits: string[] }>}
 */
export function serve(mounts, { port = 0, host = '127.0.0.1' } = {}) {
  const table = Object.entries(mounts)
    .map(([prefix, dir]) => [prefix.endsWith('/') ? prefix : prefix + '/', resolve(dir)])
    .sort((a, b) => b[0].length - a[0].length);
  const hits = [];
  const server = createServer((req, res) => {
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end('Bad request'); return; }
    hits.push(pathname);
    if (pathname === '/favicon.ico') { res.writeHead(204).end(); return; }
    const probe = pathname.endsWith('/') ? pathname : pathname + '/';
    const hit = table.find(([prefix]) => probe.startsWith(prefix));
    if (!hit) { res.writeHead(404).end('Not found'); return; }
    const [prefix, root] = hit;
    let rel = normalize(pathname.slice(Math.min(prefix.length, pathname.length))).replace(/^([/\\])+/, '');
    let file = join(root, rel);
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end('Forbidden'); return; }
    let st;
    try { st = statSync(file); } catch { st = null; }
    if (st && st.isDirectory()) {
      if (!pathname.endsWith('/')) { res.writeHead(301, { Location: pathname + '/' }).end(); return; }
      file = join(file, 'index.html');
      try { st = statSync(file); } catch { st = null; }
    }
    if (!st || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }).end(`Not found: ${pathname}`); return; }
    res.writeHead(200, {
      'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size, 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*',
    });
    createReadStream(file).pipe(res);
  });
  return new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, host, () => {
      const p = server.address().port;
      ok({
        url: `http://${host}:${p}`, port: p, hits,
        close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }),
      });
    });
  });
}
