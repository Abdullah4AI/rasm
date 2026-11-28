#!/usr/bin/env node
// rasm: the command-line side of the skill. No dependencies: Node 22+ and any installed Chromium-family browser.
// `rasm help` lists the commands; `rasm help <command>` lists one command's options.
// Exit codes: 0 done, 1 the figure is at fault (verify found failures, or update() threw while a picture was drawn),
// 2 the tool could not do the job (bad arguments, no browser, no ffmpeg).

import { existsSync, mkdirSync, writeFileSync, readFileSync, cpSync, rmSync, readdirSync, statSync, mkdtempSync } from 'node:fs';
import { join, resolve, dirname, basename, relative, extname, isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openSession, resolveFigure, ToolError, SKILL_DIR, ENGINE_DIR } from './lib/session.mjs';
import * as V from './lib/verify.mjs';
import * as PNG from './lib/png.mjs';
import * as CDP from './lib/cdp.mjs';
import { serve } from './lib/serve.mjs';

const SELF = fileURLToPath(import.meta.url);
const say = (s = '') => process.stdout.write(s + '\n');
const note = (s) => process.stderr.write(s + '\n');

// The style names come from the engine itself (a module without imports), so the two cannot drift apart.
const STYLES = await import('../engine/src/styles.js').then((m) => m.STYLE_NAMES, () => V.ALL_STYLES);
const THEMES = ['light', 'dark', 'auto'];

// ---------------------------------------------------------------------------------------------- commands and help

const LOOK = { style: 'value', theme: 'value', accent: 'value', stage: 'flag', demo: 'flag' };
const LOOK_HELP = `  --style <name>      ${STYLES.join(' | ')}   (default: the figure's own)
  --theme <name>      light | dark | auto                       (default: the figure's own)
  --accent <hex>      the one colour, written without the #: --accent 2f6bff
  --stage 0           hide the floor grid and the footprint
  --demo              run the figure's scripted pointer (hover and clicks)`;

const COMMANDS = {
  new: {
    usage: 'rasm new <dir> [--id name] [--title "Desk lamp"] [--style spot] [--engine <path>] [--force]',
    about: 'start a figure from the template: figure.js, index.html and the engine',
    opts: { id: 'value', title: 'value', style: 'value', engine: 'value', force: 'flag' },
    help: `  --id <name>         the figure id (default: the folder name, lower case with dashes). An id starts with a
                      letter: a name that starts with a digit gets "fig-" in front (404-page becomes fig-404-page).
  --title <text>      what a screen reader says (default: made from the folder name)
  --style <name>      the style the template starts in (default: spot)
  --engine <path>     where the page imports the engine from, relative to <dir>. Default: a copy in <dir>/rasm.
                      Several figures can share one copy: --engine ../rasm creates it once and reuses it after.
  --force             replace an existing figure.js and index.html

The new figure passes \`rasm verify\` as it is. Edit figure.js, then verify again.`,
  },
  verify: {
    usage: 'rasm verify [<dir> ...] [--all <folder>] [--quick] [--size 1080x1920] [--styles a,b] [--json] [--verbose] [-o <folder>]',
    about: 'run every check on a figure and write the frames it looked at',
    max: Infinity,
    opts: { all: 'value', quick: 'flag', size: 'value', styles: 'value', json: 'flag', verbose: 'flag', out: 'value' },
    help: `  --all <folder>      verify every sub-folder of <folder> that holds a figure.js (for example: --all examples)
  --quick             skip the interaction stage (real mouse, keyboard, reduced motion, phone size)
  --size <WxH>        the frame to verify in, in CSS pixels. Default: the figure's own \`aspect\` at about the same
                      number of pixels, or 900x675. Use the shape it will be shown in: --size 540x960 for a 9:16 video.
  --styles a,b        check only these styles in the looks stage (default: all)
  --json              print the full report as JSON instead of text
  --verbose           say which stage is running, on stderr
  -o <folder>         where the frames and report.json go (default: <dir>/.rasm/verify). One figure only.

Eight stages, cheapest first: lint, load, structure, frames, demo, audit, looks, interaction.
Writes sheet.png (look at it) and report.json, and a stamp next to the figure: rasm.verify.json.
Exit code 0 when every figure passes, 1 when a check fails, 2 when the tool itself could not run.`,
  },
  shot: {
    usage: 'rasm shot <dir> -o out.png [--t 3] [--size 1200x900] [--dpr 2] [--part lid] [--style bits] [--theme dark] [--transparent]',
    about: 'one still frame as a PNG',
    opts: { out: 'value', t: 'value', size: 'value', dpr: 'value', transparent: 'flag', part: 'value', azimuth: 'value', elevation: 'value', zoom: 'value', ...LOOK },
    help: `  -o <file.png>       where to write the image (required)
  --t <seconds>       the moment to show (default: the rest pose, 1.5 s after the intro lands)
  --size <WxH>        the layout size in CSS pixels (default 1200x900, or the figure's own \`aspect\` at about as many pixels)
  --dpr <n>           device pixels per CSS pixel, 1 to 4 (default 2; 4 with --part). The image is size x dpr pixels.
  --part <name>       a close look: only the named part and a little around it, enlarged
  --azimuth <deg>     look from another side without editing the figure (-90 front, 0 right side, default -45)
  --elevation <deg>   ... and from another height (0 eye level, 90 straight down, default 35.26)
  --zoom <n>          ... and closer (above 1) or further (below 1)
  --transparent       no background plate: the PNG has an alpha channel
${LOOK_HELP}

If the figure's update() throws while the frame is drawn, the error is printed with its line in figure.js and the
exit code is 1. The picture is still written, so you can see where the parts were left; it is not a true picture.`,
  },
  sheet: {
    usage: 'rasm sheet <dir> -o sheet.png [--styles all] [--themes light,dark] [--t 3] [--size 600x450] [--cols 3]',
    about: 'a contact sheet: every style, in light and dark, on one picture',
    opts: { out: 'value', styles: 'value', themes: 'value', t: 'value', size: 'value', cols: 'value', cell: 'value', accent: 'value', stage: 'flag', demo: 'flag' },
    help: `  -o <file.png>       where to write the sheet (required)
  --styles a,b | all  which styles (default: all ${STYLES.length})
  --themes a,b        light, dark or both (default: light,dark). Each theme starts a new row.
  --t <seconds>       the moment to show (default: the rest pose)
  --size <WxH>        the size of one cell in pixels (default 600x450, or the figure's own \`aspect\` at about as many
                      pixels). Cells are drawn at 2x and reduced.
  --cols <n>          cells per row (default: 3 for nine styles, one row per theme for five or fewer)
  --accent, --stage 0, --demo   as in \`rasm shot\`

If the figure's update() throws while a frame is drawn, the error is printed, no sheet is written and the exit code is 1.`,
  },
  video: {
    usage: 'rasm video <dir> -o out.mp4 [--size 1080x1920] [--fps 30] [--loops 2] [--hold 1] [--format mp4|webm|mov|gif] [--transparent]',
    about: 'the scripted demo as a video, or as a PNG sequence',
    opts: { out: 'value', size: 'value', fps: 'value', duration: 'value', loops: 'value', hold: 'value', format: 'value', scale: 'value', crf: 'value', frames: 'value', transparent: 'flag', dpr: 'value', ...LOOK },
    help: `  -o <file>           the video file. The extension picks the format unless --format is given.
  --format <name>     mp4   H.264, yuv420p: plays everywhere (default)
                      webm  VP9: small files for web pages; keeps transparency
                      mov   ProRes 4444: for video editors; keeps transparency; large files
                      gif   256 colours and large files: only where a video cannot go
  --size <WxH>        the video's size in pixels (default 1080x1080; gif 540x540)
                      1080x1920 vertical (Reels, Shorts, TikTok)   1920x1080 landscape   1080x1350 feed portrait
  --fps <n>           frames per second (default 30; gif 25)
  --duration <s>      seconds per loop (default: the figure's \`duration\`)
  --loops <n>         play the loop n times (default 1)
  --hold <s>          stay on the last frame for this long at the end (default 0)
  --transparent       no background plate. Needs webm or mov.
  --scale <n>         video pixels per layout pixel, 1 to 4. Higher draws bolder lines and a larger pointer.
                      Default: chosen so the layout's short side is near 540 px (2 for a 1080 px video).
  --crf <n>           quality for mp4 (default 18) and webm (default 28); lower is better and larger
  --frames <dir>      also write the frames of one loop as frame-00000.png ... Works without ffmpeg (leave out -o).
  --no-demo           do not run the scripted pointer
${LOOK_HELP.split('\n').slice(0, 4).join('\n')}

Frames are captured one by one from a frozen clock, so the same command gives the same frames every time.
If the figure's update() throws while a frame is drawn, the error is printed with the time it happened at, nothing is
written and the exit code is 1.
Encoding needs ffmpeg on the PATH (or RASM_FFMPEG=/path/to/ffmpeg).`,
  },
  serve: {
    usage: 'rasm serve <dir> [--port 5391]',
    about: 'a local web server for a live look in your own browser',
    opts: { port: 'value' },
    help: `  --port <n>          the port to listen on (default 5391; 0 picks a free one)

Serves the figure's own index.html, and a second page that always uses the skill's engine.
Add ?style=bits&theme=dark&demo=1 to either address to try looks. Stop it with Ctrl+C.
A folder that is not a figure but holds pages (an index.html, or folders with one) is served as it is.`,
  },
  styles: { usage: 'rasm styles [--json]', about: 'list the styles', max: 0, opts: { json: 'flag' }, help: '  --json              print the list as JSON' },
  doctor: { usage: 'rasm doctor', about: 'check Node, the browser, WebGL, ffmpeg and the engine', max: 0, opts: {}, help: 'Exit code 0 when everything needed is there, 2 when something is missing. ffmpeg is optional.' },
  version: { usage: 'rasm version', about: 'print the engine and verifier versions', max: 0, opts: {}, help: '' },
};

