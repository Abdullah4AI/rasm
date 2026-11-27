#!/usr/bin/env node
// rasm: the command-line side of the skill. No dependencies: Node 22+ and any installed Chromium-family browser.
//
//   rasm new <dir> [--id name] [--style bits]      start a figure from the template (figure.js + index.html + engine)
//   rasm verify <dir>  [--quick] [--styles a,b]    run every check; writes <dir>/.rasm/verify/{report.json,sheet.png}
//   rasm shot <dir> -o out.png [--t 3] [--style spot] [--theme dark] [--size 1600x1200] [--dpr 2] [--demo] [--transparent]
//   rasm sheet <dir> -o sheet.png [--styles all] [--themes light,dark] [--t 3]
//   rasm video <dir> -o out.mp4 [--size 1080x1920] [--fps 30] [--duration 8] [--style bits] [--theme dark]
//   rasm serve <dir> [--port 5391]                 serve the figure's own index.html for a live look
//   rasm doctor                                    check Node, the browser, WebGL and ffmpeg

import { existsSync, mkdirSync, writeFileSync, readFileSync, cpSync, rmSync, readdirSync } from 'node:fs';
import { join, resolve, dirname, basename, relative } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { openSession, resolveFigure, ToolError, SKILL_DIR, ENGINE_DIR } from './lib/session.mjs';
import { verify, formatReport, contactSheet, ALL_STYLES } from './lib/verify.mjs';
import { decodePng } from './lib/png.mjs';
import { findChrome, launch } from './lib/cdp.mjs';
import { serve } from './lib/serve.mjs';

function parse(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-o') opt.out = argv[++i];
    else if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      if (v !== undefined) opt[k] = v;
      else if (i + 1 < argv.length && !argv[i + 1].startsWith('-')) opt[k] = argv[++i];
      else opt[k] = true;
    } else pos.push(a);
  }
  return { pos, opt };
}

const size = (s, d) => { const m = /^(\d+)x(\d+)$/.exec(String(s || '')); return m ? [+m[1], +m[2]] : d; };
const list = (s, all) => (!s || s === true ? null : s === 'all' ? all : String(s).split(',').map((x) => x.trim()).filter(Boolean));
const say = (s) => process.stdout.write(s + '\n');

const HELP = readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 12).map((l) => l.replace(/^\/\/ ?/, '')).join('\n');

async function cmdVerify({ pos, opt }) {
  const report = await verify(pos[0] || '.', {
    out: opt.out, quick: !!opt.quick, styles: list(opt.styles, ALL_STYLES) || undefined,
    log: opt.verbose ? (s) => process.stderr.write(`  .. ${s}\n`) : undefined,
  });
  say(opt.json ? JSON.stringify(report, null, 2) : formatReport(report));
  return report.result === 'pass' ? 0 : 1;
}

async function cmdShot({ pos, opt }) {
  if (!opt.out) throw new ToolError('shot needs an output file: rasm shot <dir> -o out.png');
  const [w, h] = size(opt.size, [1200, 900]);
  const s = await openSession(pos[0] || '.', { width: w, height: h, dpr: parseFloat(opt.dpr) || 2 });
  try {
    const r = await s.load({ style: opt.style, theme: opt.theme, accent: opt.accent, demo: opt.demo, stage: opt.stage, transparent: opt.transparent, t: opt.t ?? 0 });
    if (!r.ok) throw new ToolError(`The figure did not load: ${r.error}`);
    if (opt.t === undefined) { const info = await s.inspect(); await s.seek(info.introEnd + 1.5); }
    mkdirSync(dirname(resolve(opt.out)), { recursive: true });
    writeFileSync(opt.out, await s.shot({ transparent: !!opt.transparent }));
    if (r.errors.length) say('Console errors:\n  ' + r.errors.join('\n  '));
    say(`Wrote ${opt.out} (${w * (parseFloat(opt.dpr) || 2)} x ${h * (parseFloat(opt.dpr) || 2)} px)`);
  } finally { await s.close(); }
  return 0;
}

