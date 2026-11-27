// cdp.mjs: finding a browser on any system, and never leaving one behind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, findChrome, chromeCandidates, liveBrowsers, CdpError } from '../../skills/rasm/scripts/lib/cdp.mjs';
import { openSession, ToolError } from '../../skills/rasm/scripts/lib/session.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const HAVE = !!findChrome();
const browser = { skip: HAVE ? false : 'no Chromium-family browser on this machine' };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** Wait for a process to leave the process table (a killed process lingers until it is reaped). At most 5 s. */
const gone = async (pid) => { const end = Date.now() + 5000; while (alive(pid)) { if (Date.now() > end) return false; await new Promise((r) => setTimeout(r, 20)); } return true; };

// ---------------------------------------------------------------- finding the browser (pure)

test('candidates on Linux: the usual paths, then every PATH folder', () => {
  const list = chromeCandidates({ os: 'linux', home: '/home/u', env: { PATH: '/opt/bin:/usr/local/bin' } });
  for (const p of ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/microsoft-edge', '/usr/bin/brave-browser', '/opt/bin/chromium', '/usr/local/bin/google-chrome']) assert.ok(list.includes(p), p);
  assert.ok(list.indexOf('/usr/bin/google-chrome') < list.indexOf('/opt/bin/chromium'), 'well-known paths come first');
  assert.ok(list.every((p) => !p.includes('\\')));
});

test('candidates on Windows follow the environment, not a hard-coded drive', () => {
  const env = { PROGRAMFILES: 'D:\\Programs', 'PROGRAMFILES(X86)': 'D:\\Programs (x86)', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local', Path: 'C:\\tools;C:\\bin\\' };
  const list = chromeCandidates({ os: 'win32', home: 'C:\\Users\\u', env });
  for (const p of ['D:\\Programs\\Google\\Chrome\\Application\\chrome.exe', 'D:\\Programs (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Users\\u\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Users\\u\\AppData\\Local\\BraveSoftware\\Brave-Browser\\Application\\brave.exe', 'C:\\tools\\chrome.exe', 'C:\\bin\\msedge.exe']) assert.ok(list.includes(p), p);
});

test('candidates on macOS include the user Applications folder', () => {
  const list = chromeCandidates({ os: 'darwin', home: '/Users/u', env: {} });
  assert.equal(list[0], '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  assert.ok(list.includes('/Users/u/Applications/Chromium.app/Contents/MacOS/Chromium'));
  assert.ok(list.includes('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'));
});

test('findChrome: the first candidate that exists, RASM_CHROME first, and null when it points nowhere', () => {
  const exists = (p) => p === '/usr/bin/chromium' || p === '/custom/chrome';
  assert.equal(findChrome({ os: 'linux', home: '/home/u', env: {}, exists }), '/usr/bin/chromium');
  assert.equal(findChrome({ os: 'linux', home: '/home/u', env: { RASM_CHROME: '/custom/chrome' }, exists }), '/custom/chrome');
  assert.equal(findChrome({ os: 'linux', home: '/home/u', env: { CHROME_PATH: '/custom/chrome' }, exists }), '/custom/chrome');
  assert.equal(findChrome({ os: 'linux', home: '/home/u', env: { RASM_CHROME: '/missing/chrome' }, exists }), null, 'a wrong setting is not silently replaced');
  assert.equal(findChrome({ os: 'linux', home: '/home/u', env: {}, exists: () => false }), null);
});

test('a browser setting that points nowhere is named in the error, with what to do', async () => {
  const saved = process.env.RASM_CHROME;
  process.env.RASM_CHROME = '/definitely/not/a/browser';
  try {
    await assert.rejects(launch(), (e) => e instanceof CdpError && /RASM_CHROME is set to "\/definitely\/not\/a\/browser"/.test(e.message) && /unset it|Point it/.test(e.message));
    await assert.rejects(openSession(join(HERE, '..', 'verifier', 'control', 'toaster')), (e) => e instanceof ToolError && /RASM_CHROME/.test(e.message));
  } finally { if (saved === undefined) delete process.env.RASM_CHROME; else process.env.RASM_CHROME = saved; }
  assert.equal(liveBrowsers(), 0);
});

// ---------------------------------------------------------------- a real browser

test('launch, evaluate, close: the process is gone and the profile removed', browser, async () => {
  const b = await launch();
  assert.equal(liveBrowsers(), 1);
  assert.ok(existsSync(b.profile));
  const page = await b.newPage({ width: 320, height: 240 });
  assert.equal(await page.eval('1 + 2'), 3);
  assert.equal(await page.eval('Promise.resolve({ a: [1, 2] })').then((v) => v.a[1]), 2);
  assert.deepEqual(await page.eval('[innerWidth, innerHeight, devicePixelRatio]'), [320, 240, 1]);
  await assert.rejects(page.eval('(() => { throw new Error("boom"); })()'), /Page threw: Error: boom/);
  await b.close();
  await b.close();                                   // twice is fine
  assert.equal(liveBrowsers(), 0);
  assert.ok(!existsSync(b.profile), 'the temporary profile is removed');
  assert.ok(await gone(b.pid), 'the browser process has exited');
  await assert.rejects(page.eval('1'), CdpError, 'a closed browser fails at once instead of hanging');
});

test('the page looks like an ordinary browser and cannot reach the network', browser, async () => {
  const b = await launch();
  try {
    const page = await b.newPage({ width: 200, height: 200 });
    assert.doesNotMatch(await page.eval('navigator.userAgent'), /Headless/);
    assert.notEqual(await page.eval('navigator.webdriver'), true);
    const t0 = Date.now();
    const r = await page.eval('fetch("https://example.com/").then((x) => "reached " + x.status, (e) => "blocked")');
    assert.equal(r, 'blocked');
    assert.ok(Date.now() - t0 < 5000, 'and it fails fast');
    assert.ok(page.requests.includes('https://example.com/'));
    assert.ok(page.failed.some((f) => f.includes('https://example.com/')), 'the failed request names its URL');
  } finally { await b.close(); }
});

test('nothing waits forever: a stuck page and an unmet condition both time out with a message', browser, async () => {
  const b = await launch();
  try {
    const page = await b.newPage({ width: 200, height: 200 });
    await assert.rejects(page.eval('new Promise(() => {})', { timeout: 300 }), /did not answer within 300 ms/);
    await assert.rejects(page.waitFor('false', { timeout: 200, what: 'the impossible' }), /Timed out after 200 ms waiting for: the impossible/);
    assert.equal(await page.waitFor('40 + 2'), 42);
  } finally { await b.close(); }
});

test('a browser that dies fails the next command at once, and close() still cleans up', browser, async () => {
  const b = await launch();
  const page = await b.newPage({ width: 200, height: 200 });
  const pending = page.eval('new Promise(() => {})', { timeout: 20000 });
  pending.catch(() => {});
  process.kill(b.pid, 'SIGKILL');
  await assert.rejects(pending, /closed unexpectedly|connection to the browser was lost/);
  await assert.rejects(page.eval('1'), CdpError);
  await b.close();
  assert.ok(!existsSync(b.profile));
  assert.equal(liveBrowsers(), 0);
});

test('several browsers at once use one set of process hooks, removed when the last closes', browser, async () => {
  const before = { exit: process.listenerCount('exit'), int: process.listenerCount('SIGINT') };
  const all = await Promise.all([launch(), launch(), launch()]);
  assert.equal(liveBrowsers(), 3);
  assert.equal(process.listenerCount('exit'), before.exit + 1, 'one exit hook, not one per browser');
  assert.equal(process.listenerCount('SIGINT'), before.int + 1);
  await Promise.all(all.map((b) => b.close()));
  assert.equal(liveBrowsers(), 0);
  assert.equal(process.listenerCount('exit'), before.exit);
  assert.equal(process.listenerCount('SIGINT'), before.int, 'Ctrl+C behaves normally again once no browser is open');
  for (const b of all) assert.ok(!existsSync(b.profile));
});

test('without WebGL the session says so and leaves nothing running', browser, async () => {
  const b = await launch({ args: ['--disable-3d-apis'] });
  let webgl;
  try { webgl = await (await b.newPage({ width: 100, height: 100 })).webgl(); } finally { await b.close(); }
  assert.equal(webgl, null, 'the flag really removes WebGL in this browser');
  await assert.rejects(openSession(join(HERE, '..', 'verifier', 'control', 'toaster'), { args: ['--disable-3d-apis'] }),
    (e) => e instanceof ToolError && /cannot create a WebGL2 context/.test(e.message) && /rasm doctor/.test(e.message) && /RASM_CHROME/.test(e.message));
  assert.equal(liveBrowsers(), 0);
});

// ---------------------------------------------------------------- the tool dies; the browser must not survive it

function hold(mode) {
  const child = spawn(process.execPath, [join(HERE, 'helpers', 'hold-browser.mjs'), mode], { stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));
  const started = new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (d) => { out += d; const nl = out.indexOf('\n'); if (nl > 0) resolve(JSON.parse(out.slice(0, nl))); });
    child.on('exit', () => reject(new Error('the helper exited before it reported its browser')));
  });
  return { child, exited, started };
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  test(`${signal} to the tool kills its browser, removes the profile and ends with that signal`, browser, async () => {
    const h = hold('wait');
    const info = await h.started;
    assert.ok(alive(info.pid) && existsSync(info.profile));
    h.child.kill(signal);
    const end = await h.exited;
    assert.equal(end.signal, signal, 'the tool still dies of the signal, so shells and CI see the usual status');
    assert.ok(!alive(info.pid), 'the browser was gone before the tool exited');
    assert.ok(!existsSync(info.profile), 'the profile folder was removed');
  });
}

for (const [mode, label, code] of [['throw', 'an uncaught error', 1], ['exit', 'process.exit()', 3]]) {
  test(`${label} in the tool still kills its browser and removes the profile`, browser, async () => {
    const h = hold(mode);
    const info = await h.started;
    const end = await h.exited;
    assert.equal(end.code, code);
    assert.ok(!existsSync(info.profile), 'the profile folder was removed');
    assert.ok(await gone(info.pid), 'the browser process has exited');
  });
}