const HELP = `rasm: interactive 3D line illustrations in three.js. Draw, look, verify.

${Object.entries(COMMANDS).map(([name, c]) => `  rasm ${name.padEnd(8)} ${c.about}`).join('\n')}
  rasm help <command>  every option of one command

<dir> is a folder that holds figure.js, or the path of a figure module. Default: the current folder.

Exit codes   0 done   1 verify found failures, or the figure threw an error while a picture was drawn
             2 the tool could not run (bad arguments, no browser, no ffmpeg)
Environment  RASM_CHROME=/path/to/browser   RASM_FFMPEG=/path/to/ffmpeg   RASM_NO_SANDBOX=1 (containers, CI)`;

const commandHelp = (name) => `${COMMANDS[name].usage}\n\n${COMMANDS[name].about[0].toUpperCase()}${COMMANDS[name].about.slice(1)}.${COMMANDS[name].help ? '\n\n' + COMMANDS[name].help : ''}`;

// ---------------------------------------------------------------------------------------------- arguments

/** The closest known word, when it is close enough to be a typo. */
function nearest(word, known) {
  const dist = (a, b) => {
    const row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      let prev = row[0]; row[0] = i;
      for (let j = 1; j <= b.length; j++) { const keep = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = keep; }
    }
    return row[b.length];
  };
  const best = known.map((k) => [dist(word, k), k]).sort((a, b) => a[0] - b[0])[0];
  return best && best[0] <= (word.length <= 3 ? 1 : word.length <= 8 ? 2 : 3) ? best[1] : null;
}

const BOOL = /^(0|1|true|false|yes|no|on|off)$/i;

/** Split argv into positionals and options, refusing anything the command does not know. */
function parse(argv, name) {
  const types = { ...COMMANDS[name].opts, help: 'flag' };
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    if (a === '-o') a = '--out'; else if (a === '-h') a = '--help';
    if (!a.startsWith('--')) {
      if (/^-[a-zA-Z]/.test(a)) throw new ToolError(`Unknown option ${a} for \`rasm ${name}\`. Long options start with two dashes; -o names the output.\n${COMMANDS[name].usage}`);
      pos.push(a); continue;
    }
    const eq = a.indexOf('=');
    let key = eq < 0 ? a.slice(2) : a.slice(2, eq);
    let value = eq < 0 ? undefined : a.slice(eq + 1);
    let negate = false;
    if (!(key in types) && key.startsWith('no-') && types[key.slice(3)] === 'flag') { key = key.slice(3); negate = true; }
    if (!(key in types)) {
      const hint = nearest(key, Object.keys(types));
      throw new ToolError(`Unknown option --${key} for \`rasm ${name}\`.${hint ? ` Did you mean --${hint}?` : ''}\n${COMMANDS[name].usage}\nRun \`rasm help ${name}\` for every option.`);
    }
    if (types[key] === 'flag') {
      if (value === undefined && BOOL.test(argv[i + 1] || '')) value = argv[++i];
      if (value !== undefined && !BOOL.test(value)) throw new ToolError(`--${key} is a switch: write --${key}, --no-${key}, or --${key} 0. Got "${value}".`);
      const on = value === undefined ? true : /^(1|true|yes|on)$/i.test(value);
      opt[key] = negate ? !on : on;
    } else {
      if (value === undefined) {
        value = argv[i + 1];
        if (value === undefined || value.startsWith('--') || value === '-o') {
          const why = key === 'accent' ? ' A # starts a comment in the shell, so write the colour without it: --accent 2f6bff' : '';
          throw new ToolError(`--${key === 'out' ? 'out (-o)' : key} needs a value.${why}\n${COMMANDS[name].usage}`);
        }
        i++;
      }
      opt[key] = value;
    }
  }
  return { pos, opt };
}

function number(value, name, { min = -Infinity, max = Infinity, int = false, eg }) {
  const v = Number(value);
  if (value === '' || !Number.isFinite(v) || (int && !Number.isInteger(v)) || v < min || v > max) {
    const range = max === Infinity ? `${min} or more` : `between ${min} and ${max}`;
    throw new ToolError(`--${name} must be a ${int ? 'whole number' : 'number'} ${range}, for example --${name} ${eg}. Got "${value}".`);
  }
  return v;
}

function size(value, name = 'size', eg = '1080x1920') {
  const m = /^(\d+)[x×](\d+)$/i.exec(String(value));
  const ok = m && +m[1] >= 16 && +m[2] >= 16 && +m[1] <= 8192 && +m[2] <= 8192;
  if (!ok) throw new ToolError(`--${name} must be WIDTHxHEIGHT in pixels, each from 16 to 8192, for example --${name} ${eg}. Got "${value}".`);
  return [+m[1], +m[2]];
}

