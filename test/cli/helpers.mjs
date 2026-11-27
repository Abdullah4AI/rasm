// Shared by the CLI tests: run the real command line as a child process, in a throw-away folder.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome } from '../../skills/rasm/scripts/lib/cdp.mjs';
import { decodePng } from '../../skills/rasm/scripts/lib/png.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SKILL = join(ROOT, 'skills', 'rasm');
export const CLI = join(SKILL, 'scripts', 'rasm.mjs');

/** Run `rasm <args>`. Returns { code, out, err }. */
export function rasm(args, { cwd = ROOT, env = {} } = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...env }, timeout: 180000 });
  if (r.error) throw r.error;
  return { code: r.status, out: r.stdout, err: r.stderr };
}

/** A temporary folder, removed when the test `t` ends. Without `t`, remove it yourself with drop(dir). */
export function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'rasm-test-'));
  if (t) t.after(() => drop(dir));
  return dir;
}
export const drop = (dir) => rmSync(dir, { recursive: true, force: true });

export const png = (file) => decodePng(readFileSync(file));
export const pixel = (img, x, y) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];

/** Why browser tests must be skipped, or false when a browser is there. */
export const noBrowser = findChrome() ? false : 'no Chromium-family browser found (set RASM_CHROME to run these tests)';
const ff = spawnSync(process.env.RASM_FFMPEG || 'ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' });
export const noFfmpeg = !ff.error && ff.status === 0 && /\blibx264\b/.test(ff.stdout) ? false : 'no ffmpeg with libx264 found';