async function cmdSheet({ pos, opt }) {
  if (!opt.out) throw new ToolError('sheet needs an output file: rasm sheet <dir> -o sheet.png');
  const styles = list(opt.styles, ALL_STYLES) || ALL_STYLES;
  const themes = list(opt.themes, ['light', 'dark']) || ['light', 'dark'];
  const [w, h] = size(opt.size, [900, 675]);
  const s = await openSession(pos[0] || '.', { width: w, height: h, dpr: 1 });
  const frames = [];
  try {
    for (const theme of themes) for (const style of styles) {
      const r = await s.load({ style, theme, demo: opt.demo, t: opt.t ?? 0 });
      if (!r.ok) throw new ToolError(`The figure did not load in ${style}/${theme}: ${r.error}`);
      if (opt.t === undefined) { const info = await s.inspect(); await s.seek(info.introEnd + 1.5); }
      frames.push({ name: `${style}-${theme}`, label: `${style} ${theme}`, img: decodePng(await s.shot()) });
    }
  } finally { await s.close(); }
  mkdirSync(dirname(resolve(opt.out)), { recursive: true });
  writeFileSync(opt.out, contactSheet(frames, { cols: Math.min(styles.length, opt.cols ? +opt.cols : 3), cell: opt.cell ? +opt.cell : 600 }));
  say(`Wrote ${opt.out} (${frames.length} frames)`);
  return 0;
}

function ffmpegPath() {
  const p = process.env.RASM_FFMPEG || 'ffmpeg';
  const r = spawnSync(p, ['-version'], { stdio: 'ignore' });
  return r.status === 0 ? p : null;
}

