// The verifier. It runs the real figure in a real browser, the way a visitor would meet it, and reports what it saw.
//
// Order: cheap checks first, so a broken file fails in milliseconds.
//   1 lint         read the source                      (no browser)
//   2 load         open it; console, network
//   3 structure    parts, hero, geometry health, cost
//   4 frames       freeze the clock at chosen times; measure pixels; is every part inside the frame?
//   5 looks        every style in light and dark
//   6 interaction  a real mouse: hover, click, leave, drag; keyboard; reduced motion; a phone-sized viewport
//
// Every finding carries: what was expected, what was measured, where (time, part), and how to fix it.
// The verifier never edits the figure, and the figure cannot change the verifier: the page is loaded with the
// skill's own engine and all pixel maths happens here, in Node.

import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { openSession, resolveFigure, ToolError } from './session.mjs';
import { decodePng, encodePng, blank, blit, shrink, label } from './png.mjs';
import { measure, diffCount } from './pixels.mjs';

export const VERIFIER_VERSION = '0.1.0';
export const ALL_STYLES = ['ink', 'spot', 'bits', 'duo', 'tint', 'block', 'xray', 'dots', 'sketch'];
const ACCENT_FILL_STYLES = ['spot', 'bits', 'duo', 'tint', 'block'];

// Limits. Kept in one place so they can be reviewed, and so a report can quote them.
export const LIMITS = {
  minParts: 3,                // fewer reads as a placeholder
  warnParts: 5,
  maxParts: 600,
  maxTriangles: 400000,
  maxSegments: 300000,
  frameMsWarn: 20,            // one frame at 900 x 675, device pixel ratio 1
  frameMsFail: 60,
  marginShare: 0.02,          // every part stays this far inside the frame (share of the shorter side)
  fillMin: 0.42, fillMax: 0.9, // how much of the frame the figure spans at rest
  inkMin: 0.004, inkMax: 0.7,  // share of pixels that differ from the plate at rest
  contrastMin: 0.2,           // strongest line tone against the plate
  accentMinPx: 30,            // pixels in the accent hue when the style fills the hero
  hoverMs: 2500, restoreMs: 6500,
  maxSourceBytes: 300000,
};

