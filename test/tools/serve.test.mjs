// serve.mjs: it serves the mounted folders and nothing else.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { serve, resolvePath } from '../../skills/rasm/scripts/lib/serve.mjs';

let base, srv;
const SECRET = 'TOP-SECRET-DO-NOT-SERVE';

before(async () => {
  base = mkdtempSync(join(tmpdir(), 'rasm-serve-'));
  mkdirSync(join(base, 'site', 'sub'), { recursive: true });
  mkdirSync(join(base, 'engine'));
  writeFileSync(join(base, 'secret.txt'), SECRET);                 // beside the roots, never inside one
  writeFileSync(join(base, 'site', 'figure.js'), 'export default 1;\n');
  writeFileSync(join(base, 'site', 'sub', 'index.html'), '<p>sub</p>');
  writeFileSync(join(base, 'engine', 'rasm.js'), '// engine\n');
  srv = await serve({ '/': join(base, 'site'), '/__rasm/': join(base, 'engine') });
});
after(async () => { await srv.close(); rmSync(base, { recursive: true, force: true }); });

/** A request with the path sent exactly as written (fetch and URL would tidy `..` away before sending). */
const get = (path, { method = 'GET', headers = {} } = {}) => new Promise((resolve, reject) => {
  const req = request({ host: '127.0.0.1', port: srv.port, path, method, headers }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
  });
  req.on('error', reject);
  req.end();
});

test('serves files from the mounted folders with the right type', async () => {
  const r = await get('/figure.js');
  assert.equal(r.status, 200);
  assert.equal(r.body, 'export default 1;\n');
  assert.match(r.headers['content-type'], /^text\/javascript/);
  assert.equal(r.headers['cache-control'], 'no-store');
  const e = await get('/__rasm/rasm.js');
  assert.equal(e.status, 200); assert.equal(e.body, '// engine\n');
  assert.equal((await get('/figure.js?style=bits&t=3')).status, 200, 'a query string is ignored');
});

test('folders redirect to a trailing slash and then serve index.html', async () => {
  const r = await get('/sub');
  assert.equal(r.status, 301); assert.equal(r.headers.location, '/sub/');
  assert.equal((await get('/sub/')).body, '<p>sub</p>');
});

test('missing files are 404 and a favicon request is quietly empty', async () => {
  assert.equal((await get('/nope.js')).status, 404);
  assert.equal((await get('/favicon.ico')).status, 204);
});

const TRAVERSALS = [
  '/../secret.txt', '/..%2fsecret.txt', '/%2e%2e/secret.txt', '/%2e%2e%2fsecret.txt', '/sub/../../secret.txt', '/sub/..%2f..%2fsecret.txt',
  '/..\\secret.txt', '/..%5csecret.txt', '/%2e%2e%5csecret.txt', '/sub/%2e%2e/%2e%2e/secret.txt', '/....//secret.txt', '/..;/secret.txt',
  '/__rasm/../secret.txt', '/__rasm/..%2fsecret.txt', '/__rasm/%2e%2e%2f%2e%2e%2fsecret.txt', '/__rasm/..%2f..%2fsite%2f..%2fsecret.txt',
  '//secret.txt', '/%00/../secret.txt', '/figure.js%00.txt', '/%', '/%zz',
];
for (const path of TRAVERSALS) {
  test(`path traversal is refused: ${path}`, async () => {
    const r = await get(path);
    assert.notEqual(r.status, 200, `${path} was served`);
    assert.ok([400, 403, 404].includes(r.status), `${path} gave ${r.status}`);
    assert.ok(!r.body.includes(SECRET), `${path} leaked the file outside the root`);
  });
}

test('a path that only looks like traversal but stays inside is still served', async () => {
  assert.equal((await get('/sub/../figure.js')).status, 200);
  assert.equal((await get('/__rasm/./rasm.js')).status, 200);
});

test('resolvePath never returns a file outside its root (also for Windows-style input)', () => {
  const root = join(base, 'site');
  const table = [['/__rasm/', join(base, 'engine')], ['/', root]];
  for (const p of [...TRAVERSALS, '/C:/Windows/win.ini', '/c:%5cwindows%5cwin.ini', '/%5c%5cserver%5cshare%5cx', '/a/b/../../../../etc/passwd']) {
    const r = resolvePath(table, p);
    if (r.file) assert.ok(r.file === root || r.file.startsWith(root + sep) || r.file.startsWith(join(base, 'engine') + sep) || r.file === join(base, 'engine'), `${p} resolved to ${r.file}`);
    else assert.ok([400, 403, 404].includes(r.status));
  }
  assert.deepEqual(resolvePath(table, '/../secret.txt'), resolvePath(table, '/secret.txt'), 'a plain .. is folded away by URL rules: it names a file inside the root');
  assert.equal(resolvePath(table, '/../secret.txt').file, join(root, 'secret.txt'));
  assert.equal(resolvePath(table, '/%2e%2e%2fsecret.txt').status, 403);
  assert.equal(resolvePath(table, '/%').status, 400);
});

test('only requests addressed to this machine are answered (no DNS rebinding)', async () => {
  assert.equal((await get('/figure.js', { headers: { Host: 'evil.example' } })).status, 403);
  assert.equal((await get('/figure.js', { headers: { Host: `evil.example:${srv.port}` } })).status, 403);
  assert.equal((await get('/figure.js', { headers: { Host: `localhost:${srv.port}` } })).status, 200);
  assert.equal((await get('/figure.js', { headers: { Host: `127.0.0.1:${srv.port}` } })).status, 200);
});

test('no cross-origin permission is given and only GET and HEAD are served', async () => {
  const r = await get('/figure.js', { headers: { Origin: 'https://evil.example' } });
  assert.equal(r.headers['access-control-allow-origin'], undefined);
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
  for (const method of ['POST', 'PUT', 'DELETE']) assert.equal((await get('/figure.js', { method })).status, 405, method);
  const head = await get('/figure.js', { method: 'HEAD' });
  assert.equal(head.status, 200); assert.equal(head.body, ''); assert.equal(head.headers['content-length'], '18');
});

test('it listens on 127.0.0.1 only, records what was asked, and reports a busy port', async () => {
  assert.equal(srv.url, `http://127.0.0.1:${srv.port}`);
  assert.ok(srv.hits.includes('/figure.js'));
  await assert.rejects(serve({ '/': join(base, 'site') }, { port: srv.port }), /already in use/);
});
