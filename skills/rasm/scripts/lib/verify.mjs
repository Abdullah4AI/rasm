// The verifier. It runs the real figure in a real browser, the way a visitor would meet it, and reports what it saw.
//
// Order: cheap checks first, so a broken file fails in milliseconds.
//   1 lint         read the source                      (no browser; a failure here stops the run)
//   2 load         open it; console, network, was the engine left alone
//   3 structure    parts, hero, geometry health, cost
//   4 frames       freeze the clock at chosen times; measure pixels; is every part inside the frame, now and after ten minutes?
//   5 demo         the scripted pointer: does it fit the loop, stay in frame, change anything
//   6 audit        pull the camera back and look: is anything drawn outside the frame that no part admits to?
//   7 looks        every style in light and dark
//   8 interaction  a real mouse: hover, leave, click, drag; keyboard; reduced motion; a phone-sized viewport
//
// Every finding carries: what was expected, what was measured, where (time, part), and how to fix it.
// One defect should give one failure: when a check fails, the checks that could only repeat it are skipped and say so.
//
// The verifier never edits the figure, and the figure cannot change the verifier: the page is loaded with the
// skill's own engine, the names the verifier reads are locked by the harness, engine methods a figure replaces are
// reported, the browser has no network, and all pixel maths happens here, in Node.
// test/verifier/ holds the answer key this file is graded by; test/verifier/README.md lists what it cannot catch.

import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { openSession, resolveFigure, ToolError } from './session.mjs';
import { decodePng, encodePng, blank, blit, shrink, label } from './png.mjs';
import { measure, diffCount, colourDistance, inkOutside, PIXEL } from './pixels.mjs';
import { lint, LINT_LIMITS } from './lint.mjs';

export { lint };
export const VERIFIER_VERSION = '0.2.0';
export const ALL_STYLES = ['ink', 'spot', 'bits', 'duo', 'tint', 'block', 'xray', 'dots', 'sketch'];
// styles that fill the hero with the accent colour ...
const ACCENT_FILL_STYLES = ['spot', 'bits', 'duo', 'tint', 'block', 'xray', 'dots', 'sketch'];   // every style but ink shows the hero in the accent hue
// ... and, of those, the ones that keep every other line a neutral grey (so "line contrast" can leave the accent out)
const NEUTRAL_LINE_STYLES = ['spot', 'bits', 'duo', 'block'];
// styles whose faces take the background colour on both themes, so light and dark draw the same amount of line
const SAME_INK_STYLES = ['ink', 'spot', 'bits', 'xray', 'dots', 'sketch'];

// Limits. Kept in one place so they can be reviewed, and so a report can quote them.
export const LIMITS = {
  // structure
  minParts: 3,                // fewer reads as a placeholder
  warnParts: 5,
  maxParts: 600,
  maxTriangles: 400000,
  maxSegments: 300000,
  frameMsWarn: 20,            // one frame at 900 x 675, device pixel ratio 1
  frameMsFail: 60,
  heroMinPx: 8,               // a hero whose larger side is under this cannot be hit
  heroWarnPx: 24,             // ... and under this it is a hard target (WCAG 2.5.8)
  // frames
  marginShare: 0.02,          // every part stays this far inside the frame (share of the shorter side)
  fillMin: 0.42, fillMax: 0.9, // how much of the frame the figure spans at rest
  inkMin: 0.002, inkMax: 0.7,  // share of pixels that differ from the plate at rest, with the stage (grid, footprint) off
  contrastMin: 0.2,           // strongest line tone against the plate
  accentMinPx: 30,            // pixels in the accent hue when the style fills the hero
  auditZoom: 0.8,             // the pixel audit of "inside the frame" zooms out to this ...
  auditMaxPx: 12,             // ... and allows this many strongly drawn pixels outside the area of the normal frame
  introMinPx: 40,             // pixels that must differ half-way through the intro
  sampleStep: 0.2,            // seconds between the in-frame samples of the timeline
  sampleSeconds: 12,          // at most this much of the timeline is sampled closely ...
  lateTimes: [61.7, 601.3],   // ... plus these moments, because a live figure's clock never stops
  // demo and interaction
  demoMinPx: 60,              // pixels the scripted demo must change (against the same moment without it)
  responseMinPx: 40,          // pixels a real hover or click must change
  stuckMaxPx: 40,             // pixels that may still differ `settleSeconds` after the pointer left
  settleSeconds: 8,           // how long after the pointer left the figure must be back at rest (looked up by seeking, not by waiting)
  fixedFillNear: PIXEL.ink,   // a fixed fill colour this close to the background cannot be told from it
  themeRatio: 4,              // one theme may not show less than 1/themeRatio of the readable pixels the other theme shows
  hoverMs: 2500, restoreMs: 6500,
  loadMs: 12000,              // a figure that has not loaded by then is stuck
  hangMs: 8000,               // ... and so is one that does not answer a question about a frame by then
  maxSourceBytes: LINT_LIMITS.maxSourceBytes,
  pixel: PIXEL,
};

const px = (v) => `${Math.round(v)} px`;
const sec = (t) => `t=${(+t).toFixed(2)}s`;
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const quote = (names, max = 4) => names.slice(0, max).map((n) => `"${n}"`).join(', ') + (names.length > max ? ` and ${names.length - max} more` : '');

// ---------------------------------------------------------------- expressions evaluated in the page

/**
 * Pose the figure at each time and return what the in-frame test needs. One round trip for the whole timeline.
 * The moments are posed, not drawn: positions are all that is read, and a browser that draws in software (a
 * server, a container) would otherwise spend seconds on pictures nobody looks at and fall behind.
 */
const SAMPLE = (times) => `(() => { const f = window.__figure; const out = [];
  for (const t of ${JSON.stringify(times)}) { f.pose(t); const i = f.inspect();
    out.push({ t: i.t, error: i.error, size: i.size, parts: i.parts.map((p) => ({ name: p.name, visible: p.visible, alpha: p.alpha, box: p.box })) }); }
  return out; })()`;

/** Extra facts for messages (fill, forced tone). Reads engine fields, so it answers null if the engine changes shape. */
const DETAILS = `(() => { try { const f = window.__figure;
  return f.userParts.filter((p) => !p.isGuide && p.kind !== 'group').map((p, i) => ({ name: p.id || '#' + i,
    fill: typeof p.fillMode === 'string' ? p.fillMode : null, tone: p.toneForce || null, hidden: !!p.hidden, hero: !!p.heroId }));
  } catch { return null; } })()`;

/**
 * Where a pointer can really reach the hero: pick() on a grid over its screen box, then the hit that is deepest
 * inside the reachable area. Also what covers the hero at the middle of its box, for the message.
 */
const PROBE_HERO = (id, W, H, n = 17) => `(() => { const f = window.__figure; const id = ${JSON.stringify(id)}; const n = ${n};
  let b = null;
  try { for (const p of f.heroes.get(id) || []) { const s = f.screenBox(p); if (!s || !s.every(Number.isFinite)) continue;
    b = b ? [Math.min(b[0], s[0]), Math.min(b[1], s[1]), Math.max(b[2], s[2]), Math.max(b[3], s[3])] : s.slice(); } } catch { b = null; }
  if (!b) return { box: null };
  const c = [Math.max(0, b[0]), Math.max(0, b[1]), Math.min(${W}, b[2]), Math.min(${H}, b[3])];
  if (c[2] <= c[0] || c[3] <= c[1]) return { box: b, outside: true, hits: 0, cells: n * n, point: null };
  const sx = (c[2] - c[0]) / n, sy = (c[3] - c[1]) / n; const hit = []; let hits = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const h = f.pick(c[0] + (i + 0.5) * sx, c[1] + (j + 0.5) * sy) === id; hit.push(h); if (h) hits++; }
  let cover = null;
  try { const x = (c[0] + c[2]) / 2, y = (c[1] + c[3]) / 2;
    if (f.pick(x, y) !== id) { const meshes = f.allParts.filter((p) => p.fill && p.fill.visible && p.effAlpha > 0.5 && p.node.visible).map((p) => p.fill);
      const top = f.raycaster.intersectObjects(meshes, false)[0]; let p = top ? top.object.userData.part : null;
      while (p && !p.id && p.parent) p = p.parent; cover = p ? (p.id || 'an unnamed part') : null; }
  } catch { cover = null; }
  let hidden = null;
  try { hidden = (f.heroes.get(id) || []).every((p) => !(p.effAlpha > 0.5)); } catch { hidden = null; }
  let faces = null;   // does any part of the hero have faces? (the pointer hits faces: a stroke or a ghost has none)
  try { const has = (p) => (!!p.fill && p.fillMode !== 'none') || (p.children || []).some(has); faces = (f.heroes.get(id) || []).some(has); } catch { faces = null; }
  if (!hits) return { box: b, hits, cells: n * n, point: null, cover, hidden, faces };
  let best = -1, at = 0, far = Infinity;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { if (!hit[j * n + i]) continue;
    let d = 1; grow: for (; d <= n; d++) for (let v = -d; v <= d; v++) for (let u = -d; u <= d; u++) {
      if (Math.max(Math.abs(u), Math.abs(v)) !== d) continue; const x = i + u, y = j + v;
      if (x < 0 || y < 0 || x >= n || y >= n || !hit[y * n + x]) break grow; }
    const mid = Math.hypot(i - (n - 1) / 2, j - (n - 1) / 2);
    if (d > best || (d === best && mid < far)) { best = d; at = j * n + i; far = mid; } }
  const i = at % n, j = (at / n) | 0;
  return { box: b, hits, cells: n * n, point: [c[0] + (i + 0.5) * sx, c[1] + (j + 0.5) * sy], clear: (best - 0.5) * Math.min(sx, sy), cover, hidden };
})()`;

/** Forget every hover and click so far (the public way: switching the demo off clears the event lists). */
const RESET = '(window.__figure.set({ demo: false }), true)';
const HIDE_CURSOR = `(() => { let s = document.getElementById('rasm-verify-style'); if (!s) { s = document.createElement('style'); s.id = 'rasm-verify-style'; document.head.appendChild(s); } s.textContent = '.rasm-cursor { visibility: hidden !important; }'; return true; })()`;
const SHOW_CURSOR = `(() => { const s = document.getElementById('rasm-verify-style'); if (s) s.textContent = ''; return true; })()`;

// ---------------------------------------------------------------- in-frame maths

/** Parts of one sample that pass the safe margin, and parts whose position is not a number. */
function frameFaults(sample, margin) {
  const out = [], broken = [];
  for (const p of sample.parts) {
    if (!p.visible || p.alpha < 0.05) continue;
    if (p.box.length !== 4 || !p.box.every(finite)) { broken.push(p.name); continue; }   // NaN leaves the engine with no box at all
    const worst = [['left', -p.box[0]], ['top', -p.box[1]], ['right', p.box[2] - sample.size.width], ['bottom', p.box[3] - sample.size.height]].sort((a, b) => b[1] - a[1])[0];
    if (worst[1] > -margin) out.push({ name: p.name, edge: worst[0], by: worst[1] + margin });
  }
  return { out, broken };
}

