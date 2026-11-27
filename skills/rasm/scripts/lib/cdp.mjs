// Zero-dependency Chrome DevTools Protocol driver.
// Needs Node 22+ (global WebSocket) and any Chromium-family browser already installed.
// It is the skill's "eyes and hands": load a page, read its console, take screenshots, move a real mouse.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir, platform, homedir } from 'node:os';
import { join } from 'node:path';

const CANDIDATES = {
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Arc.app/Contents/MacOS/Arc',
    '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
  ],
  linux: [
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/snap/bin/chromium', '/usr/bin/microsoft-edge', '/usr/bin/brave-browser', '/opt/pw-browsers/chromium',
  ],
  win32: [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ],
};

function playwrightBrowsers() {
  const out = [];
  const roots = [process.env.PLAYWRIGHT_BROWSERS_PATH, '/opt/pw-browsers',
    join(homedir(), '.cache', 'ms-playwright'), join(homedir(), 'Library', 'Caches', 'ms-playwright')].filter(Boolean);
  for (const root of roots) {
    if (!existsSync(root)) continue;
    let names = [];
    try { names = readdirSync(root).filter((n) => n.startsWith('chromium')).sort().reverse(); } catch { /* unreadable */ }
    for (const n of names) {
      out.push(join(root, n, 'chrome-linux', 'chrome'), join(root, n, 'chrome-linux64', 'chrome'),
        join(root, n, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
        join(root, n, 'chrome-mac-arm64', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
        join(root, n, 'chrome-win', 'chrome.exe'));
    }
  }
  return out;
}

/** Path of a Chromium-family browser, or null. `RASM_CHROME` (or `CHROME_PATH`) wins when set. */
export function findChrome() {
  const env = process.env.RASM_CHROME || process.env.CHROME_PATH;
  if (env) return existsSync(env) ? env : null;
  const list = [...(CANDIDATES[platform()] || []), ...playwrightBrowsers()];
  return list.find((p) => existsSync(p)) || null;
}

export class CdpError extends Error {}

/**
 * Launch a headless browser. Returns { newPage, close, path }.
 * Every failure message says what to do next, because an agent reads it.
 */
export async function launch({ headless = true, args = [], timeout = 20000 } = {}) {
  if (typeof WebSocket === 'undefined') {
    throw new CdpError(`Node ${process.version} has no global WebSocket. Use Node 22 or newer.`);
  }
  const path = findChrome();
  if (!path) {
    throw new CdpError('No Chrome, Chromium, Edge or Brave found. Install one, or set RASM_CHROME to its executable path.');
  }
  const profile = mkdtempSync(join(tmpdir(), 'rasm-chrome-'));
  const flags = [
    headless ? '--headless=new' : '',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
    '--disable-component-update', '--disable-default-apps', '--disable-features=Translate,MediaRouter,OptimizationHints',
    '--hide-scrollbars', '--mute-audio', '--force-color-profile=srgb', '--force-device-scale-factor=1',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--ignore-gpu-blocklist', '--enable-webgl', '--enable-unsafe-swiftshader',
    '--password-store=basic', '--use-mock-keychain',
    platform() === 'linux' || process.env.RASM_NO_SANDBOX ? '--no-sandbox' : '',
    ...args, 'about:blank',
  ].filter(Boolean);
  const proc = spawn(path, flags, { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new CdpError(`The browser did not start within ${timeout} ms.\n${stderr.slice(-600)}`)), timeout);
    proc.stderr.on('data', (d) => {
      stderr += d;
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(stderr);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    proc.on('exit', (code) => { clearTimeout(timer); reject(new CdpError(`The browser exited at once (code ${code}).\n${stderr.slice(-600)}`)); });
    proc.on('error', (e) => { clearTimeout(timer); reject(new CdpError(`Could not start ${path}: ${e.message}`)); });
  });

  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new CdpError('Could not connect to the browser debugging port.')), { once: true });
  });
  let nextId = 1;
  const pending = new Map();
  const sessions = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString());
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject, method } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new CdpError(`${method}: ${msg.error.message}`)); else resolve(msg.result);
    } else if (msg.method && msg.sessionId && sessions.has(msg.sessionId)) {
      sessions.get(msg.sessionId)(msg.method, msg.params);
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, method });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    try { await Promise.race([send('Browser.close'), new Promise((r) => setTimeout(r, 1500))]); } catch { /* already gone */ }
    try { ws.close(); } catch { /* ignore */ }
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
    for (let i = 0; i < 5; i++) {
      try { rmSync(profile, { recursive: true, force: true }); break; } catch { await new Promise((r) => setTimeout(r, 120)); }
    }
  }
  process.once('exit', () => { try { proc.kill('SIGKILL'); } catch { /* ignore */ } });

  /** Open a tab. `width`/`height` are CSS pixels; `dpr` is the device pixel ratio. */
  async function newPage({ width = 1200, height = 900, dpr = 1, dark = false, reducedMotion = false } = {}) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const S = (method, params) => send(method, params, sessionId);
    const page = {
      console: [],      // { type, text }
      errors: [],       // uncaught exceptions and console.error lines
      failed: [],       // requests that failed or returned >= 400
      requests: [],     // every URL the page asked for
      size: { width, height, dpr },
    };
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
      } else if (method === 'Network.responseReceived') {
        if (p.response.status >= 400) page.failed.push(`${p.response.status} ${p.response.url}`);
      } else if (method === 'Network.loadingFailed') {
        if (!p.canceled) page.failed.push(`${p.errorText} (request ${p.requestId})`);
      }
      for (const w of waiters) if (w.method === method) { waiters.delete(w); w.resolve(p); }
    });
    const waitEvent = (method, ms = 15000) => new Promise((resolve, reject) => {
      const w = { method, resolve };
      waiters.add(w);
      setTimeout(() => { if (waiters.delete(w)) reject(new CdpError(`Timed out after ${ms} ms waiting for ${method}.`)); }, ms);
    });

    await Promise.all([S('Page.enable'), S('Runtime.enable'), S('Log.enable'), S('Network.enable')]);
    await S('Network.setCacheDisabled', { cacheDisabled: true });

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
    page.goto = async (url, { timeout: ms = 20000 } = {}) => {
      const loaded = waitEvent('Page.loadEventFired', ms);
      const res = await S('Page.navigate', { url });
      if (res.errorText) { loaded.catch(() => {}); throw new CdpError(`Could not open ${url}: ${res.errorText}`); }
      await loaded;
    };
    /** Evaluate an expression in the page; promises are awaited; the value comes back as JSON. */
    page.eval = async (expression, { timeout: ms = 20000 } = {}) => {
      const res = await Promise.race([
        S('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }),
        new Promise((_, reject) => setTimeout(() => reject(new CdpError(`Timed out after ${ms} ms evaluating: ${expression.slice(0, 120)}`)), ms)),
      ]);
      if (res.exceptionDetails) {
        throw new CdpError(`Page threw: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
      }
      return res.result.value;
    };
    /** Poll a predicate expression until it is truthy. */
    page.waitFor = async (expression, { timeout: ms = 15000, interval = 50, what = expression } = {}) => {
      const t0 = Date.now();
      for (;;) {
        const v = await page.eval(expression).catch(() => false);
        if (v) return v;
        if (Date.now() - t0 > ms) throw new CdpError(`Timed out after ${ms} ms waiting for: ${what}`);
        await new Promise((r) => setTimeout(r, interval));
      }
    };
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
      x: 0, y: 0,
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
    return page;
  }

  return { newPage, close, path };
}
