// Zero-dependency Chrome DevTools Protocol driver.
// Needs Node 22+ (global WebSocket) and any Chromium-family browser already installed.
// It is the skill's "eyes and hands": load a page, read its console, take screenshots, move a real mouse.
//
// Promises this module keeps:
//   - the browser process never outlives the tool: it is killed on close(), on a failed launch, when Node exits for any
//     reason (including an uncaught error) and on SIGINT / SIGTERM / SIGHUP;
//   - the temporary profile folder is removed in all of those cases;
//   - nothing waits forever: every command has a deadline, and a browser that dies fails the pending commands at once;
//   - no pipe is shared with the browser: its messages go to a file in its own profile folder. A browser starts
//     helper processes (a crash handler among them) that inherit its output and can outlive it; with a pipe, one
//     such orphan kept this process from ever exiting;
//   - the page cannot reach the network: every host except this machine is sent to a dead proxy.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, readdirSync, statSync, openSync, closeSync, readFileSync } from 'node:fs';
import { tmpdir, platform, homedir } from 'node:os';
import { join } from 'node:path';

const MAC = [
  'Google Chrome.app/Contents/MacOS/Google Chrome', 'Chromium.app/Contents/MacOS/Chromium',
  'Microsoft Edge.app/Contents/MacOS/Microsoft Edge', 'Brave Browser.app/Contents/MacOS/Brave Browser',
  'Arc.app/Contents/MacOS/Arc', 'Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta',
  'Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
];
const LINUX = [
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/snap/bin/chromium', '/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable', '/usr/bin/brave-browser',
  '/usr/lib/chromium/chromium', '/usr/lib64/chromium-browser/chromium-browser', '/opt/google/chrome/chrome',
  '/var/lib/flatpak/exports/bin/org.chromium.Chromium', '/var/lib/flatpak/exports/bin/com.google.Chrome',
];
const WINDOWS = [
  'Google\\Chrome\\Application\\chrome.exe', 'Microsoft\\Edge\\Application\\msedge.exe',
  'BraveSoftware\\Brave-Browser\\Application\\brave.exe', 'Chromium\\Application\\chrome.exe',
];
// names looked up on PATH when none of the usual places has a browser
const PATH_NAMES = {
  win32: ['chrome.exe', 'msedge.exe', 'brave.exe', 'chromium.exe'],
  other: ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'brave-browser', 'chrome'],
};

function playwrightBrowsers(env, home) {
  const out = [];
  const roots = [env.PLAYWRIGHT_BROWSERS_PATH, '/opt/pw-browsers', join(home, '.cache', 'ms-playwright'),
    join(home, 'Library', 'Caches', 'ms-playwright'), env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'ms-playwright')].filter(Boolean);
  for (const root of roots) {
    let names = [];
    try { names = readdirSync(root).filter((n) => n.startsWith('chromium')).sort().reverse(); } catch { /* not there */ }
    for (const n of names) {
      out.push(join(root, n, 'chrome-linux', 'chrome'), join(root, n, 'chrome-linux64', 'chrome'),
        join(root, n, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
        join(root, n, 'chrome-mac-arm64', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
        join(root, n, 'chrome-win', 'chrome.exe'), join(root, n, 'chrome-win64', 'chrome.exe'));
    }
  }
  return out;
}

/** Every place a browser could be, most likely first. Pure: pass `env`, `os` and `home` to test other systems. */
export function chromeCandidates({ env = process.env, os = platform(), home = homedir() } = {}) {
  const list = [];
  if (os === 'darwin') for (const root of ['/Applications', join(home, 'Applications')]) for (const p of MAC) list.push(join(root, p));
  else if (os === 'win32') {
    const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA, 'C:\\Program Files', 'C:\\Program Files (x86)'].filter(Boolean);
    for (const root of [...new Set(roots)]) for (const p of WINDOWS) list.push(`${root.replace(/[\\/]+$/, '')}\\${p}`);
  } else list.push(...LINUX);
  list.push(...playwrightBrowsers(env, home));
  const sep = os === 'win32' ? ';' : ':';
  const glue = os === 'win32' ? '\\' : '/';
  for (const dir of String(env.PATH || env.Path || '').split(sep).filter(Boolean)) {
    for (const name of PATH_NAMES[os === 'win32' ? 'win32' : 'other']) list.push(`${dir.replace(/[\\/]+$/, '')}${glue}${name}`);
  }
  return [...new Set(list)];
}