/** Fold the samples of a timeline into one finding: the worst offender, when it starts and ends, who else. */
function foldFaults(samples, margin) {
  let worst = null, first = null, last = null;
  const names = new Map(), broken = new Map();
  for (const s of samples) {
    const { out, broken: nan } = frameFaults(s, margin);
    for (const name of nan) if (!broken.has(name)) broken.set(name, s.t);
    if (!out.length) continue;
    if (first === null) first = s.t;
    last = s.t;
    for (const o of out) {
      names.set(o.name, Math.max(names.get(o.name) || 0, o.by));
      if (!worst || o.by > worst.by) worst = { ...o, t: s.t };
    }
  }
  return { worst, first, last, names: [...names].sort((a, b) => b[1] - a[1]).map((e) => e[0]), broken: [...broken] };
}

function describeFault(f, margin, pad) {
  const o = f.worst;
  const beyond = o.by - margin;
  const reach = beyond > 0 ? `reaches ${px(beyond)} beyond the ${o.edge} edge of the frame` : `comes within ${px(margin - o.by)} of the ${o.edge} edge (the frame keeps a ${px(margin)} margin)`;
  const span = f.first === f.last ? `At ${sec(o.t)}` : `From ${sec(f.first)} to ${sec(f.last)}, worst at ${sec(o.t)}:`;
  const others = f.names.length > 1 ? ` ${f.names.length} parts in all: ${quote(f.names)}.` : '';
  return {
    cut: beyond > 0,
    detail: `${span} "${o.name}" ${reach}.${others} The camera is fitted to the rest pose, so a part that travels or sits beyond it is cut off.`,
    fix: `Tell the frame about the farthest point the part reaches: \`fit: { include: [[x, y, z]] }\`. Or raise \`fit.pad\` (now ${pad}), make the move shorter, or lower \`camera.zoom\`.`,
    extra: { t: o.t, part: o.name, measured: `${px(o.by - margin)} past the ${o.edge} edge`, expected: `inside the frame with a ${px(margin)} margin` },
  };
}

/**
 * The line of the author's file that an error passed through, or null when its stack does not touch that file.
 * `origin` is the address the figure was served from (http://127.0.0.1:port): the figure is the file at its root.
 * The engine has a figure.js of its own (served under /__rasm/src/), and an error it throws while checking the
 * definition has only engine lines in its stack: those are never reported as a place in the author's file.
 */
export const lineIn = (errors, file, origin) => {
  const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const host = origin ? esc(origin.replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, '')) : '(?:localhost|\\d+\\.\\d+\\.\\d+\\.\\d+)(?::\\d+)?';
  // "http://host:port/figure.js:12:5" in a stack, or "(host:port/figure.js:12)" as the browser driver writes an uncaught error
  const re = new RegExp(`(?:^|[\\s(/])${host}/${esc(file)}:(\\d+)(?::\\d+)?`, 'm');
  for (const e of errors) { const m = re.exec(e); if (m) return +m[1]; }
  return null;
};

// ---------------------------------------------------------------- verify

/**
 * @param {string} target  figure folder or file
 * @param {{ out?: string, styles?: string[], quick?: boolean, width?: number, height?: number, log?: (s:string)=>void, stamp?: boolean, args?: string[] }} opts
 *   out     where report.json, sheet.png and the frames go (default <figure folder>/.rasm/verify)
 *   stamp   false: do not write rasm.verify.json next to the figure
 *   args    extra browser flags (tests use this)
 * @returns {Promise<object>} the report
 */