function styleName(value) {
  if (!STYLES.includes(value)) {
    const hint = nearest(String(value), STYLES);
    throw new ToolError(`There is no style "${value}".${hint ? ` Did you mean ${hint}?` : ''} Styles: ${STYLES.join(', ')}.`);
  }
  return value;
}

function themeName(value, allowed = THEMES) {
  if (!allowed.includes(value)) throw new ToolError(`There is no theme "${value}". Themes: ${allowed.join(', ')}.`);
  return value;
}

function accentHex(value) {
  const s = String(value).replace(/^#/, '');
  if (!/^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s)) throw new ToolError(`--accent must be a colour like 2f6bff or f80 (hex, without the #). Got "${value}".`);
  return s;
}

const csv = (value) => String(value).split(',').map((x) => x.trim()).filter(Boolean);

/** The look options every picture command shares, as URL parameters for the harness page. */
function lookParams(opt) {
  return {
    style: opt.style === undefined ? undefined : styleName(opt.style),
    theme: opt.theme === undefined ? undefined : themeName(opt.theme),
    accent: opt.accent === undefined ? undefined : accentHex(opt.accent),
    stage: opt.stage === false ? '0' : undefined,
    demo: opt.demo ? 1 : undefined,
  };
}

function pngOut(opt, name) {
  if (!opt.out) throw new ToolError(`${name} needs an output file: ${COMMANDS[name].usage}`);
  if (extname(opt.out).toLowerCase() !== '.png') throw new ToolError(`\`rasm ${name}\` writes a PNG, so name the file with .png: -o ${opt.out.replace(/\.[^./\\]*$/, '')}.png`);
  return resolve(opt.out);
}

const pngSize = (buf) => [buf.readUInt32BE(16), buf.readUInt32BE(20)];
/** A path as the user would type it: relative when it is inside the current folder. */
const shown = (file) => { const rel = relative(process.cwd(), file); return rel === '' ? '.' : rel.startsWith('..') || isAbsolute(rel) ? file : rel; };
const bytes = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`);

async function loadOrFail(s, params, where = '') {
  const r = await s.load(params);
  if (!r.ok) throw new ToolError(`The figure did not load${where}: ${r.error}\nFix that in ${shown(s.figure.file)}, or run \`rasm verify\` on it for the full report.`);
  return r;
}

/** The figure threw while a frame was drawn: the picture is not a picture of the figure. Exit code 1. */
class FigureError extends Error { constructor(message) { super(message); this.name = 'FigureError'; } }

/**
 * Show the frame at time t (or the frame already on screen) and say whether the figure failed while drawing it.
 * After an error in update() the engine leaves the parts wherever they were, so what is on screen is wrong.
 * @returns {Promise<string|null>} what went wrong and where, or null
 */
async function drawn(s, t) {
  const error = await s.page.eval(`(() => { const f = window.__figure;${t === undefined ? '' : ` f.seek(${Number(t)});`} return f.error || null; })()`);
  if (!error) return null;
  const line = V.lineIn(s.page.errors, s.figure.name, s.server.url);
  return `update() threw an error while a frame was drawn: ${error}\n  in ${shown(s.figure.file)}${line ? `, line ${line}` : ''}`;
}
const AFTER_ERROR = (s) => `Fix update(f), then run the command again. \`rasm verify ${shown(s.figure.dir)}\` gives the full report.`;

// ---------------------------------------------------------------------------------------------- verify

/** `verify -o` empties the folder it is given, so only a new folder or an old verify folder is accepted. */
function verifyOut(out) {
  const dir = resolve(out);
  if (!existsSync(dir)) return dir;
  if (!statSync(dir).isDirectory()) throw new ToolError(`verify -o takes a folder for the frames and the report, but ${dir} is a file.`);
  const other = readdirSync(dir).filter((f) => f !== 'report.json' && !f.endsWith('.png'));
  if (other.length) throw new ToolError(`verify -o replaces everything in the folder, and ${dir} holds other files (${other.slice(0, 3).join(', ')}). Give it a new or empty folder.`);
  return dir;
}

async function cmdVerify({ pos, opt }) {
  let targets = pos;
  if (opt.all !== undefined) {
    const root = resolve(opt.all);
    if (!existsSync(root) || !statSync(root).isDirectory()) throw new ToolError(`--all needs a folder of figures, and ${root} is not a folder.`);
    const found = readdirSync(root).sort().map((n) => join(root, n)).filter((d) => existsSync(join(d, 'figure.js')));
    if (!found.length) throw new ToolError(`No sub-folder of ${root} holds a figure.js. Create one with: rasm new ${join(shown(root), 'my-figure')}`);
    targets = [...targets, ...found];
  }
  if (!targets.length) targets = ['.'];
  if (opt.out !== undefined && targets.length > 1) throw new ToolError('verify -o works with one figure at a time. Leave it out and each report goes to <dir>/.rasm/verify.');
  const styles = opt.styles === undefined || opt.styles === 'all' ? undefined : csv(opt.styles).map(styleName);
  const out = opt.out === undefined ? undefined : verifyOut(opt.out);
  const frame = opt.size === undefined ? [undefined, undefined] : size(opt.size, 'size', '540x960');
  if (frame[0] !== undefined && (Math.min(...frame) < 240 || Math.max(...frame) > 2400)) throw new ToolError(`--size ${opt.size} is outside what verify looks at: each side from 240 to 2400 CSS pixels. For a 1080 x 1920 video verify at --size 540x960: the same shape, and the size the video is laid out at.`);
  const reports = [];
  for (const target of targets) {
    const report = await V.verify(target, { out, quick: !!opt.quick, styles, width: frame[0], height: frame[1], log: opt.verbose ? (s) => note(`  .. ${s}`) : undefined });
    reports.push(report);
    if (!opt.json) say(V.formatReport(report) + (targets.length > 1 ? '\n' : ''));
  }
  if (opt.json) say(JSON.stringify(reports.length === 1 ? reports[0] : reports, null, 2));
  else if (reports.length > 1) {
    const failed = reports.filter((r) => r.result !== 'pass');
    say(`${reports.length} figures: ${reports.length - failed.length} pass, ${failed.length} fail`);
    for (const r of reports) say(`  ${r.result === 'pass' ? 'ok  ' : 'FAIL'}  ${shown(dirname(r.file))}${r.counts.warn ? `  (${r.counts.warn} warning${r.counts.warn === 1 ? '' : 's'})` : ''}`);
  }
  return reports.every((r) => r.result === 'pass') ? 0 : 1;
}

// ---------------------------------------------------------------------------------------------- shot, sheet

/**
 * The frame for a picture when no --size was given: a figure that names its own shape (aspect: '9 / 16') is shown in
 * that shape, with about as many pixels as the default w x h. Returns the size to use; the session is resized to it.
 */
async function ownFrame(s, w, h, dpr) {
  const own = await s.fig('f.def.aspect === undefined ? null : String(f.def.aspect)').catch(() => null);
  const m = own && /^\s*(\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?)\s*)?$/.exec(own);
  const ratio = m ? +m[1] / (m[2] ? +m[2] : 1) : 0;
  if (!(ratio > 0.2 && ratio < 5) || Math.abs(ratio - w / h) <= 0.02) return [w, h, false];
  const nw = Math.round(Math.sqrt(w * h * ratio)), nh = Math.round(nw / ratio);
  await s.page.setViewport(nw, nh, dpr);
  return [nw, nh, true];
}