const isFile = (p) => { try { return statSync(p).isFile(); } catch { return false; } };

/** Path of a Chromium-family browser, or null. `RASM_CHROME` (or `CHROME_PATH`) wins when it points at a file. */
export function findChrome({ env = process.env, os, home, exists = isFile } = {}) {
  const forced = env.RASM_CHROME || env.CHROME_PATH;
  if (forced) return exists(forced) ? forced : null;
  return chromeCandidates({ env, os, home }).find((p) => exists(p)) || null;
}

export class CdpError extends Error { constructor(message) { super(message); this.name = 'CdpError'; } }

function noBrowserMessage(env = process.env) {
  const forced = env.RASM_CHROME || env.CHROME_PATH;
  if (forced) {
    return `${env.RASM_CHROME ? 'RASM_CHROME' : 'CHROME_PATH'} is set to "${forced}", but there is no file there. `
      + 'Point it at the browser executable (not the .app folder), or unset it to let rasm look for a browser.';
  }
  return 'No Chrome, Chromium, Edge or Brave was found. Install one, or set RASM_CHROME to the full path of its executable. '
    + 'Run `rasm doctor` to see what is missing.';
}

// ---------------------------------------------------------------- every live browser, so none can be left behind

const live = new Set();            // { proc, profile }
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
let hooked = false;

function removeProfile(profile) {
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 }); } catch { /* best effort */ }
}
/** The same, with patience: helper processes of a killed browser can hold files in the profile for a moment longer. */
async function removeProfileSoon(profile) {
  for (let i = 0; i < 20; i++) {
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* still held */ }
    if (!existsSync(profile)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
}
/**
 * End a browser and every helper process it started. The browser is started as the leader of a process group of
 * its own (see launch), so one signal to the group reaches them all at the same instant: a helper that outlives the
 * browser by a moment can otherwise write into the profile folder while it is being removed.
 */
function killHard(proc) {
  try { if (platform() !== 'win32' && proc.pid) { process.kill(-proc.pid, 'SIGKILL'); return true; } } catch { /* the group is gone already, or was never made */ }
  try { return proc.kill('SIGKILL'); } catch { return false; }
}
/** Wait without the event loop: for the last moments of a process, when nothing asynchronous runs any more. */
function sleepSync(ms) { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* no shared memory here: go on without the pause */ } }
/** Remove a profile folder now, with patience: processes that were killed a moment ago can still be letting go of it. */
function removeProfileNow(profile) {
  for (let i = 0; i < 30; i++) {
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* still held */ }
    if (!existsSync(profile)) return;
    sleepSync(50);
  }
}
function reapAll() {
  for (const b of live) killHard(b.proc);
  for (const b of live) removeProfileNow(b.profile);
  live.clear();
}
function onExit() { reapAll(); }
function onSignal(signal) {
  // Kill the browsers, wait for them to be gone (so the profile folders can really be removed), then die of the
  // same signal so the caller sees the usual exit status.
  const waits = [...live].map((b) => new Promise((done) => {
    if (b.proc.exitCode !== null || b.proc.signalCode !== null) return done();
    b.proc.once('exit', done);
    if (!killHard(b.proc)) done();
  }));
  const finish = () => { reapAll(); unhook(); process.kill(process.pid, signal); };
  Promise.race([Promise.all(waits), new Promise((r) => setTimeout(r, 2000))]).then(finish, finish);
}
function hook() {
  if (hooked) return;
  hooked = true;
  process.on('exit', onExit);
  for (const s of SIGNALS) { try { process.on(s, onSignal); } catch { /* not on this platform */ } }
}
function unhook() {
  if (!hooked) return;
  hooked = false;
  process.off('exit', onExit);
  for (const s of SIGNALS) { try { process.off(s, onSignal); } catch { /* not on this platform */ } }
}

