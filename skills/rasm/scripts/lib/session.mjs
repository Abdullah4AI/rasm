// One browser tab with one figure in it, loaded through the harness page with the skill's own engine.

import { existsSync, statSync } from 'node:fs';
import { dirname, resolve, basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './cdp.mjs';
import { serve } from './serve.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SKILL_DIR = resolve(HERE, '..', '..');
export const ENGINE_DIR = join(SKILL_DIR, 'engine');
export const HARNESS_DIR = join(SKILL_DIR, 'scripts', 'harness');

export class ToolError extends Error { constructor(message) { super(message); this.name = 'ToolError'; } }

/** Accepts a folder that holds figure.js, or the path of a figure module. */
export function resolveFigure(target) {
  const abs = resolve(target || '.');
  if (!existsSync(abs)) throw new ToolError(`There is nothing at ${abs}. Pass the folder that holds figure.js (or the file itself).`);
  if (statSync(abs).isDirectory()) {
    const file = join(abs, 'figure.js');
    if (!existsSync(file)) throw new ToolError(`${abs} has no figure.js. Create one with: rasm new ${target}`);
    return { dir: abs, file, name: 'figure.js' };
  }
  return { dir: dirname(abs), file: abs, name: basename(abs) };
}

const NO_WEBGL = 'This browser cannot create a WebGL2 context in headless mode, so no figure can be drawn. '
  + 'Run `rasm doctor` to confirm. Then either set RASM_CHROME to a different Chromium-family browser, update the one you have, '
  + 'or on a machine without a GPU make sure software rendering is allowed (do not pass --disable-gpu or --disable-3d-apis).';

/**
 * @param {string} target  figure folder or file
 * @param {{ width?: number, height?: number, dpr?: number, dark?: boolean, reducedMotion?: boolean, args?: string[], loadTimeout?: number }} opts
 * @returns a session: { page, load(params), fig(expr), seek(t), set(opts), inspect(), shot(), close(), webgl }
 */
export async function openSession(target, { width = 900, height = 675, dpr = 1, dark = false, reducedMotion = false, args = [], loadTimeout = 12000 } = {}) {
  const fig = resolveFigure(target);
  const server = await serve({ '/': fig.dir, '/__rasm/': ENGINE_DIR, '/__harness/': HARNESS_DIR });
  let browser = null;
  const shut = async () => {
    try { await browser?.close(); } finally { await server.close(); }
  };
  let page, webgl;
  try {
    browser = await launch({ args });
    page = await browser.newPage({ width, height, dpr, dark, reducedMotion });
    webgl = await page.webgl();
  } catch (e) {
    await shut().catch(() => {});
    throw new ToolError(e.message);
  }
  if (!webgl) { await shut().catch(() => {}); throw new ToolError(NO_WEBGL); }

  const session = {
    figure: fig, page, server, browser, webgl,
    /**
     * Load (or reload) the figure. params: { style, theme, accent, t, demo, stage, reduced, transparent, orbit }
     * Never throws for something the figure did: a figure that fails or hangs comes back as { ok: false, error, hung }.
     */
    async load(params = {}) {
      page.errors.length = 0; page.console.length = 0; page.failed.length = 0; page.requests.length = 0;
      const q = new URLSearchParams({ figure: '/' + fig.name });
      for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== false) q.set(k, v === true ? '1' : String(v));
      const result = (h, extra = {}) => ({
        ok: h.state === 'ready', error: h.error || null, hung: false, tampered: h.tampered || [],
        errors: [...page.errors], failed: [...page.failed], requests: [...page.requests], ...extra,
      });
      try {
        // (a browser that draws in software gets four times as long: page.patience)
        await page.goto(`${server.url}/__harness/index.html?${q}`, { timeout: loadTimeout * page.patience });
        await page.waitFor('window.__harness && window.__harness.state !== "loading"', { timeout: loadTimeout * page.patience, what: 'the figure to load' });
      } catch (e) {
        if (!/Timed out|did not answer/.test(e.message)) throw e;
        return result({ state: 'error', error: `The figure did not finish loading within ${(loadTimeout * page.patience) / 1000} s.` }, { hung: true });
      }
      return result(await page.eval('window.__harness'));
    },
    fig: (expr) => page.eval(`(() => { const f = window.__figure; return ${expr}; })()`),
    seek: (t) => page.eval(`window.__figure.seek(${Number(t)})`),
    set: (opts) => page.eval(`(window.__figure.set(${JSON.stringify(opts)}), true)`),
    inspect: () => page.eval('window.__figure.inspect()'),
    /** Names of engine methods the figure replaced (see the harness). Empty when nothing was touched. */
    tampered: () => page.eval('window.__harness.tampered'),
    shot: (opts) => page.screenshot(opts),
    close: shut,
  };
  return session;
}