/** The moment a still shows when --t is not given: the rest pose, a little after the intro has landed. */
async function seekRest(s) { const info = await s.inspect(); await s.seek(info.introEnd + 1.5); }

async function cmdShot({ pos, opt }) {
  const out = pngOut(opt, 'shot');
  let [w, h] = opt.size === undefined ? [1200, 900] : size(opt.size, 'size', '1200x900');
  const dpr = opt.dpr === undefined ? (opt.part ? 4 : 2) : number(opt.dpr, 'dpr', { min: 1, max: 4, eg: 2 });
  const t = opt.t === undefined ? undefined : number(opt.t, 't', { min: 0, eg: 3 });
  const view = {
    az: opt.azimuth === undefined ? null : number(opt.azimuth, 'azimuth', { min: -360, max: 360, eg: -62 }),
    el: opt.elevation === undefined ? null : number(opt.elevation, 'elevation', { min: 0, max: 90, eg: 20 }),
    zoom: opt.zoom === undefined ? null : number(opt.zoom, 'zoom', { min: 0.05, max: 20, eg: 1.5 }),
  };
  const params = { ...lookParams(opt), transparent: opt.transparent ? 1 : undefined, dpr, t: t ?? 0 };
  const s = await openSession(pos[0] || '.', { width: w, height: h, dpr });
  try {
    let r = await loadOrFail(s, params);
    if (opt.size === undefined) {
      const [nw, nh, changed] = await ownFrame(s, w, h, dpr);
      if (changed) { w = nw; h = nh; r = await loadOrFail(s, params); }
    }
    // another point of view, for this picture only: the figure's own camera is not changed
    if (view.az !== null || view.el !== null || view.zoom !== null) {
      await s.fig(`(() => { if (${view.az} !== null) f.baseAz = ${view.az}; if (${view.el} !== null) f.baseEl = ${view.el}; if (${view.zoom} !== null) f.baseZoom = ${view.zoom}; f.fitTarget = null; f.seek(f.t); return true; })()`);
    }
    if (t === undefined) await seekRest(s);
    else {
      const { duration } = await s.inspect();
      if (duration > 0 && t > duration + 1e-6) say(`Note: --t ${t} is past the end of this figure's loop (${duration} s). A looping demo would have started again by then.`);
    }
    const failed = await drawn(s);
    let clip;
    if (opt.part !== undefined) {
      const found = await s.fig(`(() => { const p = f.named.get(${JSON.stringify(String(opt.part))}); return p ? { box: f.screenBox(p) } : { names: [...f.named.keys()] }; })()`);
      if (found.names) throw new ToolError(`This figure has no part named "${opt.part}". ${found.names.length ? `Its named parts: ${found.names.join(', ')}.` : 'It has no named parts: give one a name with .name(\'lid\').'}`);
      if (!found.box) throw new ToolError(`The part "${opt.part}" is not on screen at this moment (it is hidden, or outside the frame). Try another --t.`);
      // the part and some air around it, kept inside the frame
      const [x0, y0, x1, y1] = found.box, air = Math.max(16, 0.2 * Math.max(x1 - x0, y1 - y0));
      const cx0 = Math.max(0, Math.floor(x0 - air)), cy0 = Math.max(0, Math.floor(y0 - air));
      clip = { x: cx0, y: cy0, width: Math.max(8, Math.min(w, Math.ceil(x1 + air)) - cx0), height: Math.max(8, Math.min(h, Math.ceil(y1 + air)) - cy0) };
    }
    const png = await s.shot({ transparent: !!opt.transparent, clip });
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, png);
    const [pw, ph] = pngSize(png);
    say(`Wrote ${shown(out)} (${pw} x ${ph} px${opt.transparent ? ', transparent background' : ''}${clip ? `, the part "${opt.part}" at ${dpr}x` : ''})`);
    // One still is written even then: it shows where the error left the parts. But it is not a picture of the figure.
    if (failed) throw new FigureError(`${failed}\n${shown(out)} was written, but it is not a true picture of the figure: after an error the parts stay where they were.\n${AFTER_ERROR(s)}`);
    if (r.errors.length) say('Console errors:\n  ' + r.errors.join('\n  '));
  } finally { await s.close(); }
  return 0;
}

/** Lay cells out in rows; every group (a theme) starts a new row. */
function composeSheet(groups, cols, cw, ch) {
  const gap = 6;
  const rows = groups.reduce((n, g) => n + Math.ceil(g.length / cols), 0);
  const sheet = PNG.blank(cols * (cw + gap) + gap, rows * (ch + gap) + gap, [58, 58, 62]);
  let row = 0;
  for (const group of groups) {
    group.forEach((cell, i) => {
      const x = gap + (i % cols) * (cw + gap), y = gap + (row + Math.floor(i / cols)) * (ch + gap);
      PNG.blit(sheet, cell.img, x, y);
      PNG.label(sheet, cell.label, x + 4, y + 4, { scale: 2 });
    });
    row += Math.ceil(group.length / cols);
  }
  return sheet;
}

async function cmdSheet({ pos, opt }) {
  const out = pngOut(opt, 'sheet');
  const styles = opt.styles === undefined || opt.styles === 'all' ? STYLES : csv(opt.styles).map(styleName);
  const themes = opt.themes === undefined ? ['light', 'dark'] : csv(opt.themes).map((t) => themeName(t, ['light', 'dark']));
  if (!styles.length || !themes.length) throw new ToolError('sheet needs at least one style and one theme, for example --styles ink,bits --themes dark.');
  let [cw, ch] = opt.size === undefined ? [600, 450] : size(opt.size, 'size', '600x450');
  if (opt.cell !== undefined) { cw = number(opt.cell, 'cell', { min: 100, max: 2000, int: true, eg: 600 }); ch = Math.round(cw * 0.75); }
  const t = opt.t === undefined ? undefined : number(opt.t, 't', { min: 0, eg: 3 });
  const n = styles.length;
  const cols = opt.cols !== undefined ? number(opt.cols, 'cols', { min: 1, max: 12, int: true, eg: 3 }) : n === 1 ? themes.length : n <= 5 ? n : n % 3 === 0 ? 3 : 4;
  const look = lookParams(opt);
  const s = await openSession(pos[0] || '.', { width: cw, height: ch, dpr: 2 });
  let groups = [];
  try {
    let shaped = opt.size !== undefined || opt.cell !== undefined;
    for (const theme of themes) {
      const group = [];
      for (const style of styles) {
        await loadOrFail(s, { ...look, style, theme, dpr: 2, t: t ?? 0 }, ` in ${style}/${theme}`);
        if (!shaped) {   // the first frame tells the figure's own shape; every cell takes it
          shaped = true;
          const [nw, nh, changed] = await ownFrame(s, cw, ch, 2);
          if (changed) { cw = nw; ch = nh; await loadOrFail(s, { ...look, style, theme, dpr: 2, t: t ?? 0 }, ` in ${style}/${theme}`); }
        }
        if (t === undefined) await seekRest(s);
        const failed = await drawn(s);
        if (failed) throw new FigureError(`${failed}\nNo sheet was written: every frame of it would be wrong.\n${AFTER_ERROR(s)}`);
        group.push({ label: `${style} ${theme}`, img: PNG.shrink(PNG.decodePng(await s.shot()), 2) });
      }
      groups.push(group);
    }
  } finally { await s.close(); }
  if (n === 1) groups = [groups.flat()];   // one style: the themes sit side by side
  const sheet = composeSheet(groups, Math.min(cols, Math.max(...groups.map((g) => g.length))), cw, ch);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, PNG.encodePng(sheet));
  say(`Wrote ${shown(out)} (${n * themes.length} frames: ${n} style${n === 1 ? '' : 's'} x ${themes.join(' and ')}; ${sheet.width} x ${sheet.height} px)`);
  return 0;
}