/** True for the name of a WebGL renderer that draws in software (no GPU: servers, containers, CI). Correct, but many times slower. */
export const isSoftwareRenderer = (name) => /swiftshader|llvmpipe|softpipe|software/i.test(String(name || ''));

/**
 * What this machine's browser draws WebGL with: { name, software }, or { name: null } when it has no WebGL2.
 * Starts a browser for a moment; tools that time things use it to know how patient to be.
 */
export async function renderer() {
  const b = await launch();
  try {
    const page = await b.newPage({ width: 64, height: 64 });
    const name = await page.webgl();
    return { name, software: isSoftwareRenderer(name) };
  } finally { await b.close(); }
}

/** Number of browsers this process still has open (0 after every session is closed). */
export const liveBrowsers = () => live.size;

// ---------------------------------------------------------------- launch

/**
 * Launch a headless browser. Returns { newPage, close, path, pid, profile, version }.
 * Every failure message says what to do next, because an agent reads it.
 * @param {{ headless?: boolean, args?: string[], timeout?: number, network?: boolean }} opts
 *   network: true lets the page reach other hosts (default false: only this machine answers)
 */
export async function launch(opts = {}) {
  // Once in a few hundred starts on a busy machine a browser sits silent and never opens its debugging port.
  // That says nothing about the figure, so such a start is thrown away and made once more before anyone hears of it.
  try { return await launchOnce(opts); }
  catch (e) { if (!e.silentStart) throw e; }
  return launchOnce(opts);
}

