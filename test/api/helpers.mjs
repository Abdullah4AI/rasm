// Shared by the API tests (the traps an author meets when following the documents literally).
//
//   nodeKit()            the same createKit() a figure gets, on a stand-in figure with no canvas. Parts build their real
//                        geometry and bounds in Node; nothing is drawn. For placing, the tree and argument checks.
//   withFigure(src, fn)  a real browser tab with one figure in it, for what only a frame can show (alpha, draw, hero).
//   skip                 why the browser tests must be skipped, or false when a browser is there.

import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Part, createKit } from '../../skills/rasm/engine/src/kit.js';
import { sharedLineUniforms } from '../../skills/rasm/engine/src/lines.js';
import { sharedFillUniforms } from '../../skills/rasm/engine/src/fills.js';
import { openSession } from '../../skills/rasm/scripts/lib/session.mjs';
import { findChrome } from '../../skills/rasm/scripts/lib/cdp.mjs';

export const skip = findChrome() ? false : 'no Chromium-family browser found (set RASM_CHROME to run these tests)';

export function nodeKit() {
  const fig = { allParts: [], named: new Map(), heroes: new Map(), root: null, lineUniforms: sharedLineUniforms(), fillUniforms: sharedFillUniforms() };
  fig.root = new Part(fig, null);
  return { k: createKit(fig), fig };
}

/** World box of a part as [x0, y0, z0, x1, y1, z1], rounded to 4 places. */
export const box = (part) => { const b = part.bounds(); return [...b.min, ...b.max].map((v) => Math.round(v * 1e4) / 1e4 + 0); };

/** The message of the error fn() throws, or null when it does not throw. */
export function thrown(fn) {
  try { fn(); } catch (e) { return String(e.message); }
  return null;
}

/**
 * Write `source` as figure.js in a throw-away folder, open it in a browser and call fn(session, loadResult).
 * The session is the one scripts/lib/session.mjs gives the verifier: load(params), seek(t), inspect(), fig(expr), page.
 */
export async function withFigure(source, fn, { params = { t: 0 }, width = 600, height = 450 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'rasm-api-'));
  writeFileSync(join(dir, 'figure.js'), source);
  const s = await openSession(dir, { width, height });
  try { return await fn(s, await s.load(params), dir); } finally { await s.close(); rmSync(dir, { recursive: true, force: true }); }
}