// ---------------------------------------------------------------------------------------------- video

const FORMATS = {
  mp4: { encoder: 'libx264', alpha: false, what: 'H.264, yuv420p' },
  webm: { encoder: 'libvpx-vp9', alpha: true, what: 'VP9' },
  mov: { encoder: 'prores_ks', alpha: true, what: 'ProRes 4444' },
  gif: { encoder: 'gif', alpha: false, what: 'GIF, 256 colours' },
};
const GIF_BYTES_MAX = 1e9;   // ffmpeg holds every frame in memory while it builds the palette

/** { path, version, encoders } of the ffmpeg that will be used, or null when there is none. */
function findFfmpeg() {
  const path = process.env.RASM_FFMPEG || 'ffmpeg';
  const v = spawnSync(path, ['-hide_banner', '-version'], { encoding: 'utf8' });
  if (v.error || v.status !== 0) return null;
  const e = spawnSync(path, ['-hide_banner', '-encoders'], { encoding: 'utf8' });
  const encoders = new Set((e.stdout || '').split('\n').map((l) => /^\s*V[\w.]{5}\s+(\S+)/.exec(l)?.[1]).filter(Boolean));
  return { path, version: /ffmpeg version (\S+)/.exec(v.stdout)?.[1] || 'unknown', encoders };
}

const NO_FFMPEG = `ffmpeg was not found, and it is what encodes the video.
  Install it:  macOS: brew install ffmpeg   Debian/Ubuntu: sudo apt install ffmpeg   Windows: winget install ffmpeg
  or point RASM_FFMPEG at an ffmpeg executable,
  or write a PNG sequence instead (no ffmpeg needed): rasm video <dir> --frames <folder>`;

