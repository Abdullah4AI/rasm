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

export class ToolError extends Error {}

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

/**
 * @returns a session: { page, load(params), fig(expr), seek(t), set(opts), inspect(), shot(), close() }
 */
export async function openSession(target, { width = 900, height = 675, dpr = 1, dark = false, reducedMotion = false } = {}) {
  const fig = resolveFigure(target);
  const server = await serve({ '/': fig.dir, '/__rasm/': ENGINE_DIR, '/__harness/': HARNESS_DIR });
  let browser;
  try { browser = await launch(); } catch (e) { await server.close(); throw new ToolError(e.message); }
  const page = await browser.newPage({ width, height, dpr, dark, reducedMotion });
  const session = {
    figure: fig, page, server, browser,
    /** Load (or reload) the figure. params: { style, theme, accent, t, demo, stage, reduced, transparent, orbit } */
    async load(params = {}) {
      page.errors.length = 0; page.console.length = 0; page.failed.length = 0; page.requests.length = 0;
      const q = new URLSearchParams({ figure: '/' + fig.name });
      for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== false) q.set(k, v === true ? '1' : String(v));
      await page.goto(`${server.url}/__harness/index.html?${q}`);
      await page.waitFor('window.__harness && window.__harness.state !== "loading"', { timeout: 15000, what: 'the figure to load' });
      const h = await page.eval('window.__harness');
      return { ok: h.state === 'ready', error: h.error, errors: [...page.errors], failed: [...page.failed], requests: [...page.requests] };
    },
    fig: (expr) => page.eval(`(() => { const f = window.__figure; return ${expr}; })()`),
    seek: (t) => page.eval(`window.__figure.seek(${Number(t)})`),
    set: (opts) => page.eval(`(window.__figure.set(${JSON.stringify(opts)}), true)`),
    inspect: () => page.eval('window.__figure.inspect()'),
    shot: (opts) => page.screenshot(opts),
    async close() { await browser.close(); await server.close(); },
  };
  return session;
}