async function cmdVideo({ pos, opt }) {
  if (!opt.out) throw new ToolError('video needs an output file: rasm video <dir> -o out.mp4');
  const [w, h] = size(opt.size, [1080, 1080]);
  const fps = parseFloat(opt.fps) || 30;
  const dpr = parseFloat(opt.dpr) || 1;
  const ff = ffmpegPath();
  const framesDir = opt.frames ? resolve(opt.frames) : null;
  if (!ff && !framesDir) throw new ToolError('ffmpeg was not found. Install it (https://ffmpeg.org), or pass --frames <dir> to keep the PNG frames instead.');
  const s = await openSession(pos[0] || '.', { width: w, height: h, dpr });
  try {
    const r = await s.load({ style: opt.style, theme: opt.theme, accent: opt.accent, demo: opt.demo === undefined ? 1 : opt.demo, stage: opt.stage, orbit: 0, t: 0 });
    if (!r.ok) throw new ToolError(`The figure did not load: ${r.error}`);
    const info = await s.inspect();
    const duration = parseFloat(opt.duration) || info.duration;
    const total = Math.round(duration * fps);
    if (framesDir) mkdirSync(framesDir, { recursive: true });
    let enc = null, done = null;
    if (ff) {
      mkdirSync(dirname(resolve(opt.out)), { recursive: true });
      const even = (v) => v - (v % 2);
      enc = spawn(ff, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-',
        '-vf', `scale=${even(w * dpr)}:${even(h * dpr)}:flags=lanczos`, '-c:v', 'libx264', '-preset', 'slow', '-crf', String(opt.crf || 16), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', resolve(opt.out)],
      { stdio: ['pipe', 'inherit', 'inherit'] });
      done = new Promise((ok, fail) => { enc.on('exit', (code) => (code === 0 ? ok() : fail(new ToolError(`ffmpeg exited with code ${code}.`)))); enc.on('error', (e) => fail(new ToolError(e.message))); });
    }
    const t0 = Date.now();
    for (let i = 0; i < total; i++) {
      await s.seek(i / fps);
      const png = await s.shot();
      if (framesDir) writeFileSync(join(framesDir, `frame-${String(i).padStart(5, '0')}.png`), png);
      if (enc && !enc.stdin.write(png)) await new Promise((r2) => enc.stdin.once('drain', r2));
      if (i % Math.max(1, Math.round(fps)) === 0) process.stderr.write(`\r  frame ${i + 1}/${total}`);
    }
    process.stderr.write('\r');
    if (enc) { enc.stdin.end(); await done; }
    say(`Wrote ${ff ? opt.out : framesDir} (${total} frames, ${duration}s at ${fps} fps, ${w * dpr} x ${h * dpr}, ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    if (s.page.errors.length) say('Console errors:\n  ' + s.page.errors.slice(0, 5).join('\n  '));
  } finally { await s.close(); }
  return 0;
}

async function cmdNew({ pos, opt }) {
  const dir = resolve(pos[0] || '');
  if (!pos[0]) throw new ToolError('new needs a folder: rasm new <dir>');
  const id = (opt.id || basename(dir)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'figure';
  if (existsSync(join(dir, 'figure.js')) && !opt.force) throw new ToolError(`${join(dir, 'figure.js')} already exists. Pass --force to replace it.`);
  mkdirSync(dir, { recursive: true });
  const tdir = join(SKILL_DIR, 'templates');
  const fill = (s) => s.replaceAll('__ID__', id).replaceAll('__TITLE__', id.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase())).replaceAll('__STYLE__', opt.style || 'spot');
  writeFileSync(join(dir, 'figure.js'), fill(readFileSync(join(tdir, 'figure.js'), 'utf8')));
  // the engine: a copy beside the figure by default, or a shared folder the page should import from
  let enginePath = './rasm/rasm.js';
  if (opt.engine && opt.engine !== 'copy') enginePath = String(opt.engine).replace(/\/?$/, '/') + 'rasm.js';
  else { rmSync(join(dir, 'rasm'), { recursive: true, force: true }); cpSync(ENGINE_DIR, join(dir, 'rasm'), { recursive: true }); }
  writeFileSync(join(dir, 'index.html'), fill(readFileSync(join(tdir, 'index.html'), 'utf8')).replaceAll('__ENGINE__', enginePath));
  say(`Created ${relative(process.cwd(), dir) || '.'}/ with figure.js, index.html${enginePath === './rasm/rasm.js' ? ' and rasm/ (the engine)' : ''}.`);
  say(`Next: edit figure.js, then run: node ${relative(process.cwd(), new URL(import.meta.url).pathname)} verify ${relative(process.cwd(), dir) || '.'}`);
  return 0;
}

async function cmdServe({ pos, opt }) {
  const fig = resolveFigure(pos[0] || '.');
  const srv = await serve({ '/': fig.dir, '/__rasm/': ENGINE_DIR, '/__harness/': join(SKILL_DIR, 'scripts', 'harness') }, { port: parseInt(opt.port, 10) || 5391 });
  say(`Serving ${fig.dir}`);
  say(`  the figure's own page:  ${srv.url}/`);
  say(`  with the skill's engine: ${srv.url}/__harness/index.html?figure=/${fig.name}`);
  say('Add ?style=bits&theme=dark&demo=1 to try looks. Press Ctrl+C to stop.');
  await new Promise(() => {});
}

async function cmdDoctor() {
  let ok = true;
  const row = (good, text) => { if (!good) ok = false; say(`  ${good ? 'ok  ' : 'FAIL'}  ${text}`); };
  const major = parseInt(process.versions.node, 10);
  row(major >= 22, `Node ${process.versions.node}${major >= 22 ? '' : ' (22 or newer is needed for the built-in WebSocket)'}`);
  const chrome = findChrome();
  row(!!chrome, chrome ? `Browser: ${chrome}` : 'No Chrome, Chromium, Edge or Brave found. Install one or set RASM_CHROME.');
  if (chrome && major >= 22) {
    try {
      const b = await launch();
      const p = await b.newPage({ width: 200, height: 200 });
      await p.goto('about:blank');
      const info = await p.eval('(() => { const c = document.createElement("canvas"); const gl = c.getContext("webgl2"); if (!gl) return null; const e = gl.getExtension("WEBGL_debug_renderer_info"); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : "WebGL2"; })()');
      await b.close();
      row(!!info, info ? `WebGL2: ${info}` : 'The browser has no WebGL2 in headless mode.');
    } catch (e) { row(false, `Could not drive the browser: ${e.message}`); }
  }
  const ff = ffmpegPath();
  say(`  ${ff ? 'ok  ' : 'note'}  ${ff ? 'ffmpeg found (video export available)' : 'ffmpeg not found: `rasm video` can only write PNG frames (--frames <dir>)'}`);
  row(existsSync(join(ENGINE_DIR, 'rasm.js')) && existsSync(join(ENGINE_DIR, 'vendor', 'three.module.js')), `Engine: ${ENGINE_DIR}`);
  return ok ? 0 : 1;
}

const COMMANDS = { verify: cmdVerify, shot: cmdShot, sheet: cmdSheet, video: cmdVideo, new: cmdNew, serve: cmdServe, doctor: cmdDoctor };

const [cmd, ...rest] = process.argv.slice(2);
if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h' || !COMMANDS[cmd]) {
  say(HELP);
  if (cmd && !['help', '--help', '-h'].includes(cmd)) { say(`\nUnknown command "${cmd}".`); process.exit(2); }
  process.exit(0);
}
try {
  const code = await COMMANDS[cmd](parse(rest));
  process.exit(code || 0);
} catch (e) {
  if (e instanceof ToolError || e?.name === 'CdpError') { process.stderr.write(`rasm: ${e.message}\n`); process.exit(2); }
  process.stderr.write(`rasm: unexpected error\n${e?.stack || e}\n`);
  process.exit(2);
}

export { readdirSync };