/** ffmpeg arguments that turn PNG frames on stdin into `out`. Colours are converted with the BT.709 matrix and tagged as such. */
function encodeArgs(format, { fps, w, h, crf, transparent, out }) {
  const head = ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-', '-an'];
  const yuv = (fmt) => `scale=in_range=pc:out_range=tv:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=${fmt},setparams=color_primaries=bt709:color_trc=bt709`;
  if (format === 'mp4') {
    const even = w % 2 || h % 2 ? `crop=${w - (w % 2)}:${h - (h % 2)}:0:0,` : '';   // H.264 4:2:0 needs even sides
    return [...head, '-vf', even + yuv('yuv420p'), '-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf ?? 18), '-movflags', '+faststart', out];
  }
  if (format === 'webm') {
    return [...head, '-vf', yuv(transparent ? 'yuva420p' : 'yuv420p'), '-c:v', 'libvpx-vp9', '-crf', String(crf ?? 28), '-b:v', '0', '-deadline', 'good', '-cpu-used', '2', '-row-mt', '1',
      ...(transparent ? ['-auto-alt-ref', '0'] : []), out];
  }
  if (format === 'mov') {
    return [...head, '-vf', yuv(transparent ? 'yuva444p10le' : 'yuv444p10le'), '-c:v', 'prores_ks', '-profile:v', '4444', '-vendor', 'apl0', out];
  }
  return [...head, '-vf', 'split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle', '-loop', '0', out];
}

/** Device pixels per layout pixel that brings the layout's short side closest to 540 px. */
function autoScale(w, h) {
  const short = Math.min(w, h);
  const fits = (k) => Number.isInteger(w / k) && Number.isInteger(h / k);
  return [1, 1.5, 2, 3, 4].filter(fits).sort((a, b) => Math.abs(Math.log(short / a / 540)) - Math.abs(Math.log(short / b / 540)))[0];
}

function progressLine(total) {
  const tty = process.stderr.isTTY;
  const start = performance.now();   // wall clock for the progress line only; it never touches a frame
  let lastStep = -1, lastDraw = -Infinity;
  return {
    tick(done) {
      const secs = (performance.now() - start) / 1000;
      const rate = done / Math.max(secs, 1e-3);
      const line = `  frame ${done}/${total}  ${Math.round((done / total) * 100)}%  ${rate.toFixed(1)} frames/s  about ${Math.ceil((total - done) / Math.max(rate, 1e-3))} s left`;
      if (tty) { if (performance.now() - lastDraw > 150 || done === total) { lastDraw = performance.now(); process.stderr.write(`\r${line}\x1b[K`); } }
      else { const step = Math.floor((done / total) * 10); if (step !== lastStep) { lastStep = step; note(line); } }
    },
    end() { if (tty) process.stderr.write('\r\x1b[K'); return (performance.now() - start) / 1000; },
  };
}

async function cmdVideo({ pos, opt }) {
  if (opt.dpr !== undefined) throw new ToolError('video has no --dpr: --size is already the video\'s size in pixels. Use --scale for the line weight (see `rasm help video`).');
  const framesDir = opt.frames === undefined ? null : resolve(opt.frames);
  const out = opt.out === undefined ? null : resolve(opt.out);
  if (!out && !framesDir) throw new ToolError(`video needs an output: -o out.mp4 for a video, or --frames <folder> for a PNG sequence.\n${COMMANDS.video.usage}`);
  if (framesDir && existsSync(framesDir) && !statSync(framesDir).isDirectory()) throw new ToolError(`--frames takes a folder, but ${framesDir} is a file.`);

  let format = null, ff = null;
  if (out) {
    const ext = extname(out).slice(1).toLowerCase();
    format = opt.format === undefined ? ext : String(opt.format).toLowerCase();
    if (!FORMATS[format]) {
      throw new ToolError(opt.format === undefined
        ? `Cannot tell the video format from "${basename(out)}". End the name in .mp4, .webm, .mov or .gif, or pass --format.`
        : `There is no video format "${opt.format}". Formats: ${Object.keys(FORMATS).join(', ')}.`);
    }
    if (ext !== format) throw new ToolError(`The file name ends in .${ext || '(nothing)'} but the format is ${format}. Name it ${basename(out, extname(out))}.${format}`);
    if (opt.transparent && !FORMATS[format].alpha) throw new ToolError(`${format} cannot hold a transparent background. Use -o ${basename(out, extname(out))}.webm (web pages) or .mov (video editors), or --frames <folder> for transparent PNGs.`);
    ff = findFfmpeg();
    if (!ff) throw new ToolError(NO_FFMPEG);
    if (!ff.encoders.has(FORMATS[format].encoder)) {
      const can = Object.keys(FORMATS).filter((f) => ff.encoders.has(FORMATS[f].encoder));
      throw new ToolError(`This ffmpeg (${ff.version}) was built without ${FORMATS[format].encoder}, which ${format} needs. It can write: ${can.join(', ') || 'none of the formats'}. Pick one of those, install a full ffmpeg build, or use --frames <folder>.`);
    }
  }

  const [w, h] = opt.size === undefined ? (format === 'gif' ? [540, 540] : [1080, 1080]) : size(opt.size);
  const fps = opt.fps === undefined ? (format === 'gif' ? 25 : 30) : number(opt.fps, 'fps', { min: 1, max: 120, eg: 30 });
  const loops = opt.loops === undefined ? 1 : number(opt.loops, 'loops', { min: 1, max: 100, int: true, eg: 2 });
  const hold = opt.hold === undefined ? 0 : number(opt.hold, 'hold', { min: 0, max: 600, eg: 1.5 });
  if (opt.crf !== undefined && format !== 'mp4' && format !== 'webm') throw new ToolError(`--crf sets the quality of mp4 and webm only; ${format ? `${format} has no such setting` : 'PNG frames are lossless'}. Leave it out.`);
  const crf = opt.crf === undefined ? undefined : number(opt.crf, 'crf', { min: 0, max: format === 'mp4' ? 51 : 63, int: true, eg: format === 'mp4' ? 18 : 28 });
  const length = opt.duration === undefined ? undefined : number(opt.duration, 'duration', { min: 0.1, max: 600, eg: 8 });
  const scale = opt.scale === undefined ? autoScale(w, h) : number(opt.scale, 'scale', { min: 1, max: 4, eg: 2 });
  const lw = w / scale, lh = h / scale;
  if (!Number.isInteger(lw) || !Number.isInteger(lh)) {
    const ok = [1, 1.5, 2, 3, 4].filter((k) => Number.isInteger(w / k) && Number.isInteger(h / k));
    throw new ToolError(`${w}x${h} at --scale ${scale} is not a whole number of layout pixels (${+lw.toFixed(2)} x ${+lh.toFixed(2)}). For this size use --scale ${ok.join(', ').replace(/, ([^,]*)$/, ' or $1')}.`);
  }
  const look = lookParams({ ...opt, demo: opt.demo !== false });

  const s = await openSession(pos[0] || '.', { width: lw, height: lh, dpr: scale });
  let enc = null, spill = null, complete = false;
  try {
    await loadOrFail(s, { ...look, transparent: opt.transparent ? 1 : undefined, orbit: 0, dpr: scale, t: 0 });
    const info = await s.inspect();
    const duration = length ?? info.duration;
    const count = Math.max(1, Math.round(duration * fps));
    const holdFrames = Math.round(hold * fps);
    const total = count * loops + holdFrames;
    if (format === 'gif' && w * h * 4 * total > GIF_BYTES_MAX) {
      throw new ToolError(`A ${w}x${h} GIF of ${total} frames is too large: ffmpeg would hold about ${(w * h * 4 * total / 1e9).toFixed(1)} GB of frames in memory, and the file would be huge. `
        + 'Use a smaller --size (540x540 is the default for gif), a lower --fps or a shorter --duration, or write mp4 or webm.');
    }
    if (opt.transparent) await s.page.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    // The same pixels as page.screenshot(), with a faster PNG deflate: this is the slow part of a capture.
    const grab = async () => Buffer.from((await s.page.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, optimizeForSpeed: true })).data, 'base64');

    // Frames of the first loop are kept on disk when they are needed again (--frames, or more loops).
    let keepDir = framesDir;
    if (framesDir) {
      mkdirSync(framesDir, { recursive: true });
      for (const f of readdirSync(framesDir)) if (/^frame-\d{5}\.png$/.test(f)) rmSync(join(framesDir, f));
    } else if (loops > 1) keepDir = spill = mkdtempSync(join(tmpdir(), 'rasm-frames-'));
    const frameFile = (i) => join(keepDir, `frame-${String(i).padStart(5, '0')}.png`);

    let encodeError = '', encoded = null;
    if (out) {
      mkdirSync(dirname(out), { recursive: true });
      enc = spawn(ff.path, encodeArgs(format, { fps, w, h, crf, transparent: !!opt.transparent, out }), { stdio: ['pipe', 'ignore', 'pipe'] });
      enc.stderr.on('data', (d) => { encodeError = (encodeError + d).slice(-1500); });
      enc.stdin.on('error', () => {});   // a dead encoder is reported through its exit code below
      encoded = new Promise((ok, fail) => {
        enc.on('error', (e) => fail(new ToolError(`Could not start ffmpeg (${ff.path}): ${e.message}`)));
        enc.on('close', (code) => (code === 0 ? ok() : fail(new ToolError(`ffmpeg failed (exit code ${code}) while writing ${format}.\n${encodeError.trim()}`))));
      });
      encoded.catch(() => {});
    }
    const feed = (png) => (enc && enc.exitCode === null && enc.stdin.writable ? new Promise((ok) => enc.stdin.write(png, () => ok())) : null);

    const bar = progressLine(total);
    let done = 0, last = null;
    for (let i = 0; i < count; i++) {
      const failed = await drawn(s, i / fps);
      if (failed) {
        bar.end();
        if (framesDir) for (let j = 0; j < i; j++) rmSync(frameFile(j), { force: true });
        throw new FigureError(`${failed}\n  at t = ${(i / fps).toFixed(2)} s (frame ${i + 1} of ${count})\nNo ${out ? 'video' : 'frame'} was written: from that moment on every frame would be wrong.\n${AFTER_ERROR(s)}`);
      }
      last = await grab();
      if (i === 0) {
        const [pw, ph] = pngSize(last);
        if (pw !== w || ph !== h) throw new ToolError(`The browser drew ${pw} x ${ph} px instead of ${w} x ${h} at --scale ${scale}. Use --scale 1 or 2.`);
      }
      if (keepDir) writeFileSync(frameFile(i), last);
      await feed(last);
      bar.tick(++done);
      if (enc && enc.exitCode !== null) break;
    }
    if (enc) {
      for (let k = 1; k < loops && enc.exitCode === null; k++) for (let i = 0; i < count; i++) { last = readFileSync(frameFile(i)); await feed(last); bar.tick(++done); }
      for (let i = 0; i < holdFrames && enc.exitCode === null; i++) { await feed(last); bar.tick(++done); }
      enc.stdin.end();
    }
    const took = bar.end();
    if (enc) await encoded;
    complete = true;

    const errors = s.page.errors.filter((e) => !/favicon/.test(e));
    const layout = `layout ${lw} x ${lh} at ${scale}x`;
    if (out) {
      const [vw, vh] = format === 'mp4' ? [w - (w % 2), h - (h % 2)] : [w, h];
      say(`Wrote ${shown(out)}: ${vw} x ${vh} px (${layout}), ${fps} fps, ${(total / fps).toFixed(2)} s, ${total} frames`
        + `${loops > 1 ? ` (${loops} loops of ${count})` : ''}${holdFrames ? ` (last frame held ${holdFrames} frames)` : ''}, ${FORMATS[format].what}${opt.transparent ? ' with alpha' : ''}, ${bytes(statSync(out).size)}, ${took.toFixed(1)} s`);
      if (vw !== w || vh !== h) say(`  One pixel was cropped to make the sides even, which H.264 needs. Ask for ${vw}x${vh} to avoid it.`);
    }
    if (framesDir) {
      say(`Wrote ${count} PNG frames to ${shown(framesDir)} (frame-00000.png to frame-${String(count - 1).padStart(5, '0')}.png, ${w} x ${h} px (${layout}), ${fps} fps${opt.transparent ? ', transparent' : ''})`);
      if (loops > 1 || holdFrames) say('  The folder holds one loop: --loops and --hold shape the encoded video only.');
    }
    if (errors.length) say('Console errors:\n  ' + [...new Set(errors)].slice(0, 5).join('\n  '));
  } finally {
    if (enc && enc.exitCode === null) enc.kill('SIGKILL');
    if (enc && !complete) rmSync(out, { force: true });   // never leave half a video that looks like a result
    if (spill) rmSync(spill, { recursive: true, force: true });
    await s.close();
  }
  return 0;
}