async function launchOnce({ headless = true, args = [], timeout = 20000, network = false } = {}) {
  if (typeof WebSocket === 'undefined') {
    throw new CdpError(`Node ${process.version} has no built-in WebSocket. Use Node 22 or newer.`);
  }
  const path = findChrome();
  if (!path) throw new CdpError(noBrowserMessage());
  const profile = mkdtempSync(join(tmpdir(), 'rasm-chrome-'));
  const os = platform();
  const flags = [
    headless ? '--headless=new' : '',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-breakpad',
    '--disable-component-update', '--disable-default-apps', '--disable-background-networking',
    '--disable-features=Translate,MediaRouter,OptimizationHints', '--disable-blink-features=AutomationControlled',
    '--hide-scrollbars', '--mute-audio', '--force-color-profile=srgb', '--force-device-scale-factor=1',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--ignore-gpu-blocklist', '--enable-webgl', '--enable-unsafe-swiftshader',
    '--password-store=basic', '--use-mock-keychain',
    // Only this machine answers: 127.0.0.1 and localhost bypass the proxy by default, everything else meets a closed port.
    network ? '' : '--proxy-server=http://127.0.0.1:1',
    // Containers and root shells cannot use the sandbox; a small /dev/shm crashes tabs.
    os === 'linux' || process.env.RASM_NO_SANDBOX ? '--no-sandbox' : '',
    os === 'linux' ? '--disable-dev-shm-usage' : '',
    // extra switches for unusual machines, e.g. RASM_CHROME_ARGS="--use-angle=swiftshader" to draw without a GPU
    ...(process.env.RASM_CHROME_ARGS || '').split(/\s+/),
    ...args, 'about:blank',
  ].filter(Boolean);

  // What the browser says goes to a file, never to a pipe (see the promises at the top of this file).
  const logFile = join(profile, 'rasm-browser.log');
  const said = () => { try { return readFileSync(logFile, 'utf8').slice(-8000); } catch { return ''; } };
  let proc, logFd = null;
  try {
    logFd = openSync(logFile, 'w');
    // detached: the browser leads a process group of its own, so that it and its helpers can be ended together
    proc = spawn(path, flags, { stdio: ['ignore', 'ignore', logFd], windowsHide: true, detached: platform() !== 'win32' });
  } catch (e) { removeProfile(profile); throw new CdpError(`Could not start ${path}: ${e.message}`); }
  finally { if (logFd !== null) { try { closeSync(logFd); } catch { /* the browser has its own copy */ } } }
  const entry = { proc, profile };
  live.add(entry);
  hook();

  let gone = null;                 // why the browser is no longer usable
  let ws = null;
  const pending = new Map();
  const sessions = new Map();
  const failAll = (why) => {
    if (!gone) gone = why;
    for (const { reject, timer } of pending.values()) { clearTimeout(timer); reject(new CdpError(why)); }
    pending.clear();
  };
  const forget = () => { live.delete(entry); if (!live.size) unhook(); };
  // End the browser process. `grace` ms are given first to a browser that was asked to close and is on its way out:
  // killing it in the middle of that can leave a helper process of its own behind.
  const kill = (grace = 0) => new Promise((done) => {
    if (proc.exitCode !== null || proc.signalCode !== null) return done();
    let wait = null;
    const t = setTimeout(done, grace + 3000);
    proc.once('exit', () => { clearTimeout(t); clearTimeout(wait); done(); });
    const hard = () => { if (!killHard(proc)) { clearTimeout(t); done(); } };
    if (grace > 0) wait = setTimeout(hard, grace); else hard();
  });
  const abort = async (message) => {
    failAll(message);
    try { ws?.close(); } catch { /* ignore */ }
    await kill();
    await removeProfileSoon(profile);
    forget();
    return new CdpError(message);
  };
  const hint = () => { const text = said().trim(); return text ? `\nThe browser said: ${text.split('\n').slice(-4).join(' | ').slice(-500)}` : ''; };

  let wsUrl;
  try {
    wsUrl = await new Promise((resolve, reject) => {
      let settled = false;
      const settle = (fn, value) => { if (settled) return; settled = true; clearTimeout(timer); clearInterval(poll); fn(value); };
      const timer = setTimeout(() => settle(reject, new Error(`${path} did not open its debugging port within ${timeout} ms.`)), timeout);
      // the browser announces its debugging address in its log within a few hundred milliseconds
      const poll = setInterval(() => { const m = /DevTools listening on (ws:\/\/\S+)/.exec(said()); if (m) settle(resolve, m[1]); }, 25);
      proc.once('exit', (code, signal) => settle(reject, new Error(`${path} exited at once (${signal || `code ${code}`}).`)));
      proc.once('error', (e) => settle(reject, new Error(`Could not start ${path}: ${e.message}`)));
    });
  } catch (e) {
    const failure = await abort(`${e.message}${hint()}\nRun \`rasm doctor\`, or set RASM_CHROME to another Chromium-family browser.`);
    failure.silentStart = /did not open its debugging port/.test(e.message);
    throw failure;
  }

  try {
    ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('Could not connect to the browser debugging port.')), { once: true });
    });
  } catch (e) {
    throw await abort(`${e.message}${hint()}\nRun \`rasm doctor\`, or set RASM_CHROME to another Chromium-family browser.`);
  }

  proc.once('exit', (code, signal) => failAll(`The browser closed unexpectedly (${signal || `code ${code}`}). Run the command again; if it keeps happening run \`rasm doctor\`.`));
  ws.addEventListener('close', () => failAll('The connection to the browser was lost. Run the command again.'));
  ws.addEventListener('message', (ev) => {
    let msg;
    try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString()); } catch { return; }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject, method, timer } = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(timer);
      if (msg.error) reject(new CdpError(`${method}: ${msg.error.message}`)); else resolve(msg.result);
    } else if (msg.method && msg.sessionId && sessions.has(msg.sessionId)) {
      sessions.get(msg.sessionId)(msg.method, msg.params);
    }
  });
  let nextId = 1;
  /** One protocol command. Rejects when the browser has gone or does not answer within `ms`. */
  const send = (method, params = {}, sessionId, ms = 30000) => new Promise((resolve, reject) => {
    if (gone) { reject(new CdpError(gone)); return; }
    const id = nextId++;
    const timer = setTimeout(() => {
      if (pending.delete(id)) reject(new CdpError(`The browser did not answer ${method} within ${ms} ms. The page is probably busy in a long or endless loop.`));
    }, ms);
    pending.set(id, { resolve, reject, method, timer });
    try { ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); }
    catch (e) { pending.delete(id); clearTimeout(timer); reject(new CdpError(`Could not talk to the browser: ${e.message}`)); }
  });

  let version = { product: '', userAgent: '' };
  try { version = await send('Browser.getVersion'); } catch { /* old browser: carry on without it */ }

  // Whether this browser draws WebGL in software (found out with the first page): then everything that touches a
  // picture is several times slower, and deadlines that nobody named allow for it. See page.patience.
  let software = null;
  let closing = null;
  /** Close the browser, kill it if it lingers and remove its profile. Safe to call twice. */
  function close() {
    if (closing) return closing;
    closing = (async () => {
      let asked = false;
      if (!gone) { try { await send('Browser.close', {}, undefined, 1500); asked = true; } catch { /* it is killed below */ } }
      failAll('The browser was closed.');
      try { ws.close(); } catch { /* ignore */ }
      await kill(asked ? 2000 : 0);
      await removeProfileSoon(profile);
      forget();
    })();
    return closing;
  }

  /** Open a tab. `width`/`height` are CSS pixels; `dpr` is the device pixel ratio. */
  async function newPage({ width = 1200, height = 900, dpr = 1, dark = false, reducedMotion = false } = {}) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const S = (method, params, ms) => send(method, params, sessionId, ms);
    const page = {
      console: [],      // { type, text }
      errors: [],       // uncaught exceptions and console.error lines
      failed: [],       // requests that failed or returned >= 400
      requests: [],     // every URL the page asked for
      size: { width, height, dpr },
      evalTimeout: 20000, // how long eval() waits for the page before calling it stuck
      patience: 1,        // 4 where the browser draws in software: multiply your own deadlines by it
    };
    const urls = new Map();
    const waiters = new Set();
    sessions.set(sessionId, (method, p) => {
      if (method === 'Runtime.consoleAPICalled') {
        const text = p.args.map((a) => (a.value !== undefined ? String(a.value) : a.description || a.type)).join(' ');
        page.console.push({ type: p.type, text });
        if (p.type === 'error' || p.type === 'assert') page.errors.push(text);
      } else if (method === 'Runtime.exceptionThrown') {
        const d = p.exceptionDetails;
        const where = d.url ? ` (${d.url.split('/').slice(-2).join('/')}:${d.lineNumber + 1})` : '';
        page.errors.push(`Uncaught ${d.exception?.description || d.text}${where}`);
      } else if (method === 'Log.entryAdded') {
        if (p.entry.level === 'error') page.errors.push(`${p.entry.text}${p.entry.url ? ' ' + p.entry.url : ''}`);
      } else if (method === 'Network.requestWillBeSent') {
        page.requests.push(p.request.url);
        urls.set(p.requestId, p.request.url);
      } else if (method === 'Network.responseReceived') {
        if (p.response.status >= 400) page.failed.push(`${p.response.status} ${p.response.url}`);
      } else if (method === 'Network.loadingFailed') {
        if (!p.canceled) page.failed.push(`${p.errorText} ${urls.get(p.requestId) || `(request ${p.requestId})`}`);
      }
      for (const w of waiters) if (w.method === method) { waiters.delete(w); clearTimeout(w.timer); w.resolve(p); }
    });
    const waitEvent = (method, ms = 15000) => new Promise((resolve, reject) => {
      const w = { method, resolve };
      w.timer = setTimeout(() => { if (waiters.delete(w)) reject(new CdpError(`Timed out after ${ms} ms waiting for ${method}.`)); }, ms);
      waiters.add(w);
    });

    await Promise.all([S('Page.enable'), S('Runtime.enable'), S('Log.enable'), S('Network.enable')]);
    await S('Network.setCacheDisabled', { cacheDisabled: true });
    // A page cannot tell this browser from an ordinary one by its name.
    if (/Headless/.test(version.userAgent || '')) {
      await S('Emulation.setUserAgentOverride', { userAgent: version.userAgent.replace(/Headless/g, '') }).catch(() => {});
    }

    page.send = S;
    page.setViewport = async (w, h, ratio = page.size.dpr) => {
      page.size = { width: w, height: h, dpr: ratio };
      await S('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: ratio, mobile: false });
    };
    page.setMedia = async ({ dark: d = false, reducedMotion: r = false } = {}) => {
      await S('Emulation.setEmulatedMedia', { features: [
        { name: 'prefers-color-scheme', value: d ? 'dark' : 'light' },
        { name: 'prefers-reduced-motion', value: r ? 'reduce' : 'no-preference' },
      ] });
    };
    page.goto = async (url, { timeout: ms = 20000 * page.patience } = {}) => {
      const loaded = waitEvent('Page.loadEventFired', ms);
      loaded.catch(() => {});
      const res = await S('Page.navigate', { url }, ms);
      if (res.errorText) throw new CdpError(`Could not open ${url}: ${res.errorText}`);
      await loaded;
    };
    /** Evaluate an expression in the page; promises are awaited; the value comes back as JSON. */
    page.eval = async (expression, { timeout: ms = page.evalTimeout } = {}) => {
      let res;
      try { res = await S('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, ms); }
      catch (e) {
        if (/did not answer/.test(e.message)) throw new CdpError(`The page did not answer within ${ms} ms (it is probably stuck in a long or endless loop) while evaluating: ${expression.slice(0, 100)}`);
        throw e;
      }
      if (res.exceptionDetails) {
        throw new CdpError(`Page threw: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
      }
      return res.result.value;
    };
    /** Poll a predicate expression until it is truthy. The deadline covers the evaluations too. */
    page.waitFor = async (expression, { timeout: ms = 15000 * page.patience, interval = 40, what = expression } = {}) => {
      const end = Date.now() + ms;
      for (;;) {
        const left = end - Date.now();
        const v = left > 0 ? await page.eval(expression, { timeout: Math.max(250, left) }).catch((e) => { if (gone) throw e; return false; }) : false;
        if (v) return v;
        if (Date.now() >= end) throw new CdpError(`Timed out after ${ms} ms waiting for: ${what}`);
        await new Promise((r) => setTimeout(r, interval));
      }
    };
    /** Name of the WebGL2 renderer, or null when the browser cannot make a WebGL2 context. */
    page.webgl = () => page.eval(`(() => { try { const gl = document.createElement('canvas').getContext('webgl2'); if (!gl) return null;
      const e = gl.getExtension('WEBGL_debug_renderer_info'); return String(e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'WebGL2'); } catch { return null; } })()`);
    /** PNG bytes of the viewport (or of `clip`, in CSS pixels). */
    page.screenshot = async ({ clip, transparent = false } = {}) => {
      if (transparent) await S('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
      const res = await S('Page.captureScreenshot', {
        format: 'png', captureBeyondViewport: false, optimizeForSpeed: false,
        ...(clip ? { clip: { ...clip, scale: 1 } } : {}),
      });
      if (transparent) await S('Emulation.setDefaultBackgroundColorOverride', {});
      return Buffer.from(res.data, 'base64');
    };
    page.mouse = {
      x: 0, y: 0, down: false,
      async move(x, y, { steps = 1 } = {}) {
        const x0 = this.x, y0 = this.y;
        for (let i = 1; i <= steps; i++) {
          const px = x0 + ((x - x0) * i) / steps, py = y0 + ((y - y0) * i) / steps;
          await S('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py, buttons: this.down ? 1 : 0, button: this.down ? 'left' : 'none' });
        }
        this.x = x; this.y = y;
      },
      async press() { this.down = true; await S('Input.dispatchMouseEvent', { type: 'mousePressed', x: this.x, y: this.y, button: 'left', buttons: 1, clickCount: 1 }); },
      async release() { this.down = false; await S('Input.dispatchMouseEvent', { type: 'mouseReleased', x: this.x, y: this.y, button: 'left', buttons: 0, clickCount: 1 }); },
      async click(x, y) { await this.move(x, y); await this.press(); await this.release(); },
      async wheel(x, y, deltaY, { ctrl = false } = {}) {
        await S('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY, modifiers: ctrl ? 2 : 0 });
      },
    };
    page.close = async () => { sessions.delete(sessionId); await send('Target.closeTarget', { targetId }).catch(() => {}); };

    await page.setViewport(width, height, dpr);
    await page.setMedia({ dark, reducedMotion });
    if (software === null) software = isSoftwareRenderer(await page.webgl().catch(() => null));
    if (software) { page.patience = 4; page.evalTimeout *= 4; }
    return page;
  }

  return { newPage, close, path, pid: proc.pid, profile, version: version.product || '' };
}
