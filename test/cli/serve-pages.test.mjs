// `rasm serve` on a folder that is not a figure but holds pages (the repository's gallery, a site with figures).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLI, scratch, rasm } from './helpers.mjs';

/** Start `rasm serve <args>` and resolve with what it printed once an address is there. Kill it with stop(). */
function serving(args) {
  const child = spawn(process.execPath, [CLI, 'serve', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  const stop = () => { try { child.kill('SIGKILL'); } catch { /* already gone */ } };
  return new Promise((done, fail) => {
    const timer = setTimeout(() => { stop(); fail(new Error(`rasm serve printed no address in 10 s. Output: ${out}`)); }, 10000);
    const read = (d) => { out += d; if (/Ctrl\+C/.test(out)) { clearTimeout(timer); done({ out, stop }); } };
    child.stdout.on('data', read); child.stderr.on('data', read);
    child.once('exit', (code) => { clearTimeout(timer); fail(new Error(`rasm serve exited with ${code}. Output: ${out}`)); });
  });
}

test('serve: a folder of pages is served as it is, and its pages are listed', async (t) => {
  const dir = scratch(t);
  mkdirSync(join(dir, 'gallery'));
  writeFileSync(join(dir, 'gallery', 'index.html'), '<!doctype html><title>gallery</title><p>figures</p>');
  mkdirSync(join(dir, 'data'));
  writeFileSync(join(dir, 'data', 'list.json'), '[1, 2, 3]');
  const s = await serving([dir, '--port', '0']);
  try {
    const page = /(http:\/\/127\.0\.0\.1:\d+)\/gallery\//.exec(s.out);
    assert.ok(page, `the gallery page should be listed, got:\n${s.out}`);
    assert.doesNotMatch(s.out, /\/data\//, 'a folder with no index.html is not listed as a page');
    const html = await (await fetch(`${page[1]}/gallery/`)).text();
    assert.match(html, /figures/);
    assert.deepEqual(await (await fetch(`${page[1]}/data/list.json`)).json(), [1, 2, 3], 'every file of the folder is reachable');
  } finally { s.stop(); }
});

test('serve: a folder with neither a figure nor a page is refused with the way forward', (t) => {
  const dir = scratch(t);
  const r = rasm(['serve', dir, '--port', '0']);
  assert.equal(r.code, 2);
  assert.match(r.err, /has no figure\.js/);
});