// ---------------------------------------------------------------------------------------------- new

const posix = (p) => p.split('\\').join('/');
/** How to run this file from where the user is: the shorter of the relative and the absolute path. */
function selfCommand() {
  const rel = relative(process.cwd(), SELF);
  const path = rel.length < SELF.length && !rel.startsWith(join('..', '..', '..')) ? rel : SELF;
  return `node ${/\s/.test(path) ? JSON.stringify(path) : path}`;
}

async function cmdNew({ pos, opt }) {
  if (!pos[0]) throw new ToolError(`new needs a folder for the figure: rasm new desk-lamp\n${COMMANDS.new.usage}`);
  const dir = resolve(pos[0]);
  const slug = String(opt.id ?? basename(dir)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'figure';
  // The engine wants an id that starts with a letter. A folder such as 404-page or 3d-printer is a fair name, so the
  // id gets a prefix instead of the scaffold failing its first verify.
  const id = /^[a-z]/.test(slug) ? slug : `fig-${slug}`;
  const title = opt.title ?? slug.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
  const style = styleName(opt.style ?? 'spot');
  if (existsSync(dir) && !statSync(dir).isDirectory()) throw new ToolError(`${dir} is a file. Give \`rasm new\` a folder name.`);
  const clash = ['figure.js', 'index.html'].filter((f) => existsSync(join(dir, f)));
  if (clash.length && !opt.force) throw new ToolError(`${dir} already has ${clash.join(' and ')}. Nothing was changed. Use another folder, or pass --force to replace ${clash.length > 1 ? 'them' : 'it'}.`);

  // The engine: a copy inside the figure's folder, or one folder that several figures share.
  const engine = opt.engine === undefined || opt.engine === 'copy' ? 'rasm' : opt.engine;
  let importPath, engineLine;
  if (/^https?:\/\//.test(engine)) {
    importPath = /\.m?js$/.test(engine) ? engine : engine.replace(/\/?$/, '/rasm.js');
    engineLine = `(the page imports the engine from ${importPath})`;
  } else {
    const target = resolve(dir, engine);
    const own = target === join(dir, 'rasm');
    const isEngine = existsSync(join(target, 'rasm.js'));
    const inside = relative(target, dir);
    if (inside === '' || (!inside.startsWith('..') && !isAbsolute(inside))) throw new ToolError('--engine must name a folder for the engine, not the figure\'s own folder or a parent of it. Try --engine ../rasm');
    if (existsSync(target) && !isEngine && (!statSync(target).isDirectory() || readdirSync(target).length)) {
      throw new ToolError(`${target} exists but is not a Rasm engine folder (it has no rasm.js). Point --engine at another folder, or remove that one.`);
    }
    const fresh = !isEngine || own || opt.force;
    if (fresh) { rmSync(target, { recursive: true, force: true }); mkdirSync(dirname(target), { recursive: true }); cpSync(ENGINE_DIR, target, { recursive: true }); }
    const rel = posix(relative(dir, target));
    importPath = `${rel.startsWith('.') ? rel : './' + rel}/rasm.js`;
    engineLine = own ? 'rasm/        the engine (a copy; leave it as it is)' : `(${fresh ? 'copied the engine to' : 'shares the engine already at'} ${shown(target)})`;
  }

  mkdirSync(dir, { recursive: true });
  const tdir = join(SKILL_DIR, 'templates');
  const js = (s) => JSON.stringify(s).slice(1, -1).replaceAll("'", "\\'");   // safe inside a single-quoted string
  const html = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  writeFileSync(join(dir, 'figure.js'), readFileSync(join(tdir, 'figure.js'), 'utf8')
    .replaceAll('__ID__', id).replaceAll('__TITLE__', js(title)).replaceAll('__STYLE__', style));
  writeFileSync(join(dir, 'index.html'), readFileSync(join(tdir, 'index.html'), 'utf8')
    .replaceAll('__ID__', id).replaceAll('__TITLE__', html(title)).replaceAll('__ENGINE__', importPath));

  const where = shown(dir);
  const arg = /\s/.test(where) ? JSON.stringify(where) : where;
  const run = selfCommand();
  say(`Created ${where === '.' ? 'in this folder:' : where + '/'}
  figure.js    the figure: this is the file to edit
  index.html   a page that mounts it
  ${engineLine}${id === slug ? '' : `
The figure id is "${id}": an id must start with a letter, so "fig-" was put in front of "${slug}".
Change it in figure.js if you like, or pass --id <name>.`}
Next:
  ${run} verify ${arg}    check it, then look at ${join(where, '.rasm', 'verify', 'sheet.png')}
  ${run} serve ${arg}     see it live in a browser`);
  return 0;
}

// ---------------------------------------------------------------------------------------------- serve, styles, doctor, version

/** The folder to serve: the figure's own, or a parent of it when its page reaches outside (an engine shared with --engine ../rasm). */
function serveRoot(dir) {
  let up = 0;
  try {
    const html = readFileSync(join(dir, 'index.html'), 'utf8');
    for (const m of html.matchAll(/['"]((?:\.\.\/)+)[^'"]*['"]/g)) up = Math.max(up, m[1].length / 3);
  } catch { /* no page of its own */ }
  let root = dir;
  for (let i = 0; i < up; i++) root = dirname(root);
  return root;
}

/** A folder that is not a figure but holds pages (a gallery, a site with figures in it), or null. */
function pagesFolder(target) {
  const abs = resolve(target || '.');
  try { if (!statSync(abs).isDirectory() || existsSync(join(abs, 'figure.js'))) return null; } catch { return null; }
  const has = (dir) => existsSync(join(dir, 'index.html'));
  if (has(abs)) return { dir: abs, pages: ['/'] };
  let pages = [];
  try { pages = readdirSync(abs, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules' && has(join(abs, e.name))).map((e) => `/${encodeURIComponent(e.name)}/`); } catch { /* unreadable */ }
  return pages.length ? { dir: abs, pages } : null;
}

async function cmdServe({ pos, opt }) {
  const port = opt.port === undefined ? 5391 : number(opt.port, 'port', { min: 0, max: 65535, int: true, eg: 8080 });
  const listen = async (routes) => {
    try { return await serve(routes, { port }); }
    catch (e) {
      if (e.code === 'EADDRINUSE') throw new ToolError(`Port ${port} is already in use (another \`rasm serve\`?). Pass another one: --port ${port + 1}, or --port 0 for any free port.`);
      if (e.code === 'EACCES') throw new ToolError(`Port ${port} needs administrator rights. Use a port above 1023: --port 5391`);
      throw e;
    }
  };
  // a folder of pages (a gallery of figures) is served as it is
  const site = pagesFolder(pos[0]);
  if (site) {
    const srv = await listen({ '/': site.dir });
    say(`Serving ${site.dir}`);
    for (const page of site.pages) say(`  ${srv.url}${page}`);
    say('Press Ctrl+C to stop.');
    await new Promise(() => {});
  }
  const fig = resolveFigure(pos[0] || '.');
  const root = serveRoot(fig.dir);
  const base = posix(relative(root, fig.dir)).split('/').filter(Boolean).map(encodeURIComponent).join('/');
  const path = base ? `/${base}/` : '/';
  const srv = await listen({ '/': root, '/__rasm/': ENGINE_DIR, '/__harness/': join(SKILL_DIR, 'scripts', 'harness') });
  say(`Serving ${root}`);
  say(existsSync(join(fig.dir, 'index.html')) ? `  the figure's own page:    ${srv.url}${path}` : '  (that folder has no index.html; use the address below)');
  say(`  with the skill's engine:  ${srv.url}/__harness/index.html?figure=${path}${encodeURIComponent(fig.name)}`);
  say('Add ?style=bits&theme=dark&demo=1 to the first address (&style=bits&... to the second) to try looks. Press Ctrl+C to stop.');
  await new Promise(() => {});
}

/** One line per style, read from the comments above each style in the engine. */
function styleNotes() {
  const notes = {};
  try {
    const src = readFileSync(join(ENGINE_DIR, 'src', 'styles.js'), 'utf8').split('\n');
    for (let i = 0; i < src.length; i++) {
      const m = /^\s*\/\/\s*\d+\.\s*([a-z]+):\s*(.+)$/.exec(src[i]);
      if (!m) continue;
      let text = m[2].trim();
      while (/^\s*\/\/\s{2,}\S/.test(src[i + 1] || '')) text += ' ' + src[++i].replace(/^\s*\/\/\s*/, '').trim();
      notes[m[1]] = text;
    }
  } catch { /* names only */ }
  return notes;
}

async function cmdStyles({ opt }) {
  const notes = styleNotes();
  if (opt.json) { say(JSON.stringify(STYLES.map((name) => ({ name, about: notes[name] || '' })), null, 2)); return 0; }
  for (const name of STYLES) say(`  ${name.padEnd(8)}${notes[name] || ''}`);
  say(`\nEvery figure works in every style, in light and dark. Try one: rasm shot <dir> -o out.png --style ${STYLES[2] || STYLES[0]} --theme dark`);
  say('See them all at once: rasm sheet <dir> -o sheet.png');
  return 0;
}

const engineVersion = () => { try { return /VERSION\s*=\s*['"]([^'"]+)['"]/.exec(readFileSync(join(ENGINE_DIR, 'src', 'figure.js'), 'utf8'))?.[1] || 'unknown'; } catch { return 'missing'; } };

async function cmdDoctor() {
  let ok = true;
  const row = (good, text) => { if (!good) ok = false; say(`  ${good ? 'ok  ' : 'FAIL'}  ${text}`); };
  const major = parseInt(process.versions.node, 10);
  row(major >= 22, `Node ${process.versions.node}${major >= 22 ? '' : ': version 22 or newer is needed (for the built-in WebSocket). Install it from https://nodejs.org'}`);
  const chrome = CDP.findChrome();
  row(!!chrome, chrome ? `Browser: ${chrome}` : 'No Chrome, Chromium, Edge or Brave found. Install one, or set RASM_CHROME to its executable path.');
  if (chrome && major >= 22) {
    try {
      const b = await CDP.launch();
      const p = await b.newPage({ width: 200, height: 200 });
      await p.goto('about:blank');
      const info = await p.eval('(() => { const c = document.createElement("canvas"); const gl = c.getContext("webgl2"); if (!gl) return null; const e = gl.getExtension("WEBGL_debug_renderer_info"); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : "WebGL2"; })()');
      await b.close();
      row(!!info, info ? `WebGL2: ${info}${/swiftshader|llvmpipe/i.test(info) ? ' (software rendering: correct, but slower)' : ''}` : 'The browser has no WebGL2 in headless mode. Try another browser with RASM_CHROME.');
    } catch (e) { row(false, `Could not drive the browser: ${e.message}${process.env.RASM_NO_SANDBOX ? '' : '\n        In a container or CI, set RASM_NO_SANDBOX=1.'}`); }
  }
  const ff = findFfmpeg();
  if (ff) {
    const can = Object.keys(FORMATS).filter((f) => ff.encoders.has(FORMATS[f].encoder));
    const cannot = Object.keys(FORMATS).filter((f) => !can.includes(f));
    say(`  ok    ffmpeg ${ff.version}: video export as ${can.join(', ') || 'nothing'}${cannot.length ? ` (this build cannot write ${cannot.join(', ')})` : ''}`);
  } else say('  note  ffmpeg not found (optional): `rasm video` can still write PNG frames with --frames <folder>');
  row(existsSync(join(ENGINE_DIR, 'rasm.js')) && existsSync(join(ENGINE_DIR, 'vendor', 'three.module.js')), `Engine ${engineVersion()}: ${ENGINE_DIR}`);
  say(ok ? '\nReady.' : '\nFix the lines marked FAIL, then run `rasm doctor` again.');
  return ok ? 0 : 2;
}

async function cmdVersion() {
  say(`rasm ${engineVersion()} (verifier ${V.VERIFIER_VERSION ?? 'unknown'}, node ${process.versions.node})`);
  return 0;
}

// ---------------------------------------------------------------------------------------------- main

const RUN = { new: cmdNew, verify: cmdVerify, shot: cmdShot, sheet: cmdSheet, video: cmdVideo, serve: cmdServe, styles: cmdStyles, doctor: cmdDoctor, version: cmdVersion };

async function main(argv) {
  let [cmd, ...rest] = argv;
  if (cmd === '--version' || cmd === '-v') cmd = 'version';
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    const topic = cmd === 'help' ? rest[0] : undefined;
    if (topic && !COMMANDS[topic]) throw new ToolError(`There is no command "${topic}". Commands: ${Object.keys(COMMANDS).join(', ')}.`);
    say(topic ? commandHelp(topic) : HELP);
    return 0;
  }
  if (!COMMANDS[cmd]) {
    const hint = nearest(cmd, Object.keys(COMMANDS));
    throw new ToolError(`Unknown command "${cmd}".${hint ? ` Did you mean \`rasm ${hint}\`?` : ''} Commands: ${Object.keys(COMMANDS).join(', ')}. Run \`rasm help\` for what each does.`);
  }
  const args = parse(rest, cmd);
  if (args.opt.help) { say(commandHelp(cmd)); return 0; }
  const most = COMMANDS[cmd].max ?? 1;
  if (args.pos.length > most) {
    const extra = args.pos.slice(most).join(' ');
    throw new ToolError(most ? `\`rasm ${cmd}\` takes one ${cmd === 'new' ? 'folder' : 'figure'}, so "${extra}" is one argument too many. Did an option lose its two dashes?\n${COMMANDS[cmd].usage}`
      : `\`rasm ${cmd}\` takes no arguments, got "${extra}".\n${COMMANDS[cmd].usage}`);
  }
  return (await RUN[cmd](args)) || 0;
}

let code = 2;
try {
  code = await main(process.argv.slice(2));
} catch (e) {
  if (e instanceof FigureError) { process.stderr.write(`rasm: ${e.message}\n`); code = 1; }
  else if (e instanceof ToolError || (CDP.CdpError && e instanceof CDP.CdpError)) process.stderr.write(`rasm: ${e.message}\n`);
  else process.stderr.write(`rasm: unexpected error (this is a bug in the tool, not in your figure)\n${e?.stack || e}\n`);
}
// Leave at once (timers inside the browser driver would keep a finished command alive), but only after
// everything printed has reached a pipe: process.exit() alone can cut long output short.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', () => {});
  await new Promise((done) => stream.write('', () => done()));
}
process.exit(code);