function lint(source) {
  const out = [];
  const add = (id, status, title, detail, fix) => out.push({ id, stage: 'lint', status, title, detail, fix });
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  if (!/export\s+default\b/.test(code)) add('lint.export', 'fail', 'The module has no default export', 'A figure is one module that ends in `export default { id, build(k) { ... } }`.', 'Add `export default { ... }` with the figure definition.');
  else add('lint.export', 'pass', 'Default export present');
  const imports = code.match(/^\s*import\s[^;]*;?|\bimport\s*\(/gm);
  if (imports) add('lint.imports', 'fail', 'The figure imports other modules', `Found: ${imports[0].trim().slice(0, 80)}. A figure must stand alone so it can be verified and embedded anywhere.`, 'Remove the imports. Everything a figure needs is on `k` (shapes, solids, k.THREE) and on `f` in update().');
  else add('lint.imports', 'pass', 'Self-contained (no imports)');
  const clock = code.match(/Math\.random\s*\(|Date\.now\s*\(|performance\.now\s*\(|new\s+Date\s*\(|requestAnimationFrame|setTimeout|setInterval/);
  if (clock) add('lint.determinism', 'fail', `Uses ${clock[0].replace(/\s*\($/, '')}`, 'A figure must draw the same frame for the same time, or it cannot be captured or verified.', 'Use the clock `f.t` in update(), `f.ramp` / `f.pulse` for timed moves, states for springs, and a fixed seed for any "random" numbers (a small hash of an index).');
  else add('lint.determinism', 'pass', 'No wall clock or randomness');
  const net = code.match(/\bfetch\s*\(|XMLHttpRequest|WebSocket|https?:\/\/[^\s'"`)]+/);
  if (net) add('lint.network', 'fail', `Reaches outside: ${net[0].slice(0, 60)}`, 'Figures are drawn in code. They load no images, fonts, models or scripts from anywhere.', 'Build the object from shapes and solids. To use a model file, convert it to positions and indices and pass those to k.mesh().');
  else add('lint.network', 'pass', 'No network use');
  const dom = code.match(/\bdocument\.|\bwindow\.|\blocalStorage\b|\binnerHTML\b/);
  if (dom) add('lint.dom', 'fail', `Touches the page: ${dom[0]}`, 'A figure only describes parts and motion. The engine owns the canvas and the page.', 'Remove page access. For page behaviour listen to the `rasm:click` event on the container, outside the figure.');
  else add('lint.dom', 'pass', 'Does not touch the page');
  if (source.length > LIMITS.maxSourceBytes) add('lint.size', 'warn', `Source is ${(source.length / 1024).toFixed(0)} KB`, `Over ${LIMITS.maxSourceBytes / 1000} KB usually means pasted coordinate data.`, 'Generate repeated geometry with loops instead of long literal lists.');
  return out;
}

const px = (v) => `${Math.round(v)} px`;

/**
 * @param {string} target  figure folder or file
 * @param {{ out?: string, styles?: string[], quick?: boolean, width?: number, height?: number, log?: (s:string)=>void }} opts
 * @returns {Promise<object>} the report (also written to <out>/report.json, with <out>/sheet.png and a stamp next to the figure)
 */
export async function verify(target, opts = {}) {
  const t0 = Date.now();
  const fig = resolveFigure(target);
  const out = opts.out || join(fig.dir, '.rasm', 'verify');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const W = opts.width || 900, H = opts.height || 675;
  const log = opts.log || (() => {});
  const source = readFileSync(fig.file, 'utf8');
  const checks = [];
  const frames = []; // { name, label, png }
  const add = (id, stage, status, title, detail, fix, extra = {}) => { checks.push({ id, stage, status, title, detail: detail || '', fix: fix || '', ...extra }); return status; };
  const report = {
    figure: null, file: fig.file, verifier: VERIFIER_VERSION, engine: null, when: new Date().toISOString(),
    result: 'fail', counts: {}, checks, sheet: null, limits: LIMITS, seconds: 0,
  };
  const finish = () => {
    report.counts = { pass: 0, warn: 0, fail: 0, skip: 0 };
    for (const c of checks) report.counts[c.status]++;
    report.result = report.counts.fail ? 'fail' : 'pass';
    report.seconds = Math.round((Date.now() - t0) / 100) / 10;
    if (frames.length) { report.sheet = join(out, 'sheet.png'); writeFileSync(report.sheet, contactSheet(frames)); }
    writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2));
    const stamp = {
      figure: report.figure, source: 'sha256:' + createHash('sha256').update(source).digest('hex'), verifier: VERIFIER_VERSION,
      engine: report.engine, when: report.when, result: report.result, counts: report.counts,
      failed: checks.filter((c) => c.status === 'fail').map((c) => c.id), warned: checks.filter((c) => c.status === 'warn').map((c) => c.id),
      skipped: checks.filter((c) => c.status === 'skip').map((c) => c.id),
    };
    writeFileSync(join(fig.dir, 'rasm.verify.json'), JSON.stringify(stamp, null, 2) + '\n');
    return report;
  };
  const keep = async (s, name, text) => {
    const png = await s.shot();
    writeFileSync(join(out, name + '.png'), png);
    const img = decodePng(png);
    frames.push({ name, label: text, img });
    return img;
  };

  // ---------------------------------------------------------------- 1 lint
  log('lint');
  const linted = lint(source);
  checks.push(...linted);
  if (linted.some((c) => c.status === 'fail' && (c.id === 'lint.export'))) return finish();

  // ---------------------------------------------------------------- 2 load
  log('load');
  let s;
  try { s = await openSession(fig.file, { width: W, height: H, dpr: 1 }); } catch (e) { if (e instanceof ToolError) throw e; throw new ToolError(e.message); }
  try {
    const loaded = await s.load({ t: 0 });
    if (!loaded.ok) {
      add('load.ready', 'load', 'fail', 'The figure did not load', `${loaded.error || 'Unknown error.'}${loaded.errors.length ? '\nConsole: ' + loaded.errors.slice(0, 3).join(' | ') : ''}`,
        'Read the message: it names the call that failed. Fix that line in figure.js and run verify again.');
      return finish();
    }
    add('load.ready', 'load', 'pass', 'Loaded');
    const outside = loaded.requests.filter((u) => !u.startsWith(s.server.url) && !u.startsWith('data:') && !u.startsWith('blob:'));
    if (outside.length) add('load.network', 'load', 'fail', 'The page asked for something on another host', outside.slice(0, 3).join(', '), 'Figures must not load anything from the network.');
    if (loaded.failed.length) add('load.requests', 'load', 'fail', 'A request failed', loaded.failed.slice(0, 3).join(' | '), 'A file the figure refers to is missing.');
    let info = await s.inspect();
    report.figure = info.id; report.engine = info.version;
    const def = await s.fig('({ demo: (f.def.demo || []).map((d) => ({ at: d.at, click: d.click || null, hover: d.hover || null, leave: !!d.leave })), intro: typeof f.def.intro === "string" ? f.def.intro : (f.def.intro && f.def.intro.type) || "assemble", style: f.styleName, hasUpdate: !!f.def.update })');
    const rest = Math.max(info.introEnd + 1.5, 2);

    // ---------------------------------------------------------------- 3 structure
    log('structure');
    await s.seek(rest);
    info = await s.inspect();
    if (info.error) add('structure.update', 'structure', 'fail', 'update() threw an error', info.error, 'Fix the error in update(f). It runs every frame and must not throw.');
    const n = info.totals.parts;
    if (n < LIMITS.minParts) add('structure.parts', 'structure', 'fail', `Only ${n} part${n === 1 ? '' : 's'}`, `A figure needs at least ${LIMITS.minParts} parts to read as a specific object; most use 8 to 20.`, 'Add the parts that make the silhouette specific: a handle, feet, a spout, a hinge.');
    else if (n < LIMITS.warnParts) add('structure.parts', 'structure', 'warn', `${n} parts`, 'This few usually reads as a placeholder.', 'Add secondary parts and quiet surface marks.');
    else if (n > LIMITS.maxParts) add('structure.parts', 'structure', 'fail', `${n} parts`, `More than ${LIMITS.maxParts} parts is too heavy for a web page.`, 'Merge repeated detail into one part or remove it.');
    else add('structure.parts', 'structure', 'pass', `${n} parts, ${info.totals.triangles} triangles, ${info.totals.segments} line segments`);
    if (info.totals.triangles > LIMITS.maxTriangles || info.totals.segments > LIMITS.maxSegments) add('structure.weight', 'structure', 'fail', 'Too much geometry', `${info.totals.triangles} triangles and ${info.totals.segments} segments (limits ${LIMITS.maxTriangles} and ${LIMITS.maxSegments}).`, 'Lower the `seg` option of round parts, or simplify.');

    if (!info.heroes.length) add('structure.hero', 'structure', 'fail', 'No hero part', 'Every figure has one hero: the part that carries the message, takes the accent and answers the pointer.', 'Call .hero() on that part: `k.box(...).name("lid").hero()`.');
    else if (info.heroes.length > 3) add('structure.hero', 'structure', 'warn', `${info.heroes.length} different heroes`, 'More than one hero splits attention.', 'Give parts that work as one family the same hero id, or keep a single hero.');
    else add('structure.hero', 'structure', 'pass', `Hero: ${info.heroes.map((h) => h.id).join(', ')}`);
    for (const h of info.heroes) {
      if (!h.point) add(`structure.hero-visible:${h.id}`, 'structure', 'fail', `The hero "${h.id}" cannot be reached by the pointer`, 'At rest it is completely covered by other parts (or outside the frame), so nobody can hover or click it.', 'Move it where the camera sees it, or turn the object so the hero faces front-right.');
    }
    const broken = info.parts.filter((p) => p.kind === 'solid' && p.triangles === 0);
    if (broken.length) add('structure.empty', 'structure', 'fail', 'A solid has no faces', broken.map((p) => p.name).join(', '), 'Check its sizes.');
    const open = info.parts.filter((p) => p.kind === 'solid' && p.open > 0 && p.triangles > 2);
    if (open.length) add('structure.open', 'structure', 'warn', `${open.length} solid${open.length === 1 ? ' has' : 's have'} open edges`, `${open.slice(0, 5).map((p) => `${p.name} (${p.open})`).join(', ')}. An open surface shows its inside and its border is drawn as an outline.`, 'Fine for flat faces and shells. For a solid, close the mesh (cap the ends).');
    const unnamedHero = info.parts.filter((p) => p.hero && p.name.startsWith('#'));
    if (unnamedHero.length) add('structure.names', 'structure', 'warn', 'A hero part has no name', '', 'Name hero parts so reports can point at them: .name("lid").hero()');

    // cost of a frame, measured on a few real frames
    const ms = await s.fig('(() => { const t0 = performance.now(); for (let i = 0; i < 12; i++) f.frame(f.t); f.pipe.gl.getContext().finish(); return (performance.now() - t0) / 12; })()');
    if (ms > LIMITS.frameMsFail) add('structure.speed', 'structure', 'fail', `A frame takes ${ms.toFixed(1)} ms`, `Over ${LIMITS.frameMsFail} ms at ${W} x ${H} cannot animate smoothly.`, 'Reduce parts, segments or `seg` on round solids.');
    else if (ms > LIMITS.frameMsWarn) add('structure.speed', 'structure', 'warn', `A frame takes ${ms.toFixed(1)} ms`, `Over ${LIMITS.frameMsWarn} ms may drop frames on slower machines.`, 'Reduce parts or segments if this figure will sit beside others.');
    else add('structure.speed', 'structure', 'pass', `A frame takes ${ms.toFixed(1)} ms`);

    // ---------------------------------------------------------------- 4 frames
    log('frames');
    const marginMin = Math.min(W, H) * LIMITS.marginShare;
    const inFrame = (inf, where) => {
      const bad = [];
      for (const p of inf.parts) {
        if (!p.visible || p.alpha < 0.05 || p.box.length !== 4) continue;
        const over = { left: -p.box[0], top: -p.box[1], right: p.box[2] - inf.size.width, bottom: p.box[3] - inf.size.height };
        const worst = Object.entries(over).sort((a, b) => b[1] - a[1])[0];
        if (worst[1] > -marginMin) bad.push({ name: p.name, edge: worst[0], by: worst[1] + marginMin });
      }
      if (!bad.length) return true;
      bad.sort((a, b) => b.by - a.by);
      const b0 = bad[0];
      const outside = b0.by > marginMin;
      add(`frames.in-frame:${where}`, 'frames', 'fail', `"${b0.name}" ${outside ? 'leaves' : 'touches the edge of'} the frame at ${where}`,
        `It passes the ${b0.edge} edge's safe margin by ${px(b0.by)}${bad.length > 1 ? ` (${bad.length} parts in all: ${bad.slice(0, 4).map((x) => x.name).join(', ')})` : ''}. The frame is fitted to the rest pose, so a part that travels beyond it is cut off.`,
        'Add the far point of the move to the figure: `fit: { include: [[x, y, z]] }`, or raise `fit.pad` (default 0.14), or make the move smaller.', { t: inf.t });
      return false;
    };

    const times = [];
    if (def.intro !== 'none' && info.introEnd > 0) times.push([0, 'start'], [info.introEnd * 0.5, 'intro'], [info.introEnd, 'landed']);
    times.push([rest, 'rest']);
    let allIn = true;
    let restImg = null, restInfo = null, introImg = null;
    for (const [t, name] of times) {
      await s.seek(t);
      const inf = await s.inspect();
      const img = await keep(s, `t-${name}`, `${name} t=${t.toFixed(2)}`);
      if (!inFrame(inf, `t=${t.toFixed(2)}s (${name})`)) allIn = false;
      if (name === 'rest') { restImg = img; restInfo = inf; }
      if (name === 'intro') introImg = img;
    }
    // sample the whole timeline for parts that leave the frame between the key moments
    for (let t = 0.1; t < Math.min(info.duration, 12) && allIn; t += 0.2) {
      await s.seek(t);
      if (!inFrame(await s.inspect(), `t=${t.toFixed(2)}s`)) allIn = false;
    }
    if (allIn) add('frames.in-frame', 'frames', 'pass', 'Every part stays inside the frame for the whole timeline');

    const m = measure(restImg, restInfo.plate, restInfo.accent);
    if (m.ink < LIMITS.inkMin) add('frames.blank', 'frames', 'fail', 'The rest frame is blank', `Only ${(m.ink * 100).toFixed(2)}% of the pixels differ from the background.`, 'Check that parts are not hidden (alpha 0), not see-through only (ghost), and that sizes are not tiny compared with their positions.');
    else if (m.ink > LIMITS.inkMax) add('frames.blank', 'frames', 'fail', 'The frame is flooded', `${(m.ink * 100).toFixed(0)}% of the pixels differ from the background.`, 'A part probably has a huge fill or the camera sits inside the object.');
    else add('frames.blank', 'frames', 'pass', `Drawing covers ${(m.ink * 100).toFixed(1)}% of the frame`);
    if (m.contrast < LIMITS.contrastMin) add('frames.contrast', 'frames', 'fail', 'The lines are too faint to read', `Strongest tone is ${(m.contrast * 100).toFixed(0)}% away from the background; at least ${LIMITS.contrastMin * 100}% is needed.`, 'Do not force every part to the `guide` or `detail` tone. Leave tones to the style.');
    else add('frames.contrast', 'frames', 'pass', `Line contrast ${(m.contrast * 100).toFixed(0)}%`);

    const fill = restInfo.frame ? restInfo.frame.fill : 0;
    if (fill < LIMITS.fillMin) add('frames.fill', 'frames', 'warn', `The figure spans only ${(fill * 100).toFixed(0)}% of the frame`, 'It will look small and lost.', 'Remove far-away `fit.include` points, lower `fit.pad`, or set `camera.zoom` above 1.');
    else if (fill > LIMITS.fillMax) add('frames.fill', 'frames', 'warn', `The figure spans ${(fill * 100).toFixed(0)}% of the frame`, 'There is no room for the hero to move or the camera to turn.', 'Raise `fit.pad` or set `camera.zoom` below 1.');
    else add('frames.fill', 'frames', 'pass', `The figure spans ${(fill * 100).toFixed(0)}% of the frame`);

    if (ACCENT_FILL_STYLES.includes(restInfo.style) && restInfo.heroes.length) {
      if (m.accent < LIMITS.accentMinPx) add('frames.accent', 'frames', 'fail', 'The accent colour is not visible at rest', `Found ${m.accent} pixels in the accent hue (${restInfo.accent}); expected at least ${LIMITS.accentMinPx}.`, 'The hero is hidden, too small, or painted over with fillWith(). Make the hero at least about 4% of the figure wide and leave its fill to the style.');
      else add('frames.accent', 'frames', 'pass', `Accent visible (${m.accent} px)`);
    }

    if (introImg) {
      const moved = diffCount(introImg, restImg, 12);
      if (moved < 40) add('frames.intro', 'frames', 'warn', 'The intro looks the same as the rest pose', `Only ${moved} pixels differ half-way through the intro.`, 'Either set intro: "none" or check that parts were given sensible intro settings.');
      else add('frames.intro', 'frames', 'pass', 'The intro animates');
    }

    // determinism: the same time must give the same pixels, whatever was shown in between
    {
      const tA = info.introEnd > 0 ? info.introEnd * 0.5 : rest;
      await s.seek(tA); const a = decodePng(await s.shot());
      await s.seek(rest + 1.37); await s.seek(0.03);
      await s.seek(tA); const b = decodePng(await s.shot());
      const d = diffCount(a, b, 0);
      if (d > 0) add('frames.deterministic', 'frames', 'fail', 'The same moment drew two different pictures', `${d} pixels differ between two renders of t=${tA.toFixed(2)}s.`, 'Something depends on more than the clock: a variable changed inside update(), a counter, or state kept between frames. Derive everything from `f.t` and `f.s`.');
      else add('frames.deterministic', 'frames', 'pass', 'Deterministic: the same time gives the same pixels');
    }

    // the scripted demo
    if (def.demo.length) {
      log('demo');
      const r = await s.load({ demo: 1, t: 0 });
      if (!r.ok) add('demo.load', 'frames', 'fail', 'The demo script is invalid', r.error, 'Each step is { at: seconds, hover | click: "heroId" } or { at, leave: true }.');
      else {
        const clicks = def.demo.filter((d) => d.click);
        const marks = [...new Set([...(clicks.length ? [clicks[0].at + 0.08, clicks[0].at + 0.5] : []), ...(clicks.length > 1 ? [clicks[clicks.length - 1].at + 0.6] : []), def.demo[0].at + 0.3])].sort((a, b) => a - b).slice(0, 4);
        let changed = 0; let ok = true;
        await s.seek(rest); const base = decodePng(await s.shot());
        for (const t of marks) {
          await s.seek(t);
          const inf = await s.inspect();
          const img = await keep(s, `demo-${t.toFixed(2)}`, `demo t=${t.toFixed(2)}`);
          if (!inFrame(inf, `demo t=${t.toFixed(2)}s`)) ok = false;
          changed = Math.max(changed, diffCount(img, base, 16));
        }
        for (let t = def.demo[0].at; t < Math.min(info.duration, def.demo[def.demo.length - 1].at + 2) && ok; t += 0.15) {
          await s.seek(t);
          if (!inFrame(await s.inspect(), `demo t=${t.toFixed(2)}s`)) ok = false;
        }
        if (ok) add('demo.in-frame', 'frames', 'pass', 'Every part stays inside the frame during the demo');
        if (changed < 60) add('demo.effect', 'frames', 'fail', 'The demo changes nothing on screen', `At most ${changed} pixels differ from the rest pose after the scripted clicks.`, 'Make the hero answer: in update(f) move or reveal something with f.hover(id), f.press(id), f.on(id), f.clicks(id) or your own state.');
        else add('demo.effect', 'frames', 'pass', 'The demo visibly changes the figure');
      }
    } else add('demo.present', 'frames', 'warn', 'No demo script', 'Without `demo` a video or a recorded loop shows nothing happening.', 'Add demo: [{ at: 2, hover: "id" }, { at: 2.6, click: "id" }, { at: 4.5, leave: true }].');

    // ---------------------------------------------------------------- 5 looks
    log('looks');
    const styles = opts.styles || ALL_STYLES;
    const lookFail = [];
    for (const style of styles) {
      for (const theme of ['light', 'dark']) {
        const r = await s.load({ style, theme, t: rest });
        if (!r.ok || r.errors.length) { lookFail.push(`${style}/${theme}: ${r.error || r.errors[0]}`); continue; }
        const inf = await s.inspect();
        const img = await keep(s, `look-${style}-${theme}`, `${style} ${theme}`);
        const mm = measure(img, inf.plate, inf.accent);
        if (mm.ink < LIMITS.inkMin) lookFail.push(`${style}/${theme}: blank (${(mm.ink * 100).toFixed(2)}% drawn)`);
        else if (mm.contrast < LIMITS.contrastMin && style !== 'block') lookFail.push(`${style}/${theme}: lines too faint (${(mm.contrast * 100).toFixed(0)}%)`);
        else if (ACCENT_FILL_STYLES.includes(style) && inf.heroes.length && mm.accent < LIMITS.accentMinPx) lookFail.push(`${style}/${theme}: accent not visible (${mm.accent} px)`);
      }
    }
    if (lookFail.length) add('looks.all', 'looks', 'fail', `${lookFail.length} style and theme combination${lookFail.length === 1 ? '' : 's'} failed`, lookFail.join('\n'), 'A figure must hold up in every style. Usual causes: fillWith("#...") colours that vanish on one theme, or tones forced on every part.');
    else add('looks.all', 'looks', 'pass', `Renders in ${styles.length} styles, light and dark`);

    // ---------------------------------------------------------------- 6 interaction
    if (opts.quick) add('interaction', 'interaction', 'skip', 'Interaction checks skipped (--quick)');
    else if (!restInfo.heroes.length) add('interaction', 'interaction', 'skip', 'No hero to interact with');
    else {
      log('interaction');
      await s.load({});
      await s.seek(rest);
      await s.fig('(f.play(), true)');
      const hero = restInfo.heroes.find((h) => h.point);
      if (hero) {
        const id = hero.id;
        const st = (name) => `(window.__figure.inspect().states[${JSON.stringify(name)}] || 0)`;
        const before = decodePng(await s.shot());
        await s.page.mouse.move(8, 8);
        await s.page.mouse.move(hero.point[0], hero.point[1], { steps: 6 });
        try {
          await s.page.waitFor(`${st(`hover:${id}`)} > 0.6`, { timeout: LIMITS.hoverMs, what: 'the hover state' });
          const cur = await s.page.eval('getComputedStyle(window.__figure.canvas).cursor');
          if (cur !== 'pointer') add('interaction.cursor', 'interaction', 'fail', 'The cursor does not change over the hero', `It is "${cur}", expected "pointer".`, 'This is engine behaviour; do not set canvas styles from the figure.');
          else add('interaction.hover', 'interaction', 'pass', `Hover reaches "${id}" and the cursor becomes a pointer`);
        } catch { add('interaction.hover', 'interaction', 'fail', `Hovering "${id}" has no effect`, `The pointer was moved to (${hero.point.join(', ')}) but the hover state never rose.`, 'Another part probably covers the hero at that point.'); }
        const hovered = await keep(s, 'hover', `hover ${id}`);
        await s.page.mouse.click(hero.point[0], hero.point[1]);
        try {
          await s.page.waitFor(`${st(`clicks:${id}`)} >= 1`, { timeout: LIMITS.hoverMs, what: 'the click' });
          await s.page.waitFor(`${st(`press:${id}`)} < 0.2`, { timeout: LIMITS.hoverMs, what: 'the press to release' }).catch(() => {});
          await new Promise((r) => setTimeout(r, 450));
          const clicked = await keep(s, 'click', `click ${id}`);
          const d1 = diffCount(hovered, before, 16), d2 = diffCount(clicked, before, 16);
          if (Math.max(d1, d2) < 40) add('interaction.response', 'interaction', 'fail', 'The hero does not visibly answer hover or click', `Only ${Math.max(d1, d2)} pixels changed.`, 'In update(f), move, turn or reveal something using f.hover(id), f.press(id), f.on(id) or f.clicks(id).');
          else add('interaction.click', 'interaction', 'pass', 'Click is received and the figure answers');
        } catch { add('interaction.click', 'interaction', 'fail', `Clicking "${id}" has no effect`, 'The click counter did not change.', 'Check that the hero is not covered at the point of the click.'); }
        await s.page.mouse.move(6, 6, { steps: 4 });
        try { await s.page.waitFor(`${st(`hover:${id}`)} < 0.15`, { timeout: LIMITS.hoverMs, what: 'hover to end' }); add('interaction.leave', 'interaction', 'pass', 'Leaving the hero ends the hover'); }
        catch { add('interaction.leave', 'interaction', 'fail', 'The hover state stays on after the pointer leaves', '', 'Do not set hover states yourself without clearing them in on.leave.'); }

        // keyboard
        await s.page.eval('(window.__figure.canvas.focus(), true)');
        const c0 = await s.page.eval(st(`clicks:${[...restInfo.heroes][0].id}`));
        await s.page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        await s.page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        const c1 = await s.page.eval(st(`clicks:${[...restInfo.heroes][0].id}`));
        if (c1 > c0) add('interaction.keyboard', 'interaction', 'pass', 'The hero can be pressed from the keyboard');
        else add('interaction.keyboard', 'interaction', 'warn', 'Enter on the focused figure did not press the hero', '', 'Engine behaviour; report it.');
        await s.page.eval('(window.__figure.canvas.blur(), true)');

        // drag turns the camera, then it comes back
        const az0 = (await s.inspect()).camera.azimuth;
        const sx = Math.round(W * 0.08), sy = Math.round(H * 0.1);
        await s.page.mouse.move(sx, sy);
        await s.page.mouse.press();
        await s.page.mouse.move(sx + 140, sy + 20, { steps: 8 });
        const az1 = (await s.inspect()).camera.azimuth;
        await keep(s, 'drag', 'dragged');
        const turnedInfo = await s.inspect();
        await s.page.mouse.release();
        if (Math.abs(az1 - az0) < 4) add('interaction.drag', 'interaction', 'fail', 'Dragging does not turn the camera', `Azimuth went from ${az0} to ${az1}.`, 'Engine behaviour unless the figure was mounted with orbit off.');
        else {
          inFrame(turnedInfo, 'the turned view') && add('interaction.drag', 'interaction', 'pass', `Dragging turns the camera (${(az1 - az0).toFixed(0)} degrees) and the figure stays in frame`);
          try { await s.page.waitFor(`Math.abs(window.__figure.inspect().camera.azimuth - (${az0})) < 0.6`, { timeout: LIMITS.restoreMs, interval: 120, what: 'the camera to ease back' }); add('interaction.restore', 'interaction', 'pass', 'The camera eases back to rest'); }
          catch { add('interaction.restore', 'interaction', 'fail', 'The camera does not return to its rest view', '', 'Engine behaviour; report it.'); }
        }
      }

      // reduced motion: the final state at once
      const s2 = await openSession(fig.file, { width: W, height: H, dpr: 1, reducedMotion: true });
      try {
        const r = await s2.load({});
        const inf = r.ok ? await s2.inspect() : null;
        const hiddenParts = inf ? inf.parts.filter((p) => p.alpha < 0.99 && !p.name.startsWith('#')) : [];
        if (!r.ok) add('interaction.reduced', 'interaction', 'fail', 'The figure fails with reduced motion', r.error, '');
        else {
          const img = decodePng(await s2.shot());
          const mm = measure(img, inf.plate, inf.accent);
          if (mm.ink < LIMITS.inkMin) add('interaction.reduced', 'interaction', 'fail', 'With reduced motion the figure starts blank', 'People who ask for less motion must see the finished drawing at once.', 'Do not gate visibility on f.t alone; the engine skips the intro for you, so let update() show the settled state when f.reduced is true.');
          else add('interaction.reduced', 'interaction', 'pass', `Reduced motion shows the finished drawing at once${hiddenParts.length ? ` (${hiddenParts.length} named parts start hidden)` : ''}`);
        }
      } finally { await s2.close(); }

      // a phone-sized viewport
      await s.page.setViewport(390, 520, 1);
      const r3 = await s.load({ t: rest });
      if (r3.ok) {
        const inf = await s.inspect();
        const png = await s.shot();
        writeFileSync(join(out, 'phone.png'), png);
        const img = decodePng(png);
        const pad = blank(W, H, [70, 70, 74]); blit(pad, img, Math.round((W - img.width) / 2), Math.round((H - img.height) / 2));
        frames.push({ name: 'phone', label: 'phone 390x520', img: pad });
        const mm = measure(img, inf.plate, inf.accent);
        const scroll = await s.page.eval('document.documentElement.scrollWidth > document.documentElement.clientWidth');
        if (scroll) add('interaction.phone', 'interaction', 'fail', 'The page scrolls sideways at phone width', '', 'Engine behaviour; report it.');
        else if (mm.ink < LIMITS.inkMin) add('interaction.phone', 'interaction', 'fail', 'Blank at phone size', '', '');
        else if (inFrame(inf, 'phone size (390 x 520)')) add('interaction.phone', 'interaction', 'pass', 'Fits a phone-sized frame');
      }
      await s.page.setViewport(W, H, 1);
    }

    const late = s.page.errors.filter((e) => !/favicon/.test(e));
    if (late.length) add('load.console', 'load', 'fail', 'Errors in the console', [...new Set(late)].slice(0, 4).join('\n'), 'Fix the first error; later ones usually follow from it.');
    else add('load.console', 'load', 'pass', 'No console errors');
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
  lines.push(`rasm verify  ${report.figure || '(not loaded)'}   ${report.result.toUpperCase()}   ${report.counts.pass} ok, ${report.counts.warn} warnings, ${report.counts.fail} failures   ${report.seconds}s`);
  let stage = '';
  for (const c of report.checks) {
    if (c.stage !== stage) { stage = c.stage; lines.push(`\n[${stage}]`); }
    lines.push(`  ${mark[c.status]}  ${c.title}`);
    if (c.status === 'fail' || c.status === 'warn') {
      if (c.detail) for (const l of c.detail.split('\n')) lines.push(`        ${l}`);
      if (c.fix) lines.push(`        Fix: ${c.fix}`);
    }
  }
  if (report.sheet) lines.push(`\nLook at the frames: ${relative(cwd, report.sheet) || report.sheet}`);
  lines.push(`Report: ${relative(cwd, join(report.sheet ? join(report.sheet, '..') : '.', 'report.json'))}`);
  if (report.result === 'fail') lines.push('\nFix the failures above and run verify again. After three rounds without progress, stop and show the report to the person you are working for.');
  return lines.join('\n');
}

export { existsSync };