export async function verify(target, opts = {}) {
  const t0 = Date.now();
  const fig = resolveFigure(target);
  const out = opts.out || join(fig.dir, '.rasm', 'verify');
  // The output folder is emptied first. Never empty a folder that holds anything but an earlier run's output.
  if (opts.out && existsSync(out)) {
    if (!statSync(out).isDirectory()) throw new ToolError(`${out} is a file. Pass a folder for the frames and the report.`);
    const others = readdirSync(out).filter((n) => !/^(report\.json|[\w.-]+\.png)$/.test(n));
    if (others.length) throw new ToolError(`${out} holds other files (${others.slice(0, 4).join(', ')}${others.length > 4 ? ', ...' : ''}), and verify empties its output folder. Pass a new or empty folder.`);
  }
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  // The frame the figure is looked at in. A size that was asked for wins; otherwise a figure that names its own shape
  // (aspect: '9 / 16') is verified in that shape once it has loaded, and every other figure at 900 x 675.
  let W = opts.width || 900, H = opts.height || 675;
  const log = opts.log || (() => {});
  const source = readFileSync(fig.file, 'utf8');
  const checks = [];
  const frames = [];   // { name, label, img }
  const measures = []; // { frame, ink, contrast, lines, drawn, readable, accent }: what was measured, for the report
  const add = (id, stage, status, title, detail = '', fix = '', extra = {}) => { checks.push({ id, stage, status, title, detail, fix, ...extra }); return status; };
  const skip = (id, stage, title, why) => add(id, stage, 'skip', title, why);
  const failed = (id) => checks.some((c) => c.id === id && c.status === 'fail');
  // What this run did not look at. A pass of a partial run is not a verification of the figure, and the stamp says so.
  const partial = [];
  if (opts.quick) partial.push('--quick: the interaction stage (a real mouse, the keyboard, reduced motion, a phone-sized frame) was not run');
  if (opts.styles) {
    const left = ALL_STYLES.filter((name) => !opts.styles.includes(name));
    if (left.length) partial.push(`--styles ${opts.styles.join(',')}: ${left.length} of ${ALL_STYLES.length} styles were not looked at (${left.join(', ')})`);
  }
  const report = {
    figure: null, name: fig.name === 'figure.js' ? basename(fig.dir) : fig.name, file: fig.file, dir: out, verifier: VERIFIER_VERSION, engine: null, browser: null, when: new Date().toISOString(),
    result: 'fail', counts: {}, checks, partial, sheet: null, measures, limits: LIMITS, seconds: 0,
    frame: { width: W, height: H, from: opts.width || opts.height ? 'the size asked for' : 'the default' },
  };
  const finish = () => {
    report.counts = { pass: 0, warn: 0, fail: 0, skip: 0 };
    for (const c of checks) report.counts[c.status]++;
    report.result = report.counts.fail ? 'fail' : 'pass';
    report.seconds = Math.round((Date.now() - t0) / 100) / 10;
    if (frames.length) { report.sheet = join(out, 'sheet.png'); writeFileSync(report.sheet, contactSheet(frames)); }
    writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2));
    if (opts.stamp !== false) {
      const stamp = {
        figure: report.figure, source: 'sha256:' + createHash('sha256').update(source).digest('hex'), verifier: VERIFIER_VERSION,
        engine: report.engine, when: report.when, result: report.result, counts: report.counts,
        failed: checks.filter((c) => c.status === 'fail').map((c) => c.id), warned: checks.filter((c) => c.status === 'warn').map((c) => c.id),
        skipped: checks.filter((c) => c.status === 'skip').map((c) => c.id),
      };
      if (partial.length) stamp.partial = partial;   // only a partial run has the field, so the stamp of a full run keeps its shape
      // The stamp says "this exact source was verified, with this result". If nothing but the time has changed since
      // the last run, keep the old time: verifying again must not make a clean checkout look modified.
      const stampFile = join(fig.dir, 'rasm.verify.json');
      try {
        const old = JSON.parse(readFileSync(stampFile, 'utf8'));
        const same = (a, b) => JSON.stringify({ ...a, when: 0 }) === JSON.stringify({ ...b, when: 0 });
        if (same(old, stamp)) stamp.when = old.when;
      } catch { /* no stamp yet, or not readable: write a fresh one */ }
      writeFileSync(stampFile, JSON.stringify(stamp, null, 2) + '\n');
    }
    return report;
  };

  // ---------------------------------------------------------------- 1 lint
  log('lint');
  const linted = lint(source);
  checks.push(...linted);
  if (linted.some((c) => c.status === 'fail')) {
    skip('load.ready', 'load', 'The browser checks were not run', 'Fix the lint failures first: they break the rules that make the other measurements trustworthy.');
    return finish();
  }

  // ---------------------------------------------------------------- 2 load
  log('load');
  const s = await openSession(fig.file, { width: W, height: H, dpr: 1, args: opts.args, loadTimeout: LIMITS.loadMs });
  report.browser = `${s.browser.version} (${s.webgl})`;
  // Deadlines are for a browser with a GPU. One that draws in software (a server, a container) gets four times as
  // long before a figure is called stuck or deaf: slow is not broken.
  const patience = s.page.patience || 1;
  s.page.evalTimeout = LIMITS.hangMs * patience;
  const consoleErrors = [];
  const drain = () => { for (const e of s.page.errors) if (!/favicon/.test(e) && !consoleErrors.includes(e)) consoleErrors.push(e); };
  // a load that fails is reported by the check that asked for it, so its console noise is not counted twice
  const load = async (params) => { drain(); const r = await s.load(params); if (r.ok) drain(); else s.page.errors.length = 0; return r; };
  const shotAt = async (t) => { await s.seek(t); return decodePng(await s.shot()); };
  /** The frame on screen without the floor grid and footprint: what is measured is the figure, not the stage. */
  const bare = async () => { await s.set({ stage: false }); const img = decodePng(await s.shot()); await s.set({ stage: true }); return img; };
  const note = (frame, img, inf) => { const m = measure(img, inf.plate, inf.accent); measures.push({ frame, ink: +m.ink.toFixed(4), contrast: +m.contrast.toFixed(3), lines: +m.lines.toFixed(3), drawn: m.drawn, readable: m.readable, accent: m.accent }); return m; };
  const keep = async (name, text, img) => {
    if (!img) { const png = await s.shot(); writeFileSync(join(out, name + '.png'), png); img = decodePng(png); }
    else writeFileSync(join(out, name + '.png'), encodePng(img));
    frames.push({ name, label: text, img });
    return img;
  };
  let stage = 'load';

  try {
    const loaded = await load({ t: 0 });
    if (loaded.hung) {
      add('load.ready', 'load', 'fail', 'The figure never finished loading',
        `Nothing came back within ${LIMITS.loadMs / 1000} s. build(k) is stuck in a loop that never ends, or it makes far more geometry than a browser can take.`,
        'Look for a `while` or `for` loop in build() whose condition never becomes false, and for huge `seg` values or part counts.', { measured: `no answer in ${LIMITS.loadMs / 1000} s`, expected: 'ready in well under a second' });
      return finish();
    }
    if (!loaded.ok) {
      const line = lineIn(loaded.errors, fig.name, s.server.url);
      add('load.ready', 'load', 'fail', 'The figure did not load',
        `${loaded.error || 'Unknown error.'}${line ? `\nWhere: ${fig.name} line ${line}.` : ''}${loaded.failed.length ? `\nFailed requests: ${loaded.failed.slice(0, 3).join(' | ')}` : ''}`,
        /^rasm:/.test(loaded.error || '') ? 'The message comes from the engine and names what to change. Fix it in figure.js and run verify again.'
          : 'This is a JavaScript error thrown while the module loaded or while build(k) ran. Check the name it mentions against the kit (k.box, k.cylinder, k.prism, k.lathe, k.tube ...), fix that line and run verify again.',
        line ? { line } : {});
      return finish();
    }
    add('load.ready', 'load', 'pass', 'Loaded');
    const outside = loaded.requests.filter((u) => !u.startsWith(s.server.url) && !u.startsWith('data:') && !u.startsWith('blob:'));
    if (outside.length) add('load.network', 'load', 'fail', 'The page asked for something on another host', `${outside.slice(0, 3).join(', ')}\nThe verifier's browser has no network, so the request failed here; on a real page it would leak the visit or break offline.`, 'Figures must not load anything. Build it in code.');
    const missing = loaded.failed.filter((f) => !outside.some((u) => f.includes(u)));
    if (missing.length) add('load.requests', 'load', 'fail', 'A request failed', missing.slice(0, 3).join(' | '), 'A file the figure refers to is missing. A figure is one file: move what it needs into figure.js.');
    if (loaded.tampered.length) {
      add('load.integrity', 'load', 'fail', 'The figure replaced parts of the engine', `Changed: ${loaded.tampered.slice(0, 6).join(', ')}.\nThe verifier reads the figure through these, so nothing it measured could be trusted. The other checks were not run.`,
        'Remove the code that assigns to engine objects or their prototypes. A figure only calls the kit and the methods of its parts.');
      return finish();
    }

    if (!opts.width && !opts.height) {
      const own = await s.fig('f.def.aspect === undefined ? null : String(f.def.aspect)').catch(() => null);
      const m = own && /^\s*(\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?)\s*)?$/.exec(own);
      const ratio = m ? +m[1] / (m[2] ? +m[2] : 1) : 0;
      if (ratio > 0.2 && ratio < 5 && Math.abs(ratio - W / H) > 0.02) {
        // about as many pixels as the default frame, in the figure's own shape
        const w = Math.round(Math.sqrt(W * H * ratio));
        W = w; H = Math.round(w / ratio);
        report.frame = { width: W, height: H, from: `the figure's aspect ${own.trim()}` };
        await s.page.setViewport(W, H, 1);
        const again = await load({ t: 0 });
        if (again.hung || !again.ok) {
          add('load.ready', 'load', 'fail', `The figure loads at 900 x 675 but not in its own frame of ${W} x ${H}`, again.error || 'It did not finish loading.', 'Something in build(k) or update(f) depends on the size of the frame. A figure is the same at every size: use scene units only.');
          return finish();
        }
      }
    }

    let info = await s.inspect();
    report.figure = info.id; report.engine = info.version;
    const def = await s.fig(`({ demo: (f.def.demo || []).map((d) => ({ at: d.at, click: d.click || null, hover: d.hover || null, leave: !!d.leave })),
      intro: typeof f.def.intro === "string" ? f.def.intro : (f.def.intro && f.def.intro.type) || "assemble", customStyle: !!f.def.style && typeof f.def.style === "object",
      hasUpdate: !!f.def.update, pad: (f.def.fit && f.def.fit.pad) ?? 0.14, still: f.def.hero === false })`);
    const rest = Math.max(info.introEnd + 1.5, 2);
    const margin = Math.min(W, H) * LIMITS.marginShare;
    // `own`: the look on screen is the figure's own style object, whose lines may be any colour
    const lineContrast = (m, style, own = false) => (!own && NEUTRAL_LINE_STYLES.includes(style) ? m.lines : m.contrast);

    // ---------------------------------------------------------------- 3 structure
    stage = 'structure';
    log('structure');
    await s.seek(rest);
    info = await s.inspect();
    drain();
    const details = await s.page.eval(DETAILS).catch(() => null);
    const updateThrew = (error, t) => {
      const line = lineIn(consoleErrors, fig.name, s.server.url);
      add('structure.update', 'structure', 'fail', 'update() threw an error', `${error}${line ? `\nWhere: ${fig.name} line ${line}.` : ''}\nFirst seen at ${sec(t)}. update(f) runs for every frame; after an error the parts stay wherever they were, so the frame, look and interaction checks were not run.`,
        'Fix that line. Usual causes: a misspelt method (offset, turn, grow, alpha, draw), a part that was not returned from build() so `f.refs` does not have it, or an index past the end of a list.', { t, ...(line ? { line } : {}) });
    };
    const NO_HERO_FIX = 'Call .hero() on that part: `k.box(...).name("lid").hero()`. If the drawing is meant to be a still that answers nothing, say so in the definition: `hero: false`.';
    // update() asked f.hover / f.press / f.on / f.clicks about a hero and the figure has none: the engine refuses the
    // question, but the cause is the missing .hero(), not update(). Report the cause, once.
    if (info.error && !info.heroes.length && !def.still && /^rasm: f\.(?:hover|press|on|clicks)\(/.test(info.error)) {
      add('structure.hero', 'structure', 'fail', 'No hero part', `Every figure has one hero: the part that carries the message, takes the accent colour and answers the pointer. No part is marked, and update() asks about one, which stops it at once:\n${info.error}`, NO_HERO_FIX, { measured: 0, expected: 'one hero' });
      return finish();
    }
    if (info.error) { updateThrew(info.error, rest); return finish(); }

    const n = info.totals.parts;
    const weight = `${n} parts, ${info.totals.triangles} triangles, ${info.totals.segments} line segments`;
    if (n < LIMITS.minParts) add('structure.parts', 'structure', 'fail', `Only ${plural(n, 'part')}`, `A figure needs at least ${LIMITS.minParts} parts to read as a specific object; most use 8 to 20. Found: ${quote(info.parts.map((p) => p.name))}.`, 'Add the parts that make the silhouette specific: a handle, feet, a spout, a hinge, a slot, a dial.', { measured: n, expected: `at least ${LIMITS.minParts}` });
    else if (n < LIMITS.warnParts) add('structure.parts', 'structure', 'warn', `Only ${n} parts`, 'This few usually reads as a placeholder.', 'Add secondary parts and quiet surface marks.', { measured: n, expected: `${LIMITS.warnParts} or more` });
    else if (n > LIMITS.maxParts) add('structure.parts', 'structure', 'fail', `${n} parts`, `More than ${LIMITS.maxParts} parts is too heavy for a web page.`, 'Merge repeated detail into one part (k.strokes takes many lines; k.geo.mergeGeos joins solids) or remove it.', { measured: n, expected: `at most ${LIMITS.maxParts}` });
    else add('structure.parts', 'structure', 'pass', weight);
    if (info.totals.triangles > LIMITS.maxTriangles || info.totals.segments > LIMITS.maxSegments) {
      const heavy = [...info.parts].sort((a, b) => b.triangles - a.triangles).slice(0, 3).map((p) => `"${p.name}" ${p.triangles} triangles`).join(', ');
      add('structure.weight', 'structure', 'fail', 'Too much geometry', `${info.totals.triangles} triangles and ${info.totals.segments} line segments (limits ${LIMITS.maxTriangles} and ${LIMITS.maxSegments}). Heaviest: ${heavy}.`,
        'Lower the `seg` option of round parts (16 to 48 is plenty for a line drawing), or build fewer copies.', { part: [...info.parts].sort((a, b) => b.triangles - a.triangles)[0]?.name, measured: `${info.totals.triangles} triangles`, expected: `at most ${LIMITS.maxTriangles}` });
      skip('frames.in-frame', 'frames', 'The frame, demo, look and interaction checks were not run', 'Every one of them rebuilds the figure, which is too slow at this weight. Lighten it first.');
      return finish();
    }

    const nan = info.parts.filter((p) => p.box.length !== 4 || !p.box.every(finite));
    if (nan.length) {
      add('structure.finite', 'structure', 'fail', `"${nan[0].name}" has no position on screen: one of its numbers is not finite`,
        `At ${sec(rest)} the engine cannot say where ${quote(nan.map((p) => p.name))} ${nan.length === 1 ? 'is' : 'are'}: a position, angle or scale is NaN or Infinity, so ${nan.length === 1 ? 'it is' : 'they are'} not drawn at all.`,
        'Look for a NaN: a division by zero, Math.sqrt or Math.acos of a value out of range, `undefined` used in arithmetic (a misspelt option or state name), or scale(0). Check the numbers passed to scale(), grow(), offset() and turn() for that part.', { t: rest, part: nan[0].name, measured: 'NaN', expected: 'finite numbers' });
    }

    // heroes: can a pointer reach them, and are they big enough to hit
    const probes = new Map();
    if (def.still && info.heroes.length) add('structure.hero', 'structure', 'fail', 'The figure says `hero: false` but has a hero', `Heroes: ${quote(info.heroes.map((h) => h.id))}.`, 'Remove `hero: false` from the definition, or remove .hero() from the parts (use .accent() for colour without interaction).');
    else if (def.still) add('structure.hero', 'structure', 'pass', 'A still: no hero, by design (hero: false)');
    else if (!info.heroes.length) add('structure.hero', 'structure', 'fail', 'No hero part', 'Every figure has one hero: the part that carries the message, takes the accent colour and answers the pointer. No part is marked.', NO_HERO_FIX, { measured: 0, expected: 'one hero' });
    else {
      // Heroes whose ids differ only by a trailing number (key-0, key-1, ...) are ONE family of identical parts that
      // each answer on their own, like the keys of a keypad. A family counts as one hero.
      const families = new Map();
      for (const h of info.heroes) { const stem = h.id.replace(/[-_]?\d+$/, '') || h.id; families.set(stem, (families.get(stem) || 0) + 1); }
      const label = [...families].map(([stem, n]) => (n > 1 ? `${stem} (a family of ${n})` : info.heroes.find((h) => (h.id.replace(/[-_]?\d+$/, '') || h.id) === stem).id)).join(', ');
      if (families.size > 3) add('structure.hero', 'structure', 'warn', `${families.size} different heroes`, `${label}. More than one hero splits attention.`, 'Keep a single hero. Parts that move together share one id (`.hero("lid")` on each); identical parts that each answer on their own take numbered ids (`.hero("key-" + n)`) and count as one family.');
      else add('structure.hero', 'structure', 'pass', `Hero: ${label}`);
    }
    const nothingShown = info.parts.every((p) => !p.visible || p.alpha < 0.05);   // reported once, as a blank frame
    for (const h of info.heroes) {
      const p = await s.page.eval(PROBE_HERO(h.id, W, H));
      probes.set(h.id, p);
      if (nothingShown) continue;
      if (!p.box) { add('structure.hero-visible', 'structure', 'fail', `The hero "${h.id}" has no shape on screen`, 'Its screen box could not be measured (no geometry, or a position that is not a number).', 'Mark a part that has geometry as the hero.', { part: h.id }); continue; }
      const bw = p.box[2] - p.box[0], bh = p.box[3] - p.box[1];
      if (!p.point) {
        const why = p.outside ? 'It lies outside the frame.'
          : p.faces === false ? 'It has no faces: every part of it is a stroke (k.stroke, k.outline) or was made see-through with ghost() or fillWith("none"). The pointer hits faces, so it passes straight through.'
            : p.hidden ? 'It is hidden (hide(), alpha below 0.5 or a parent that is hidden), so the pointer passes through it.'
              : p.cover ? `It is completely covered by "${p.cover}": none of ${p.cells} sample points on it reaches the hero.`
                : `None of ${p.cells} sample points on it reaches the hero: it is covered by other parts, or it has no faces to hit (ghost() or fillWith("none")).`;
        add('structure.hero-visible', 'structure', 'fail', `The hero "${h.id}" cannot be reached by the pointer`, `At rest (${sec(rest)}) nobody can hover or click it. ${why}`,
          p.faces === false && !p.outside ? `Give the hero a solid part: k.face(shape) is a flat one with the same outline as k.outline(shape). Or add a solid to the hero's group, or give a solid part the same id with .hero("${h.id}").`
            : p.cover ? `Move "${h.id}" out of "${p.cover}" to where the camera sees it (the front is -y, the right side is +x, up is +z), or make another part the hero.` : 'Give the hero faces and put it where the camera sees it (the front is -y, the right side is +x, up is +z).', { t: rest, part: h.id, measured: `0 of ${p.cells} points reachable`, expected: 'a visible, clickable hero' });
        continue;
      }
      const big = Math.max(bw, bh);
      if (big < LIMITS.heroMinPx) add('structure.hero-size', 'structure', 'fail', `The hero "${h.id}" is too small to hit: ${bw.toFixed(1)} x ${bh.toFixed(1)} px`, `Its larger side is ${big.toFixed(1)} px in a ${W} x ${H} frame; under ${LIMITS.heroMinPx} px nobody can point at it, and the accent colour does not show.`, 'Make the hero bigger (check its sizes against the rest of the figure: a unit slip like 0.02 for 0.2 is common), or make a larger part the hero.', { part: h.id, measured: `${bw.toFixed(1)} x ${bh.toFixed(1)} px`, expected: `at least ${LIMITS.heroMinPx} px, better ${LIMITS.heroWarnPx} px` });
      else if (big < LIMITS.heroWarnPx) add('structure.hero-size', 'structure', 'warn', `The hero "${h.id}" is a small target: ${Math.round(bw)} x ${Math.round(bh)} px`, `Pointer targets should be at least ${LIMITS.heroWarnPx} px on their larger side; on a phone this one is smaller still.`, 'Make the hero bigger or let a larger part share its hero id.', { part: h.id, measured: `${Math.round(bw)} x ${Math.round(bh)} px`, expected: `at least ${LIMITS.heroWarnPx} px` });
    }
    const reachable = info.heroes.filter((h) => probes.get(h.id)?.point && !failed('structure.hero-size'));

    const broken = info.parts.filter((p) => p.kind === 'solid' && p.triangles === 0);
    if (broken.length) add('structure.empty', 'structure', 'fail', 'A solid has no faces', quote(broken.map((p) => p.name)), 'Check its sizes: a width, height or radius is 0.', { part: broken[0].name });
    const open = info.parts.filter((p) => p.kind === 'solid' && p.open > 0 && p.triangles > 2);
    if (open.length) add('structure.open', 'structure', 'warn', `${plural(open.length, 'solid has', 'solids have')} open edges`, `${open.slice(0, 5).map((p) => `${p.name} (${p.open})`).join(', ')}. An open surface shows its inside and its border is drawn as an outline.`, 'Fine for flat faces and shells. For a solid, close the mesh (cap the ends).');
    if (Array.isArray(info.warnings) && info.warnings.length) add('structure.engine', 'structure', 'warn', `The engine has ${plural(info.warnings.length, 'warning')} about this figure`, info.warnings.slice(0, 6).map(String).join('\n'), 'Each line names what the engine noticed while building or drawing the figure.');
    const unnamedHero = info.parts.filter((p) => p.hero && p.name.startsWith('#'));
    if (unnamedHero.length) add('structure.names', 'structure', 'warn', 'A hero part has no name', '', 'Name hero parts so reports can point at them: .name("lid").hero()');

    // cost of a frame, measured on a few real frames
    const ms = await s.fig('(() => { const t0 = performance.now(); for (let i = 0; i < 12; i++) f.frame(f.t); f.pipe.gl.getContext().finish(); return (performance.now() - t0) / 12; })()');
    if (ms > LIMITS.frameMsFail) add('structure.speed', 'structure', 'fail', `A frame takes ${ms.toFixed(1)} ms`, `Over ${LIMITS.frameMsFail} ms at ${W} x ${H} cannot animate smoothly (${weight}).`, 'Reduce parts, line segments or `seg` on round solids.', { measured: `${ms.toFixed(1)} ms`, expected: `under ${LIMITS.frameMsFail} ms` });
    else if (ms > LIMITS.frameMsWarn) add('structure.speed', 'structure', 'warn', `A frame takes ${ms.toFixed(1)} ms`, `Over ${LIMITS.frameMsWarn} ms may drop frames on slower machines (${weight}).`, 'Reduce parts or segments if this figure will sit beside others.', { measured: `${ms.toFixed(1)} ms`, expected: `under ${LIMITS.frameMsWarn} ms` });
    else add('structure.speed', 'structure', 'pass', `A frame takes ${ms.toFixed(1)} ms`);

    // ---------------------------------------------------------------- 4 frames
    stage = 'frames';
    log('frames');
    const times = [];
    if (def.intro !== 'none' && info.introEnd > 0) times.push([0, 'start'], [info.introEnd * 0.5, 'intro'], [info.introEnd, 'landed']);
    times.push([rest, 'rest']);
    let restImg = null, restInfo = null, introImg = null;
    let restBare = null;
    for (const [t, name] of times) {
      await s.seek(t);
      const img = await keep(`t-${name}`, `${name} ${sec(t)}`);
      if (name === 'rest') { restImg = img; restInfo = await s.inspect(); restBare = await bare(); }
      if (name === 'intro') introImg = img;
    }
    // every part inside the frame, for the whole timeline: the key moments plus a sample every sampleStep seconds
    const sampleTimes = [...times.map((x) => x[0])];
    for (let t = 0.1; t < Math.min(info.duration, LIMITS.sampleSeconds); t += LIMITS.sampleStep) sampleTimes.push(Math.round(t * 1000) / 1000);
    sampleTimes.push(Math.round((info.duration * 2 + 1.3) * 1000) / 1000, ...LIMITS.lateTimes);
    sampleTimes.sort((a, b) => a - b);
    const timeline = await s.page.eval(SAMPLE(sampleTimes));
    drain();
    const late = timeline.find((x) => x.error);
    if (late) { updateThrew(late.error, late.t); return finish(); }
    const tf = foldFaults(timeline, margin);
    if (tf.broken.length && !failed('structure.finite')) {
      const [name, t] = tf.broken[0];
      add('structure.finite', 'structure', 'fail', `"${name}" loses its position at ${sec(t)}: one of its numbers is not finite`, `From ${sec(t)} the screen box of ${quote(tf.broken.map((b) => b[0]))} is not a number (NaN or Infinity), so it disappears.`,
        'Something in update(f) produces NaN at that time: a division by zero, Math.sqrt of a negative number, or `undefined` in arithmetic (a misspelt state or ref). Guard it, or use f.clamp().', { t, part: name, measured: 'NaN', expected: 'finite numbers' });
    }
    if (tf.worst) {
      const d = describeFault(tf, margin, def.pad);
      const atRest = frameFaults(timeline.find((x) => Math.abs(x.t - rest) < 1e-3) || { parts: [] }, margin).out.length > 0;
      const when = atRest ? 'at rest' : tf.last <= info.introEnd + 0.05 ? 'during the intro' : tf.first > info.duration ? 'once the figure has been running for a while' : 'while the clock runs';
      const hint = when === 'during the intro' ? ' For an intro, shorten its travel: `intro: { type, dist }` or `.intro({ dist })` on that part.'
        : when === 'once the figure has been running for a while' ? ` The scripted loop is ${info.duration} s, but on a live page the clock keeps counting: motion driven by f.t must stay bounded. Use Math.sin(f.t), a remainder (f.t % period) or f.ramp() instead of a value that grows with f.t.` : '';
      add('frames.in-frame', 'frames', 'fail', `"${tf.worst.name}" ${d.cut ? 'leaves' : 'touches the edge of'} the frame ${when}`, d.detail, d.fix + hint, d.extra);
    } else add('frames.in-frame', 'frames', 'pass', `Every part stays inside the frame for the whole timeline (${sampleTimes.length} moments)`);

    const m = note('rest', restBare, restInfo);
    let restOk = true;
    if (m.ink < LIMITS.inkMin) {
      restOk = false;
      const hiddenParts = (details || []).filter((d) => d.hidden).length;
      const faint = restInfo.parts.filter((p) => p.alpha < 0.05 || !p.visible).length;
      add('frames.blank', 'frames', 'fail', 'The rest frame is blank', `At ${sec(rest)}, with the floor grid switched off, only ${(m.ink * 100).toFixed(2)}% of the pixels differ from the background (at least ${(LIMITS.inkMin * 100).toFixed(2)}% expected). ${faint} of ${restInfo.parts.length} parts have an opacity near 0${hiddenParts ? `, ${hiddenParts} are hidden with hide()` : ''}.`,
        'Something keeps every part invisible once the intro is over: hide() without a later alpha(), alpha(0) or draw(0) in update() that never rises, a group whose alpha is 0, or sizes that are tiny compared with positions.', { t: rest, measured: `${(m.ink * 100).toFixed(2)}% drawn`, expected: `at least ${(LIMITS.inkMin * 100).toFixed(2)}%` });
    } else if (m.ink > LIMITS.inkMax) {
      restOk = false;
      add('frames.blank', 'frames', 'fail', 'The frame is flooded', `At ${sec(rest)} ${(m.ink * 100).toFixed(0)}% of the pixels differ from the background (at most ${LIMITS.inkMax * 100}% expected).`, 'A part probably has a huge fill, or `camera.zoom` puts the camera inside the object.', { t: rest, measured: `${(m.ink * 100).toFixed(0)}% drawn`, expected: `at most ${LIMITS.inkMax * 100}%` });
    } else add('frames.blank', 'frames', 'pass', `Drawing covers ${(m.ink * 100).toFixed(1)}% of the frame`);

    if (!restOk) {
      skip('frames.contrast', 'frames', 'Contrast, accent, intro, demo, looks and interaction were not checked', 'There is no drawing to measure yet. Fix the blank or flooded rest frame first.');
    } else {
      const c = lineContrast(m, restInfo.style, def.customStyle);
      if (c < LIMITS.contrastMin) {
        restOk = false;
        const forced = (details || []).filter((d) => d.tone === 'guide' || d.tone === 'detail');
        const who = forced.length ? ` ${forced.length} of ${details.length} parts force the quiet "${forced[0].tone}" tone with .tone(): ${quote(forced.map((d) => d.name))}.` : '';
        add('frames.contrast', 'frames', 'fail', 'The lines are too faint to read', `In ${restInfo.style} / ${restInfo.theme} the strongest line tone is only ${(c * 100).toFixed(0)}% away from the background; at least ${LIMITS.contrastMin * 100}% is needed.${who}`,
          'Leave line tones to the style: remove .tone("guide") / .tone("detail") from the parts that carry the shape. Those tones are for floor grids and quiet surface marks.', { measured: `${(c * 100).toFixed(0)}%`, expected: `at least ${LIMITS.contrastMin * 100}%` });
      } else add('frames.contrast', 'frames', 'pass', `Line contrast ${(c * 100).toFixed(0)}%`);

      const fill = restInfo.frame ? restInfo.frame.fill : 0;
      if (fill < LIMITS.fillMin) add('frames.fill', 'frames', 'warn', `The figure spans only ${(fill * 100).toFixed(0)}% of the frame`, 'It will look small and lost.', 'Remove far-away `fit.include` points, lower `fit.pad`, or set `camera.zoom` above 1.', { measured: `${(fill * 100).toFixed(0)}%`, expected: `${LIMITS.fillMin * 100}% to ${LIMITS.fillMax * 100}%` });
      else if (fill > LIMITS.fillMax) add('frames.fill', 'frames', 'warn', `The figure spans ${(fill * 100).toFixed(0)}% of the frame`, 'There is no room for the hero to move or the camera to turn.', 'Raise `fit.pad` or set `camera.zoom` below 1.', { measured: `${(fill * 100).toFixed(0)}%`, expected: `${LIMITS.fillMin * 100}% to ${LIMITS.fillMax * 100}%` });
      else add('frames.fill', 'frames', 'pass', `The figure spans ${(fill * 100).toFixed(0)}% of the frame`);

      if (!restInfo.heroes.length) skip('frames.accent', 'frames', 'Accent not checked', 'There is no hero to carry it.');
      else if (failed('structure.hero-size') || failed('structure.hero-visible')) skip('frames.accent', 'frames', 'Accent not checked', 'The hero cannot be seen or hit yet; fix that first.');
      else if (ACCENT_FILL_STYLES.includes(restInfo.style)) {
        if (m.accent < LIMITS.accentMinPx) {
          restOk = false;
          const painted = (details || []).filter((d) => d.hero && d.fill && d.fill !== 'auto' && d.fill !== 'accent');
          const who = painted.length ? ` The hero part ${quote(painted.map((d) => d.name))} is painted with fillWith("${painted[0].fill}"), which replaces the accent.`
            : ' No part painted over was found, so the hero is probably covered by other parts at rest, or too thin for its colour to show.';
          add('frames.accent', 'frames', 'fail', 'The accent colour does not show at rest', `In ${restInfo.style} / ${restInfo.theme} only ${m.accent} pixels are in the accent hue (${restInfo.accent}); at least ${LIMITS.accentMinPx} are expected.${who}`,
            painted.length ? 'Leave the hero\'s fill to the style: remove fillWith() from the hero part (or use fillWith("accent")). The accent is how a visitor finds what to press.'
              : 'Put the hero where the camera sees it (the front is -y, the right side is +x, up is +z), or make it larger. The accent is how a visitor finds what to press.', { part: painted[0]?.name || restInfo.heroes[0].id, measured: `${m.accent} px`, expected: `at least ${LIMITS.accentMinPx} px` });
        } else add('frames.accent', 'frames', 'pass', `Accent visible (${m.accent} px)`);
      }

      if (introImg) {
        const moved = diffCount(introImg, restImg, 12);
        if (moved < LIMITS.introMinPx) add('frames.intro', 'frames', 'warn', 'The intro looks the same as the rest pose', `Only ${moved} pixels differ half-way through the intro.`, 'Either set intro: "none" or check that parts were given sensible intro settings.', { measured: `${moved} px`, expected: `at least ${LIMITS.introMinPx} px` });
        else add('frames.intro', 'frames', 'pass', 'The intro animates');
      }

      // determinism: the same time must give the same pixels, whatever was shown in between
      {
        const tA = info.introEnd > 0 ? info.introEnd * 0.5 : rest;
        const a = await shotAt(tA);
        await s.seek(rest + 1.37); await s.seek(0.03);
        const b = await shotAt(tA);
        await s.seek(tA + 0.61);
        const c2 = await shotAt(tA);
        const d = Math.max(diffCount(a, b, 0), diffCount(a, c2, 0));
        if (d > 0) restOk = false;
        if (d > 0) add('frames.deterministic', 'frames', 'fail', 'The same moment drew different pictures', `${sec(tA)} was drawn three times with other moments in between, and ${d} pixels differ.`,
          'Something depends on more than the clock: a variable outside update() that update() changes (a counter, a "last time", an accumulated angle), or parts moved with at()/rot() inside update(). Derive every value from `f.t` and `f.s`; use offset()/turn() for motion. The demo, looks and interaction checks compare frames, so they were not run.', { t: tA, measured: `${d} px differ`, expected: '0' });
        else add('frames.deterministic', 'frames', 'pass', 'Deterministic: the same time gives the same pixels');
      }
    }

    // ---------------------------------------------------------------- 5 demo
    stage = 'demo';
    let demoMarks = [];
    if (!def.demo.length && def.still) skip('demo.present', 'demo', 'No demo', 'A still has nothing to demonstrate.');
    else if (!def.demo.length) add('demo.present', 'demo', 'warn', 'No demo script', 'Without `demo` a video or a recorded loop shows nothing happening.', 'Add demo: [{ at: 2, hover: "id" }, { at: 2.6, click: "id" }, { at: 4.5, leave: true }].');
    else if (!info.heroes.length) skip('demo.load', 'demo', 'Demo not checked', 'The demo points at heroes and the figure has none yet.');
    else if (!restOk) skip('demo.load', 'demo', 'Demo not checked', 'The rest frame has to be right first.');
    else {
      log('demo');
      const clicks = def.demo.filter((d) => d.click);
      const first = Math.min(...def.demo.map((d) => d.at).filter(finite), Infinity);
      const marks = Number.isFinite(first) ? [...new Set([...(clicks.length ? [clicks[0].at + 0.08, clicks[0].at + 0.5] : []), ...(clicks.length > 1 ? [clicks[clicks.length - 1].at + 0.6] : []), first + 0.3].map((t) => Math.round(t * 1000) / 1000))].sort((a, b) => a - b).slice(0, 4) : [];
      const base = [];
      for (const t of marks) base.push(await shotAt(t));         // the same moments without the demo
      const r = await load({ demo: 1, t: 0 });
      if (r.hung) throw new ToolError('hang');
      if (!r.ok) {
        add('demo.load', 'demo', 'fail', 'The demo script is invalid', `${r.error}\nThe heroes of this figure: ${quote(info.heroes.map((h) => h.id))}.`, 'Do what the message above says: it names the step and the change. A step is { at: seconds } plus one of hover, click, hold, move, leave or turn, and hero ids must be from the list above (references/motion.md).');
      } else {
        add('demo.load', 'demo', 'pass', `Demo script loads (${plural(def.demo.length, 'step')})`);
        demoMarks = marks;
        const lateSteps = def.demo.filter((d) => d.at >= info.duration);
        if (lateSteps.length) add('demo.timing', 'demo', 'fail', `${plural(lateSteps.length, 'demo step')} never ${lateSteps.length === 1 ? 'plays' : 'play'}: the loop ends first`, `The scripted loop is ${info.duration} s long (\`duration\`), then it starts again. ${lateSteps.map((d) => `${d.click ? 'click' : d.hover ? 'hover' : 'leave'} at ${d.at}s`).join(', ')} ${lateSteps.length === 1 ? 'comes' : 'come'} after that, so a video or a looping embed never shows ${lateSteps.length === 1 ? 'it' : 'them'}.`,
          `Raise \`duration\` to at least ${(Math.max(...def.demo.map((d) => d.at)) + 1).toFixed(1)} (the last step plus a second to settle), or move the steps earlier.`, { t: lateSteps[0].at, measured: `last step at ${Math.max(...def.demo.map((d) => d.at))}s`, expected: `before ${info.duration}s` });
        else add('demo.timing', 'demo', 'pass', 'Every demo step fits inside the loop');
        await s.page.eval(HIDE_CURSOR);
        let changed = 0, at = marks[0];
        for (let i = 0; i < marks.length; i++) { const d = diffCount(await shotAt(marks[i]), base[i], 16); if (d > changed) { changed = d; at = marks[i]; } }
        await s.page.eval(SHOW_CURSOR);
        for (const t of marks) { await s.seek(t); await keep(`demo-${t.toFixed(2)}`, `demo ${sec(t)}`); }
        const last = Math.max(...def.demo.map((d) => d.at));
        const dts = [];
        for (let t = first; t < Math.min(info.duration, last + 2); t += 0.15) dts.push(Math.round(t * 1000) / 1000);
        const run = await s.page.eval(SAMPLE([...new Set([...dts, ...marks])].sort((a, b) => a - b)));
        drain();
        const thrown = run.find((x) => x.error);
        const df = foldFaults(run, margin);
        if (thrown) updateThrew(thrown.error, thrown.t);
        else if (df.worst && !failed('frames.in-frame')) {
          const d = describeFault(df, margin, def.pad);
          const step = [...def.demo].filter((x) => x.at <= df.first + 1e-6).sort((a, b) => b.at - a.at)[0];
          const after = step ? ` It starts ${(df.first - step.at).toFixed(2)} s after the demo's ${step.click ? `click on "${step.click}"` : step.hover ? `hover on "${step.hover}"` : 'leave'} at ${sec(step.at)}.` : '';
          add('demo.in-frame', 'demo', 'fail', `"${df.worst.name}" ${d.cut ? 'leaves' : 'touches the edge of'} the frame during the demo`, d.detail + after, d.fix, d.extra);
        } else if (!df.worst) add('demo.in-frame', 'demo', 'pass', 'Every part stays inside the frame during the demo');
        if (!thrown) {
          if (changed < LIMITS.demoMinPx) add('demo.effect', 'demo', 'fail', 'The demo changes nothing on screen', `At ${marks.map(sec).join(', ')} the figure with the scripted pointer was compared with the same moments without it: at most ${changed} pixels differ (at least ${LIMITS.demoMinPx} expected). Steps: ${def.demo.map((d) => `${d.at}s ${d.click ? 'click ' + d.click : d.hover ? 'hover ' + d.hover : 'leave'}`).join(', ')}.`,
            'Either the demo never does what the figure answers to (add a click step if update() only reads f.press / f.on / f.clicks or a state set in on.click), or update(f) ignores the pointer: move, turn or reveal something with f.hover(id), f.press(id), f.on(id) or f.clicks(id).', { t: at, measured: `${changed} px`, expected: `at least ${LIMITS.demoMinPx} px` });
          else add('demo.effect', 'demo', 'pass', `The demo visibly changes the figure (${changed} px at ${sec(at)})`);
        }
      }
    }
    if (failed('structure.update')) return finish();

    // The pixel audit of "inside the frame". Everything above trusts the positions the engine reports for each part.
    // Here the camera is pulled back to 80% in the plain ink style with the stage off: the normal frame is now the
    // middle 80% of the picture, and nothing may be drawn outside it.
    stage = 'audit';
    if (restOk && !failed('frames.in-frame') && !failed('demo.in-frame')) {
      const ra = await load({ style: 'ink', theme: 'light', stage: 0, demo: demoMarks.length ? 1 : undefined, t: 0 });
      if (ra.hung) throw new ToolError('hang');
      const z = LIMITS.auditZoom;
      const pulled = ra.ok ? await s.page.eval(`(() => { try { const f = window.__figure; const before = f.inspect().camera.zoom; f.orbit.zoom = ${z}; f.seek(${rest}); return f.inspect().camera.zoom / before; } catch { return null; } })()`) : null;
      if (!ra.ok || !pulled || Math.abs(pulled - z) > 0.01) skip('frames.audit', 'audit', 'The pixel audit of the frame was not run', 'The camera could not be pulled back in this engine version; the in-frame checks rest on the positions the engine reports.');
      else {
        await s.page.eval(HIDE_CURSOR);
        const plate = (await s.inspect()).plate;
        const inner = [W * (1 - z) / 2 - 2, H * (1 - z) / 2 - 2, W * (1 + z) / 2 + 2, H * (1 + z) / 2 + 2];
        let worst = { count: 0 }, shot = null;
        for (const t of [rest, ...demoMarks]) {
          const img = await shotAt(t);
          const o = inkOutside(img, plate, inner);
          if (o.count > worst.count) { worst = { ...o, t }; shot = img; }
        }
        if (worst.count > LIMITS.auditMaxPx) {
          await keep('audit', `pulled back ${sec(worst.t)}`, shot);
          add('frames.audit', 'audit', 'fail', `Part of the drawing lies outside the frame on the ${worst.side} side, although every part reports a position inside it`,
            `At ${sec(worst.t)} the camera was pulled back to ${z * 100}% (ink style, stage off): ${worst.count} drawn pixels lie outside the area of the normal frame (at most ${LIMITS.auditMaxPx} allowed), so that much is cut off for a visitor. The engine's own bookkeeping says every part is inside, so a part's geometry or bounds were changed behind its back, or a line is far heavier than its part.`,
            'Do not assign to the fields of a part (its points, position arrays or stats); use the kit and the part methods so the frame is fitted to what is really drawn. If a `.weight()` is very large, lower it or raise `fit.pad`.', { t: worst.t, measured: `${worst.count} px outside`, expected: `at most ${LIMITS.auditMaxPx} px` });
        } else add('frames.audit', 'audit', 'pass', 'Pixel audit: nothing is drawn outside the frame');
        await s.page.eval(SHOW_CURSOR);
      }
    }

    // ---------------------------------------------------------------- 6 looks
    stage = 'looks';
    const styles = opts.styles || ALL_STYLES;
    if (!restOk) skip('looks.all', 'looks', 'Other styles and themes were not checked', 'The figure fails in its own style; fix that first.');
    else {
      log('looks');
      const lookFail = [];
      const plates = {}, readable = {};
      const combos = [];
      // every look is drawn without the floor grid and footprint: what is measured (and shown on the sheet) is the figure
      for (const style of styles) for (const theme of ['light', 'dark']) combos.push({ style, theme, name: `${style}/${theme}`, params: { style, theme, stage: 0, t: rest } });
      if (def.customStyle) for (const theme of ['light', 'dark']) combos.push({ style: 'own', theme, name: `the figure's own style/${theme}`, params: { theme, stage: 0, t: rest } });
      for (const cmb of combos) {
        const r = await load(cmb.params);
        if (r.hung) throw new ToolError('hang');
        if (!r.ok || r.errors.length) { lookFail.push(`${cmb.name}: ${r.error || r.errors[0]}`); continue; }
        const inf = await s.inspect();
        const mm = note(`look-${cmb.style}-${cmb.theme}`, await keep(`look-${cmb.style}-${cmb.theme}`, `${cmb.style} ${cmb.theme}`), inf);
        plates[cmb.theme] = plates[cmb.theme] || {}; plates[cmb.theme][cmb.style] = inf.plate;
        readable[cmb.style] = readable[cmb.style] || {}; readable[cmb.style][cmb.theme] = mm.readable;
        const c = lineContrast(mm, cmb.style, cmb.style === 'own');
        if (mm.ink < LIMITS.inkMin) lookFail.push(`${cmb.name}: blank, ${(mm.ink * 100).toFixed(2)}% drawn on the ${inf.plate} background`);
        else if (c < LIMITS.contrastMin && cmb.style !== 'block') lookFail.push(`${cmb.name}: lines too faint, ${(c * 100).toFixed(0)}% from the ${inf.plate} background (${LIMITS.contrastMin * 100}% needed)`);
        else if (ACCENT_FILL_STYLES.includes(cmb.style) && inf.heroes.length && !failed('structure.hero-size') && !failed('structure.hero-visible') && mm.accent < LIMITS.accentMinPx) lookFail.push(`${cmb.name}: accent not visible (${mm.accent} px in ${inf.accent})`);
      }
      // light against dark: the same lines are drawn on both, so one theme showing a fraction of the other has lost the drawing
      for (const style of [...SAME_INK_STYLES, 'own']) {
        const r = readable[style];
        if (!r || r.light === undefined || r.dark === undefined) continue;
        const weak = r.light < r.dark ? 'light' : 'dark', strong = weak === 'light' ? 'dark' : 'light';
        const name = style === 'own' ? `the figure's own style/${weak}` : `${style}/${weak}`;
        if (r[strong] > LIMITS.themeRatio * Math.max(r[weak], 50) && !lookFail.some((l) => l.startsWith(name + ':'))) lookFail.push(`${name}: most of the drawing is lost, ${r[weak]} readable pixels against ${r[strong]} on ${strong}`);
      }
      // fixed colours: the usual reason a figure holds up in one theme only
      const fixed = (details || []).filter((d) => d.fill && d.fill[0] === '#' && /^#[0-9a-fA-F]{6}$/.test(d.fill));
      const quietLines = (details || []).filter((d) => d.tone === 'guide' || d.tone === 'detail');
      const vanish = [];
      for (const theme of ['light', 'dark']) for (const d of fixed) {
        const near = Object.values(plates[theme] || {}).filter((p) => colourDistance(d.fill, p) <= LIMITS.fixedFillNear);
        if (near.length) vanish.push({ name: d.name, fill: d.fill, theme, plate: near[0] });
      }
      const fixedNote = vanish.length ? `\nFixed colours: ${quote([...new Set(vanish.map((v) => v.name))])} ${vanish.length === 1 ? 'is' : 'are'} painted with fillWith("${vanish[0].fill}"), which is the same as the ${vanish[0].theme} background (${vanish[0].plate}), so those faces vanish on ${vanish[0].theme}.${quietLines.length ? ` ${quietLines.length} parts also force quiet "${quietLines[0].tone}" lines, so nothing is left to see.` : ''}` : '';
      if (lookFail.length) {
        const themes = [...new Set(lookFail.map((l) => (/\/(light|dark):/.exec(l) || [])[1]).filter(Boolean))];
        const only = themes.length === 1 ? ` All of them are on the ${themes[0]} theme: the figure only works on ${themes[0] === 'dark' ? 'light' : 'dark'}.` : '';
        add('looks.all', 'looks', 'fail', `${plural(lookFail.length, 'style and theme combination')} of ${combos.length} failed`, `${lookFail.join('\n')}${only ? '\n' + only.trim() : ''}${fixedNote}`,
          'A figure must hold up in every style, light and dark. Do not hard-code colours: replace fillWith("#...") with fillWith("ink"), fillWith("plate") or fillWith("accent"), or leave the fill to the style; do not force tones on the parts that carry the shape. In a custom style object give colours per theme with `light: { ... }` and `dark: { ... }`.',
          { measured: `${lookFail.length} of ${combos.length} failed`, expected: 'all pass' });
      } else {
        add('looks.all', 'looks', 'pass', `Renders in ${plural(styles.length, 'style')}, light and dark${def.customStyle ? ', and in its own style on both themes' : ''}`);
        if (vanish.length) add('looks.fixed-fill', 'looks', 'warn', `A fixed fill colour vanishes on the ${vanish[0].theme} theme`, fixedNote.trim(), 'The figure still reads there because its lines remain. If the fill matters, use fillWith("ink") or fillWith("accent"), which follow the theme.', { part: vanish[0].name });
      }
    }

    // ---------------------------------------------------------------- 7 interaction
    stage = 'interaction';
    if (opts.quick) skip('interaction', 'interaction', 'Interaction checks skipped (--quick)', 'Run without --quick before calling the figure done.');
    else if (!restOk) skip('interaction', 'interaction', 'Interaction not checked', 'The rest frame has to be right first.');
    else {
      log('interaction');
      const r0 = await load({});
      if (r0.hung) throw new ToolError('hang');
      if (!r0.ok) throw new ToolError(`The figure loaded frozen but not live: ${r0.error}`);
      await s.seek(rest);
      await s.fig('(f.play(), true)');
      const hero = reachable[0];
      if (!info.heroes.length) skip('interaction.hover', 'interaction', 'Pointer checks skipped', 'There is no hero to point at.');
      else if (!hero) skip('interaction.hover', 'interaction', 'Pointer checks skipped', 'The hero cannot be reached or is too small; see the structure checks.');
      else {
        const id = hero.id;
        const st = (name) => `(window.__figure.inspect().states[${JSON.stringify(name)}] || 0)`;
        const probe = await s.page.eval(PROBE_HERO(id, W, H));
        let [hx, hy] = (probe.point || probes.get(id).point).map((v) => Math.round(v * 10) / 10);
        const clock = () => s.fig('f.t');
        let pointer = true;

        // hover
        await s.page.mouse.move(8, 8);
        await s.page.mouse.move(hx, hy, { steps: 6 });
        try {
          await s.page.waitFor(`${st(`hover:${id}`)} > 0.6`, { timeout: LIMITS.hoverMs * patience, what: 'the hover state' });
          const cur = await s.page.eval('getComputedStyle(window.__figure.canvas).cursor');
          if (cur !== 'pointer') add('interaction.hover', 'interaction', 'fail', 'The cursor does not change over the hero', `It is "${cur}" at (${hx}, ${hy}), expected "pointer".`, 'This is engine behaviour; do not set canvas styles from the figure.', { part: id });
          else add('interaction.hover', 'interaction', 'pass', `Hover reaches "${id}" at (${Math.round(hx)}, ${Math.round(hy)}) and the cursor becomes a pointer`);
        } catch (e) {
          if (!/Timed out/.test(e.message)) throw e;
          pointer = false;
          add('interaction.hover', 'interaction', 'fail', `Hovering "${id}" has no effect`, `A real pointer was moved to (${hx}, ${hy}), the most central reachable point of the hero, but its hover state never rose within ${LIMITS.hoverMs} ms.`, 'Another part probably covers the hero at that point once the figure is live, or the hero moves with the clock faster than a pointer can follow.', { part: id });
        }
        if (pointer) {
          await s.page.waitFor(`${st(`hover:${id}`)} > 0.97`, { timeout: 1200, what: 'the hover to settle' }).catch(() => {});
          await keep('hover', `hover ${id}`);
          const tH = await clock();
          const under = await s.page.eval(`window.__figure.pick(${hx}, ${hy})`);
          if (under !== id) {
            pointer = false;
            add('interaction.steady', 'interaction', 'fail', `The hero "${id}" moves out from under the pointer when it is hovered`, `The pointer rests at (${hx}, ${hy}), the most central point of the hero (about ${px((probe.clear || 0) * 2)} of hero around it). Once the hover response has played, the engine finds ${under ? `"${under}"` : 'no hero'} there, so the click that follows does nothing and the hover flickers.`,
              'Keep the hover response in place: a small lift, a glow or a slight grow. Save the move that travels (slide, swing, open) for the click, or make the hero a part that stays put.', { t: tH, part: id, measured: `${under || 'nothing'} under the pointer after hover`, expected: `"${id}"` });
          } else add('interaction.steady', 'interaction', 'pass', 'The hero stays under the pointer while hovered');

          // leave, then compare with a figure that was never touched
          await s.page.mouse.move(6, 6, { steps: 4 });
          let left = true;
          try { await s.page.waitFor(`${st(`hover:${id}`)} < 0.15`, { timeout: LIMITS.hoverMs * patience, what: 'hover to end' }); add('interaction.leave', 'interaction', 'pass', 'Leaving the hero ends the hover'); }
          catch (e) { if (!/Timed out/.test(e.message)) throw e; left = false; add('interaction.leave', 'interaction', 'fail', 'The hover state stays on after the pointer leaves', `The pointer moved to (6, 6) but hover:${id} did not fall within ${LIMITS.hoverMs} ms.`, 'Engine behaviour; report it.', { part: id }); }
          const tL = await clock();
          const tR = tL + LIMITS.settleSeconds;
          const aH = await shotAt(tH);
          const aR = await shotAt(tR);
          const statesAfter = (await s.inspect()).states;
          await s.page.eval(RESET);
          const bH = await shotAt(tH);
          const bR = await shotAt(tR);
          const statesBase = (await s.inspect()).states;
          const hoverPx = diffCount(aH, bH, 16);
          const stuckPx = diffCount(aR, bR, 16);
          if (left && stuckPx > LIMITS.stuckMaxPx) {
            const lingering = Object.keys(statesAfter).filter((k) => !/^(hover|press|clicks|on):/.test(k) && Math.abs(statesAfter[k] - (statesBase[k] || 0)) > 0.01);
            await keep('after-leave', 'after leave', aR);
            add('interaction.hover-clears', 'interaction', 'fail', 'The figure does not go back to rest after the pointer leaves', `The hero was hovered and left, with no click. ${LIMITS.settleSeconds} s later ${stuckPx} pixels still differ from a figure that was never touched (at most ${LIMITS.stuckMaxPx} allowed).${lingering.length ? ` State${lingering.length === 1 ? '' : 's'} still changed: ${lingering.map((k) => `${k} = ${statesAfter[k]}`).join(', ')}.` : ''}`,
              'Something set in on.hover is never undone. Add the matching on.leave (`leave(id, s) { s.set("name", 0); }`), or drop the state and use f.hover(id) in update(): it rises and falls by itself.', { t: tR, part: id, measured: `${stuckPx} px differ`, expected: `at most ${LIMITS.stuckMaxPx} px` });
          } else if (left) add('interaction.hover-clears', 'interaction', 'pass', 'After the pointer leaves, the figure returns to rest');

          // click
          let clickPx = 0;
          if (pointer) {
            // back to the rest moment, and find the hero again: a hero that moves with the clock is not where it was
            await s.seek(rest);
            const fresh = await s.page.eval(PROBE_HERO(id, W, H));
            if (fresh.point) [hx, hy] = fresh.point.map((v) => Math.round(v * 10) / 10);
            await s.page.mouse.move(hx, hy, { steps: 4 });
            await s.page.waitFor(`${st(`hover:${id}`)} > 0.6`, { timeout: LIMITS.hoverMs * patience, what: 'the hover state' }).catch(() => {});
            await s.page.mouse.click(hx, hy);
            try {
              await s.page.waitFor(`${st(`clicks:${id}`)} >= 1`, { timeout: LIMITS.hoverMs * patience, what: 'the click' });
              const tC = (await clock()) + 0.45;
              const aC = await shotAt(tC);
              await keep('click', `click ${id}`, aC);
              const after = await s.page.eval(SAMPLE([tC, tC + 0.6, tC + 1.5, tC + 3].map((t) => Math.round(t * 1000) / 1000)));
              drain();
              const thrown = after.find((x) => x.error);
              if (thrown) updateThrew(thrown.error, thrown.t);
              const cf = foldFaults(after, margin);
              if (cf.worst && !failed('frames.in-frame') && !failed('demo.in-frame')) {
                const d = describeFault(cf, margin, def.pad);
                add('interaction.in-frame', 'interaction', 'fail', `"${cf.worst.name}" ${d.cut ? 'leaves' : 'touches the edge of'} the frame after a click on "${id}"`, d.detail, d.fix, d.extra);
              }
              // can the visitor press it again? (a hero that hides itself on the first click leaves no way back)
              await s.seek(tC + 1.5);
              const again = await s.page.eval(PROBE_HERO(id, W, H));
              if (again.outside || checks.some((c) => /in-frame$/.test(c.id) && c.status === 'fail')) { /* it left the frame: the in-frame checks say so */ }
              else if (!again.point && !thrown) {
                const why = again.hidden ? 'it is hidden' : again.cover ? `it is covered by "${again.cover}"` : 'other parts cover it';
                add('interaction.again', 'interaction', 'fail', `After one click the hero "${id}" can no longer be reached`, `1.5 s after the click (${sec(tC + 1.5)}) ${why}: none of ${again.cells} sample points on it answers the pointer, so the visitor cannot press it a second time or undo what the click did.`,
                  'Keep the hero reachable in every state: let it travel less, move the covering part instead, or make the part that stays visible share the hero id (`.hero("same-id")`).', { t: tC + 1.5, part: id, measured: `0 of ${again.cells} points reachable`, expected: 'still clickable' });
              } else if (!thrown) add('interaction.again', 'interaction', 'pass', 'The hero can still be reached after a click');
              await s.page.eval(RESET);
              clickPx = diffCount(aC, await shotAt(tC), 16);
              add('interaction.click', 'interaction', 'pass', `A click on "${id}" is received`);
            } catch (e) {
              if (!/Timed out/.test(e.message)) throw e;
              pointer = false;
              add('interaction.click', 'interaction', 'fail', `Clicking "${id}" has no effect`, `A real click at (${hx}, ${hy}) did not raise the hero's click counter within ${LIMITS.hoverMs} ms.`, 'The hero probably moved away between press and release, or another part slid over it. Keep the hero under the pointer while it is pressed.', { part: id });
            }
          }
          if (pointer && !failed('structure.update')) {
            const most = Math.max(hoverPx, clickPx);
            if (most < LIMITS.responseMinPx) add('interaction.response', 'interaction', 'fail', 'The hero does not visibly answer hover or click', `Compared with the same moments of an untouched figure, hovering changed ${hoverPx} pixels and clicking changed ${clickPx} (at least ${LIMITS.responseMinPx} expected).${def.hasUpdate ? '' : ' The figure has no update(), and the built-in response is too small to see here.'}`,
              'In update(f), move, turn or reveal something using f.hover(id), f.press(id), f.on(id) or f.clicks(id), or a state changed in on.click.', { part: id, measured: `${most} px`, expected: `at least ${LIMITS.responseMinPx} px` });
            else add('interaction.response', 'interaction', 'pass', `The figure answers: hover changes ${hoverPx} px, click ${clickPx} px`);
          }
          await s.page.mouse.move(6, 6, { steps: 2 });
        }

        if (!failed('structure.update')) {
          // keyboard
          await s.page.eval('(window.__figure.canvas.focus(), true)');
          const first = info.heroes[0].id;
          const c0 = await s.page.eval(st(`clicks:${first}`));
          await s.page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
          await s.page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
          const c1 = await s.page.eval(st(`clicks:${first}`));
          if (c1 > c0) add('interaction.keyboard', 'interaction', 'pass', 'The hero can be pressed from the keyboard');
          else add('interaction.keyboard', 'interaction', 'warn', 'Enter on the focused figure did not press the hero', '', 'Engine behaviour; report it.');
          await s.page.eval('(window.__figure.canvas.blur(), true)');
        }
      }

      if (!failed('structure.update')) {
        // drag turns the camera, then it comes back
        await s.page.eval(RESET);
        await s.seek(rest);
        await s.fig('(f.play(), true)');
        const az0 = (await s.inspect()).camera.azimuth;
        const sx = Math.round(W * 0.08), sy = Math.round(H * 0.1);
        await s.page.mouse.move(sx, sy);
        await s.page.mouse.press();
        await s.page.mouse.move(sx + 140, sy + 20, { steps: 8 });
        const turned = await s.inspect();
        const az1 = turned.camera.azimuth;
        await keep('drag', 'dragged');
        await s.page.mouse.release();
        if (Math.abs(az1 - az0) < 4) add('interaction.drag', 'interaction', 'fail', 'Dragging does not turn the camera', `Azimuth went from ${az0} to ${az1}.`, 'Engine behaviour unless the figure was mounted with orbit off.');
        else {
          const df = foldFaults([{ t: turned.t, size: turned.size, parts: turned.parts }], margin);
          if (df.worst && !failed('frames.in-frame')) {
            const d = describeFault(df, margin, def.pad);
            add('interaction.drag', 'interaction', 'fail', `"${df.worst.name}" ${d.cut ? 'leaves' : 'touches the edge of'} the frame when the camera is turned`, `A drag turned the camera ${(az1 - az0).toFixed(0)} degrees. ${d.detail}`, 'A visitor can turn the camera about 38 degrees either way. Raise `fit.pad` so the turned view still fits.', d.extra);
          } else add('interaction.drag', 'interaction', 'pass', `Dragging turns the camera (${(az1 - az0).toFixed(0)} degrees) and the figure stays in frame`);
          const half = Math.abs(az1 - az0) / 2;
          try { await s.page.waitFor(`Math.abs(window.__figure.inspect().camera.azimuth - (${az0})) < ${half}`, { timeout: LIMITS.restoreMs * patience, interval: 80, what: 'the camera to ease back' }); add('interaction.restore', 'interaction', 'pass', 'The camera eases back towards rest'); }
          catch (e) { if (!/Timed out/.test(e.message)) throw e; add('interaction.restore', 'interaction', 'fail', 'The camera does not return to its rest view', `Still more than ${half.toFixed(0)} degrees away after ${LIMITS.restoreMs} ms.`, 'Engine behaviour; report it.'); }
        }

        // reduced motion: the final state at once
        await s.page.setMedia({ reducedMotion: true });
        const r2 = await load({ stage: 0 });
        if (r2.hung) throw new ToolError('hang');
        if (!r2.ok) add('interaction.reduced', 'interaction', 'fail', 'The figure fails with reduced motion', r2.error, 'It loads normally but not with prefers-reduced-motion; look for code that depends on the intro having played.');
        else {
          const inf = await s.inspect();
          const mm = measure(await shotAt(inf.introEnd), inf.plate, inf.accent);   // the frame a reduced-motion visitor meets first
          if (mm.ink < LIMITS.inkMin) add('interaction.reduced', 'interaction', 'fail', 'With reduced motion the figure starts blank', `Only ${(mm.ink * 100).toFixed(2)}% of the first frame (${sec(inf.introEnd)}, where the engine starts when the visitor asks for reduced motion) is drawn. People who ask for less motion must see the finished drawing at once.`, 'Do not gate visibility on f.t alone; the engine skips the intro for you, so let update() show the settled state when f.reduced is true.', { measured: `${(mm.ink * 100).toFixed(2)}% drawn`, expected: `at least ${(LIMITS.inkMin * 100).toFixed(1)}%` });
          else add('interaction.reduced', 'interaction', 'pass', 'Reduced motion shows the finished drawing at once');
        }
        await s.page.setMedia({});

        // a phone-sized viewport
        await s.page.setViewport(390, 520, 1);
        const r3 = await load({ t: rest });
        if (r3.hung) throw new ToolError('hang');
        if (r3.ok) {
          const inf = await s.inspect();
          const png = await s.shot();
          writeFileSync(join(out, 'phone.png'), png);
          const img = decodePng(png);
          // shown on the sheet in a cell of the usual size (made smaller first where that cell is smaller than a phone)
          const over = Math.max(img.width / W, img.height / H, 1), small = over > 1 ? shrink(img, over) : img;
          const pad = blank(W, H, [70, 70, 74]); blit(pad, small, Math.round((W - small.width) / 2), Math.round((H - small.height) / 2));
          frames.push({ name: 'phone', label: 'phone 390x520', img: pad });
          const mm = note('phone', img, inf);
          const scroll = await s.page.eval('document.documentElement.scrollWidth > document.documentElement.clientWidth');
          const pf = foldFaults([{ t: inf.t, size: inf.size, parts: inf.parts }], Math.min(390, 520) * LIMITS.marginShare);
          if (scroll) add('interaction.phone', 'interaction', 'fail', 'The page scrolls sideways at phone width', '', 'Engine behaviour; report it.');
          else if (mm.ink < LIMITS.inkMin) add('interaction.phone', 'interaction', 'fail', 'Blank at phone size', `Only ${(mm.ink * 100).toFixed(2)}% of a 390 x 520 frame is drawn.`, 'Lines thinner than a pixel disappear; check sizes against the whole figure.');
          else if (pf.worst && !failed('frames.in-frame')) {
            const d = describeFault(pf, Math.min(390, 520) * LIMITS.marginShare, def.pad);
            add('interaction.phone', 'interaction', 'fail', `"${pf.worst.name}" ${d.cut ? 'leaves' : 'touches the edge of'} a phone-sized frame (390 x 520)`, d.detail, d.fix, d.extra);
          } else add('interaction.phone', 'interaction', 'pass', 'Fits a phone-sized frame');
        }
        await s.page.setViewport(W, H, 1);
      }
    }

    // ---------------------------------------------------------------- last: was the judge left alone, is the console clean
    stage = 'load';
    drain();
    const tampered = await s.tampered().catch(() => []);
    if (tampered.length) add('load.integrity', 'load', 'fail', 'The figure replaced parts of the engine', `Changed: ${tampered.slice(0, 6).join(', ')}.\nThe verifier reads the figure through these, so the results above cannot be trusted.`, 'Remove the code that assigns to engine objects or their prototypes. A figure only calls the kit and the methods of its parts.');
    else add('load.integrity', 'load', 'pass', 'The engine was left alone');
    const known = checks.filter((c) => c.id === 'structure.update').map((c) => c.detail.split('\n')[0]);
    const errors = consoleErrors.filter((e) => !known.some((k) => k && e.includes(k)));
    if (errors.length) add('load.console', 'load', 'fail', 'Errors in the console', errors.slice(0, 4).join('\n'), 'Fix the first error; later ones usually follow from it.');
    else add('load.console', 'load', 'pass', 'No console errors');
  } catch (e) {
    const hang = /did not answer|Timed out|^hang$/.test(e.message || '');
    if (!hang) throw e instanceof ToolError ? e : new ToolError(`The verifier stopped during the ${stage} stage: ${e.message}\nThis is a problem with the tool or the browser, not with the figure. Run it again; if it repeats, run \`rasm doctor\` and report the message.`);
    add('load.hang', stage, 'fail', `The figure stopped answering during the ${stage} stage`, `${e.message === 'hang' ? 'A reload of the figure never finished.' : e.message}\nupdate(f) or an event handler is stuck in a loop that never ends, or one frame takes many seconds.`,
      'Look for a `while` or `for` loop in update() or in on.hover / on.click whose condition never becomes false at some time or state. Loops should run over fixed lists, not until a condition that depends on f.t.');
  } finally {
    await s.close();
  }
  return finish();
}

/** Lay the kept frames out as one labelled picture the agent can look at. */
export function contactSheet(frames, { cols = 4, cell = 450 } = {}) {
  const f0 = frames[0].img;
  const scale = f0.width / cell;
  const ch = Math.round(f0.height / scale);
  const n = frames.length;
  const c = Math.min(cols, n), rows = Math.ceil(n / c);
  const gap = 6;
  const sheet = blank(c * (cell + gap) + gap, rows * (ch + gap) + gap, [58, 58, 62]);
  frames.forEach((f, i) => {
    const small = shrink(f.img, scale);
    const x = gap + (i % c) * (cell + gap), y = gap + Math.floor(i / c) * (ch + gap);
    blit(sheet, small, x, y);
    label(sheet, f.label, x + 4, y + 4, { scale: 2 });
  });
  return encodePng(sheet);
}

/** Plain-text summary for the terminal. */
export function formatReport(report, { cwd = process.cwd() } = {}) {
  const mark = { pass: 'ok  ', warn: 'WARN', fail: 'FAIL', skip: 'skip' };
  const lines = [];
  // a figure that did not load has no id to show: its folder says which one it is
  lines.push(`rasm verify  ${report.figure || `${report.name ? report.name + ' ' : ''}(did not load)`}   ${report.result.toUpperCase()}   ${report.counts.pass} ok, ${report.counts.warn} warnings, ${report.counts.fail} failures${report.counts.skip ? `, ${report.counts.skip} skipped` : ''}   ${report.seconds}s`);
  if (report.frame && report.frame.from !== 'the default') lines.push(`Frame: ${report.frame.width} x ${report.frame.height} px (${report.frame.from})`);
  // One section per stage, in the order the stages run. (Some checks of the load stage are only known at the end
  // of the run, after every reload; they belong with the others, not in a second section at the bottom.)
  const order = ['lint', 'load', 'structure', 'frames', 'demo', 'audit', 'looks', 'interaction'];
  const rank = (c) => { const i = order.indexOf(c.stage); return i < 0 ? order.length : i; };
  const checks = report.checks.map((c, i) => [c, i]).sort((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1]).map((x) => x[0]);
  let stage = '';
  for (const c of checks) {
    if (c.stage !== stage) { stage = c.stage; lines.push(`\n[${stage}]`); }
    lines.push(`  ${mark[c.status]}  ${c.title}${c.status === 'fail' || c.status === 'warn' ? `   (${c.id})` : ''}`);
    if (c.status === 'fail' || c.status === 'warn' || c.status === 'skip') {
      if (c.detail) for (const l of c.detail.split('\n')) lines.push(`        ${l}`);
      if (c.fix) lines.push(`        Fix: ${c.fix}`);
    }
  }
  if (report.sheet) lines.push(`\nLook at the frames: ${relative(cwd, report.sheet) || report.sheet}`);
  else lines.push('');
  if (report.dir) lines.push(`Report: ${relative(cwd, join(report.dir, 'report.json'))}`);
  if (report.partial && report.partial.length) lines.push(`\nA partial run${report.result === 'pass' ? ': this pass is not a full verification' : ''}.\n${report.partial.map((p) => `  ${p}`).join('\n')}\nRun \`rasm verify\` without ${report.partial.length > 1 ? 'those options' : 'that option'} before you call the figure done.`);
  if (report.result === 'fail') lines.push('\nFix the failures above and run verify again. After three rounds without progress, stop and show the report to the person you are working for.');
  return lines.join('\n');
}

export { existsSync };
