// A Figure: one definition mounted in one element. It owns the scene, the camera, the clock, the look and the
// inspection API that the verifier reads. See ../rasm.js for the public entry and references/api.md for the guide.

import { Scene, OrthographicCamera, Vector3, Raycaster, Vector2, MathUtils, Matrix4 } from '../three.js';
import { Pipeline, LAYER } from './render.js';
import { sharedLineUniforms, TONE } from './lines.js';
import { sharedFillUniforms } from './fills.js';
import { Part, createKit, PATTERN_ID, closest } from './kit.js';
import { resolveLook, STYLE_NAMES, DEFAULT_ACCENT, hex, toHex, mix } from './styles.js';
import { States, introPose, ramp, pulse, clamp, lerp, EASE } from './anim.js';
import { attachPointer, watchVisibility, ORBIT } from './interact.js';
import * as S2 from './shapes.js';

export const VERSION = '0.1.0';

const VIEWS = { iso: [-45, 35.264], dimetric: [-45, 30], low: [-45, 20], high: [-45, 50], front: [-90, 0], side: [0, 0], top: [-90, 90] };
const INTROS = ['assemble', 'trace', 'wipe', 'pop', 'fade', 'rise', 'none'];
const DEF_KEYS = ['id', 'title', 'style', 'accent', 'theme', 'camera', 'stage', 'intro', 'duration', 'build', 'states', 'on', 'update', 'demo', 'cursor', 'fit', 'aspect', 'seed', 'hero'];

const NO_LIFT = [0, 0, 0];
const THEMES = ['auto', 'light', 'dark'];
const EVENTS = ['hover', 'leave', 'down', 'up', 'click'];
// what an author who guessed a handler name most likely meant
const EVENT_GUESS = { press: 'down', pressed: 'down', pointerdown: 'down', mousedown: 'down', touchstart: 'down', release: 'up', pointerup: 'up', mouseup: 'up', touchend: 'up',
  tap: 'click', pointerenter: 'hover', mouseenter: 'hover', mouseover: 'hover', enter: 'hover', over: 'hover', pointerleave: 'leave', mouseleave: 'leave', mouseout: 'leave', out: 'leave', exit: 'leave' };
const CAMERA_KEYS = ['view', 'azimuth', 'elevation', 'zoom'];
const FIT_KEYS = ['pad', 'include'];
const STAGE_KEYS = ['grid', 'footprint', 'seams'];

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
/** A value as it should read in a message: strings quoted, so "front" cannot pass for a name the engine knows. */
const show = (v) => { if (typeof v === 'function') return 'a function'; if (v === undefined) return 'undefined'; if (typeof v === 'number') return String(v); let t; try { t = JSON.stringify(v); } catch { t = String(v); } return t.length > 80 ? t.slice(0, 77) + '...' : t; };

/** Refuse a setting the engine does not know: a misspelt key would otherwise be ignored without a word. */
function onlyKeys(obj, known, what) {
  for (const key of Object.keys(obj)) {
    if (known.includes(key)) continue;
    const near = closest(key, known);
    throw new Error(`rasm: ${what} has an unknown setting "${key}".${near ? ` Did you mean "${near}"?` : ''} Settings of ${what}: ${known.join(', ')}.`);
  }
}

/**
 * Check a figure definition and return it. Throws with a plain-language message that says what to fix.
 * Everything the definition holds is checked here, before build() runs: a wrong name or a wrong shape of value is
 * refused with the field's name and what it takes, never ignored.
 */
export function figure(def) {
  if (def && def.__rasm) return def;
  if (!def || typeof def !== 'object') throw new Error('rasm: a figure module must export default a definition object: export default { id, build(k) { ... } }.');
  if (typeof def.id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(def.id)) throw new Error(`rasm: figure id must start with a lowercase letter and then use only lowercase letters, digits and dashes (for example "desk-lamp"), got ${JSON.stringify(def.id)}.`);
  if (typeof def.build !== 'function') throw new Error('rasm: figure needs a build(k) function that makes its parts.');
  for (const key of Object.keys(def)) {
    if (DEF_KEYS.includes(key)) continue;
    const near = closest(key, DEF_KEYS);
    throw new Error(`rasm: figure has an unknown field "${key}".${near ? ` Did you mean "${near}"?` : ''} Known fields: ${DEF_KEYS.join(', ')}.`);
  }
  if (def.title !== undefined && typeof def.title !== 'string') throw new Error(`rasm: title must be a string (the sentence a screen reader says), got ${show(def.title)}.`);
  if (def.style && typeof def.style === 'string' && !STYLE_NAMES.includes(def.style)) throw new Error(`rasm: there is no style "${def.style}". Styles: ${STYLE_NAMES.join(', ')}.`);
  if (def.style !== undefined && typeof def.style !== 'string' && !isObject(def.style)) throw new Error(`rasm: style must be a name (${STYLE_NAMES.join(', ')}) or an object like { extends: 'spot', plate: '#0b1020' }, got ${show(def.style)}.`);
  if (def.theme !== undefined && !THEMES.includes(def.theme)) throw new Error(`rasm: there is no theme ${show(def.theme)}. Themes: ${THEMES.join(', ')} (auto follows the visitor's system setting).`);
  if (def.accent !== undefined) { try { hex(def.accent); } catch { throw new Error(`rasm: accent ${show(def.accent)} is not a colour. Write it as '#rrggbb' (or '#rgb'), for example '#f5821f'.`); } }
  if (def.intro !== undefined) {
    if (typeof def.intro === 'string') { if (!INTROS.includes(def.intro)) throw new Error(`rasm: there is no intro "${def.intro}". Intros: ${INTROS.join(', ')}.`); }
    else if (isObject(def.intro)) checkIntro(def.intro, 'intro', true);
    else throw new Error(`rasm: intro must be a name (${INTROS.join(', ')}) or an object { ${INTRO_KEYS.join(', ')} }, got ${show(def.intro)}.`);
  }
  if (def.duration !== undefined && !(isNumber(def.duration) && def.duration > 0)) throw new Error(`rasm: duration must be a positive number of seconds, got ${show(def.duration)}.`);
  if (def.camera !== undefined) {
    const c = def.camera;
    if (!isObject(c)) throw new Error(`rasm: camera must be an object such as { view: 'front' } or { azimuth: -30, elevation: 25, zoom: 1.2 }, got ${show(c)}.${typeof c === 'string' && Object.hasOwn(VIEWS, c) ? ` For that view write camera: { view: '${c}' }.` : ''}`);
    onlyKeys(c, CAMERA_KEYS, 'camera');
    if (c.view !== undefined && !(typeof c.view === 'string' && Object.hasOwn(VIEWS, c.view))) throw new Error(`rasm: there is no camera view ${show(c.view)}. Views: ${Object.keys(VIEWS).join(', ')}.`);
    if (c.azimuth !== undefined && !isNumber(c.azimuth)) throw new Error(`rasm: camera.azimuth must be a number of degrees (-45 looks from the front right), got ${show(c.azimuth)}.`);
    if (c.elevation !== undefined && !(isNumber(c.elevation) && c.elevation >= 0 && c.elevation <= 90)) throw new Error(`rasm: camera.elevation must be a number of degrees from 0 (eye level) to 90 (straight down), got ${show(c.elevation)}.`);
    if (c.zoom !== undefined && !(isNumber(c.zoom) && c.zoom > 0)) throw new Error(`rasm: camera.zoom must be a number above 0 (1 fits the figure to the frame, 2 is twice as close), got ${show(c.zoom)}.`);
  }
  if (def.fit !== undefined) {
    const fit = def.fit;
    if (!isObject(fit)) throw new Error(`rasm: fit must be an object such as { pad: 0.2, include: [[0, 0, 5]] }, got ${show(fit)}.`);
    onlyKeys(fit, FIT_KEYS, 'fit');
    if (fit.pad !== undefined && !(isNumber(fit.pad) && fit.pad >= 0)) throw new Error(`rasm: fit.pad must be a number, zero or more (the default 0.14 leaves 14% of the figure's size free on every side), got ${show(fit.pad)}. To come closer use camera: { zoom }.`);
    if (fit.include !== undefined) {
      const point = (q) => Array.isArray(q) && q.length === 3 && q.every(isNumber);
      if (!Array.isArray(fit.include) || !fit.include.every(point)) throw new Error(`rasm: fit.include must be a list of points, each [x, y, z], as in include: [[0, 0, 5]], got ${show(fit.include)}.${point(fit.include) ? ' One point still needs the outer brackets: include: [[x, y, z]].' : ''}`);
    }
  }
  if (def.stage !== undefined && typeof def.stage !== 'boolean') {
    const st = def.stage;
    if (!isObject(st)) throw new Error(`rasm: stage must be false (no floor grid, no footprint) or an object { ${STAGE_KEYS.join(', ')} }, got ${show(st)}.`);
    onlyKeys(st, STAGE_KEYS, 'stage');
    if (st.grid !== undefined && typeof st.grid !== 'boolean' && !(isNumber(st.grid) && st.grid > 0)) throw new Error(`rasm: stage.grid must be true, false or the size of one square of the grid (a number above 0), got ${show(st.grid)}.`);
    if (st.footprint !== undefined && typeof st.footprint !== 'boolean' && !(isNumber(st.footprint) && st.footprint > 0)) throw new Error(`rasm: stage.footprint must be true, false or its margin around the figure (a number above 0), got ${show(st.footprint)}.`);
    if (st.seams !== undefined && typeof st.seams !== 'boolean') throw new Error(`rasm: stage.seams must be true or false, got ${show(st.seams)}.`);
  }
  if (def.states !== undefined) {
    if (!isObject(def.states)) throw new Error(`rasm: states must be an object of named states, such as { open: { mode: 'tween', dur: 0.6 }, count: { mode: 'step' } }, got ${show(def.states)}.`);
    new States(def.states);   // every state is checked now, not after build() has run
  }
  if (def.on !== undefined) {
    if (!isObject(def.on)) throw new Error(`rasm: on must be an object of handlers, such as { click(id, s) { s.toggle('open'); } }, got ${show(def.on)}.`);
    for (const [kind, handler] of Object.entries(def.on)) {
      if (!EVENTS.includes(kind)) {
        const meant = EVENT_GUESS[kind.toLowerCase()] || closest(kind, EVENTS);
        throw new Error(`rasm: on.${kind} is not an event, so it would never be called. Events: ${EVENTS.join(', ')}.${meant ? ` Did you mean on.${meant}?` : ''}${meant === 'down' ? ' (A press is on.down, then on.up; update(f) reads it with f.press(id).)' : ''}`);
      }
      if (typeof handler !== 'function') throw new Error(`rasm: on.${kind} must be a function, on: { ${kind}(id, s) { ... } }, got ${show(handler)}.`);
    }
  }
  if (def.update !== undefined && typeof def.update !== 'function') throw new Error(`rasm: update must be a function, update(f) { ... }, got ${show(def.update)}.`);
  if (def.hero !== undefined && def.hero !== false) throw new Error(`rasm: in the definition, hero can only be false (a still with no interactive part), got ${JSON.stringify(def.hero)}. To make a part the hero, call .hero() on it in build().`);
  if (def.demo !== undefined && !Array.isArray(def.demo)) throw new Error(`rasm: demo must be a list of steps like [{ at: 2, click: "lid" }], got ${show(def.demo)}.`);
  if (def.aspect !== undefined && !(isNumber(def.aspect) && def.aspect > 0) && !(typeof def.aspect === 'string' && /^\s*\d+(\.\d+)?\s*(\/\s*\d+(\.\d+)?\s*)?$/.test(def.aspect))) throw new Error(`rasm: aspect must be the frame's width / height, such as '4 / 3' or '1 / 1', got ${show(def.aspect)}.`);
  if (def.seed !== undefined && !isNumber(def.seed)) throw new Error(`rasm: seed must be a number, got ${show(def.seed)}.`);
  return Object.freeze({ ...def, __rasm: true });
}

const registry = () => {
  const g = globalThis;
  if (!g.__rasm) g.__rasm = { version: VERSION, figures: [] };
  return g.__rasm;
};

export class Figure {
  /**
   * @param {HTMLElement} container
   * @param {object} def   from figure()
   * @param {object} opts  { style, theme, accent, demo, loop, cursor, reduced, t, stage, orbit, transparent, dpr, url, interactive }
   */
  constructor(container, def, opts = {}) {
    // `cursor` (the drawn pointer of the scripted demo) is read here and kept out of the checked definition
    const cursorDef = def && typeof def === 'object' ? def.cursor : undefined;
    if (def && typeof def === 'object' && !def.__rasm && 'cursor' in def) { const { cursor, ...rest } = def; def = rest; }
    if (!def || !def.__rasm) def = figure(def);
    this.def = def;
    this.container = container;
    const q = opts.url === false || typeof location === 'undefined' ? new URLSearchParams() : new URLSearchParams(location.search);
    const pick = (key, fallback) => (opts[key] !== undefined ? opts[key] : q.has(key) ? q.get(key) : fallback);
    const flag = (key, fallback) => { const v = pick(key, fallback); return v === true || v === '1' || v === 'true' || v === ''; };

    this.styleName = pick('style', def.style || 'ink');
    this.themePref = pick('theme', def.theme || 'auto');
    this.accentHex = (() => { const a = pick('accent', def.accent || DEFAULT_ACCENT); return a[0] === '#' || Array.isArray(a) ? a : '#' + a; })();
    this.demoOn = flag('demo', false);
    this.loopOn = pick('loop', '1') !== '0' && pick('loop', true) !== false;   // a demo starts again at `duration`
    this.cursorKind = cursorKind(pick('cursor', cursorDef === undefined ? 'hand' : cursorDef));
    this.stageOn = pick('stage', '1') !== '0' && pick('stage', true) !== false;
    this.orbitOn = pick('orbit', '1') !== '0' && pick('orbit', true) !== false;
    this.transparent = flag('transparent', false);
    this.interactive = opts.interactive !== false;
    this.dprCap = parseFloat(pick('dpr', 0)) || 0;
    const media = (m) => typeof matchMedia !== 'undefined' && matchMedia(m).matches;
    this.reduced = opts.reduced !== undefined ? !!opts.reduced : q.has('reduced') ? q.get('reduced') !== '0' : media('(prefers-reduced-motion: reduce)');
    const frozen = pick('t', null);
    this.frozenAt = frozen === null || frozen === undefined ? null : parseFloat(frozen);

    // ---- DOM
    container.classList.add('rasm');
    if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;outline:none;';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', def.title || def.id.replace(/-/g, ' '));
    if (!container.style.aspectRatio && container.clientHeight < 8) container.style.aspectRatio = String(def.aspect || '4 / 3');
    container.appendChild(canvas);
    this.canvas = canvas;
    this.cursor = makeCursor();
    container.appendChild(this.cursor);

    // ---- scene
    this.pipe = new Pipeline(canvas);
    this.scene = new Scene();
    this.lineUniforms = sharedLineUniforms();
    this.fillUniforms = sharedFillUniforms();
    this.lineUniforms.uDepth.value = this.pipe.depthRT.depthTexture;
    this.lineUniforms.uDepthExact.value = this.pipe.seams.depthTexture;
    this.lineUniforms.uDepthSolid.value = this.pipe.depthSolidRT.depthTexture;
    this.lineUniforms.uIds.value = this.pipe.seams.target.texture;
    this.allParts = []; this.named = new Map(); this.heroes = new Map();
    this.root = null;
    this.root = new Part(this, null);
    this.scene.add(this.root.node);
    this.warnings = [];

    const kit = createKit(this);
    this.kit = kit;
    this.phase = 'build';   // which of the author's functions is running: parts refuse calls that do not belong there
    try { this.refs = def.build(kit) || {}; } catch (e) { this.fail(e); throw e; } finally { this.phase = null; }
    this.userParts = this.allParts.filter((p) => p !== this.root);
    if (!this.userParts.some((p) => p.kind !== 'group')) { const e = new Error('rasm: build(k) made no parts. Create at least one solid, for example k.box(2, 2, 1).'); this.fail(e); throw e; }

    // ---- camera
    const cam = def.camera || {};
    const view = VIEWS[cam.view || 'iso'];
    if (!view) throw new Error(`rasm: there is no camera view "${cam.view}". Views: ${Object.keys(VIEWS).join(', ')}.`);
    this.baseAz = cam.azimuth ?? view[0];
    this.baseEl = cam.elevation ?? view[1];
    this.baseZoom = cam.zoom ?? 1;
    this.orbit = { az: 0, el: 0, zoom: 1 };
    this.camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
    this.camera.up.set(0, 0, 1);

    // ---- states, intro, stage
    this.states = new States(def.states || {});
    this.stage = { grid: null, footprint: null };
    this.layout();          // rest bounds, intro schedule, stage parts, camera fit target
    this.loadDemo();

    // ---- look, size
    this.mq = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: dark)') : null;
    this.onScheme = () => { if (this.themePref === 'auto') { this.applyLook(); this.render(); } };
    this.mq?.addEventListener?.('change', this.onScheme);
    this.applyLook();
    this.resize();
    // frame(), not render(): the camera and the line scale depend on the size, and a paused figure has no clock to redo them
    this.ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { if (this.resize()) this.frame(this.t); }) : null;
    this.onContextRestored = () => this.frame(this.t);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    this.ro?.observe(container);

    // ---- clock
    this.t = 0; this.playing = false; this.raf = 0; this.lastWall = 0; this.frames = 0;
    this.pointer = { x: -1, y: -1, inside: false, hover: null, down: false };
    if (this.interactive) this.detach = attachPointer(this);

    const reg = registry();
    reg.figures.push(this);
    reg.last = this;
    if (this.frozenAt !== null) this.seek(this.frozenAt);
    else { this.seek(this.reduced ? this.introEnd : 0); this.play(); }
    this.ready = true;
    container.dispatchEvent(new CustomEvent('rasm:ready', { detail: this, bubbles: true }));
  }

  fail(e) {
    this.error = String(e?.message || e);
    this.container.setAttribute('data-rasm-error', this.error);
    registry().error = this.error;
  }

  // ------------------------------------------------------------------ layout

  /** Measure the rest pose, schedule the intro, build the stage. */
  layout() {
    const def = this.def;
    for (const p of this.allParts) { p.resetFrame(); p.sync(); }
    this.root.node.updateWorldMatrix(true, true);
    const b = this.restBounds = this.measure();
    const size = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
    this.extent = Math.max(size[0], size[1], size[2], 1e-6);

    // intro schedule: which part enters when, from where, and how far it travels
    const intro = typeof def.intro === 'string' ? { type: def.intro } : def.intro || {};
    const type = intro.type || 'assemble';
    checkIntro(intro, 'intro', true);
    const dur = intro.dur ?? (type === 'trace' ? 0.9 : type === 'wipe' ? 1.2 : 0.6);
    const lead = intro.delay ?? 0.15;
    const units = [];
    const walk = (p, covered) => {
      const own = !!p.introOpt;
      if (!covered && !p.isGuide && (own || (p.kind !== 'group' && p !== this.root))) units.push(p);
      for (const c of p.children) walk(c, covered || own);
    };
    walk(this.root, false);
    const cam = this.cameraBasis();
    const flat = (p) => span2(p, cam.right, cam.up);
    // Every staggered intro goes from the ground up, the way the real thing is built (parts at one height: in build order).
    const keyed = units.map((p, i) => ({ p, i, z: Math.round(p.bounds().min[2] * 1e3) / 1e3 }));
    if (type !== 'wipe' && type !== 'none') keyed.sort((a, c) => a.z - c.z || a.i - c.i);
    // only parts that wait for their turn take a place in the queue (not those with their own delay, or with no intro)
    const queued = (p) => (p.introOpt?.type || type) !== 'none' && p.introOpt?.delay === undefined;
    const n = keyed.filter(({ p }) => queued(p)).length;
    const gap = type === 'wipe' || n < 2 ? 0 : intro.stagger ?? Math.min(0.11, 1.15 / (n - 1));
    // Room to travel: the frame is fitted to the rest pose with `fit.pad` of margin on every side, so a part that
    // starts further out than about 70% of that margin would be cut off. The default distance never is.
    const fb = span2(this.root, cam.right, cam.up, true);
    for (const q of def.fit?.include || []) {
      const x = q[0] * cam.right.x + q[1] * cam.right.y + q[2] * cam.right.z, y = q[0] * cam.up.x + q[1] * cam.up.y + q[2] * cam.up.z;
      fb[0] = Math.min(fb[0], x); fb[1] = Math.max(fb[1], x); fb[2] = Math.min(fb[2], y); fb[3] = Math.max(fb[3], y);
    }
    const slack = (def.fit?.pad ?? 0.14) * 0.7;
    const mx = (fb[1] - fb[0]) * slack, my = (fb[3] - fb[2]) * slack;
    const room = (p, v) => {
      const box = flat(p);
      const fr = v[0] * cam.right.x + v[1] * cam.right.y + v[2] * cam.right.z, fu = v[0] * cam.up.x + v[1] * cam.up.y + v[2] * cam.up.z;
      let d = Infinity;
      if (fr > 1e-6) d = Math.min(d, (fb[1] + mx - box[1]) / fr); else if (fr < -1e-6) d = Math.min(d, (box[0] - fb[0] + mx) / -fr);
      if (fu > 1e-6) d = Math.min(d, (fb[3] + my - box[3]) / fu); else if (fu < -1e-6) d = Math.min(d, (box[2] - fb[2] + my) / -fu);
      return Math.max(0, d);
    };
    let end = 0, rank = 0;
    keyed.forEach(({ p }) => {
      const o = p.introOpt || {};
      if (p.introOpt) checkIntro(o, p.id ? `the intro of part "${p.id}"` : "a part's intro", false);
      const kind = o.type || type;
      const from = unit3(o.from || intro.from || [0, 0, 1]);
      const rec = {
        type: kind,
        delay: o.delay ?? lead + (queued(p) ? rank++ : rank) * gap,
        dur: o.dur ?? (o.type && o.type !== type ? (kind === 'trace' ? 0.9 : kind === 'wipe' ? 1.1 : 0.6) : dur),
        from,
        sweep: kind === 'wipe' && !o.type,     // one curtain across the whole figure, not one per part
      };
      const wish = this.extent * 0.12;
      rec.dist = o.dist ?? intro.dist ?? (kind === 'rise' ? Math.min(wish, room(p, [0, 0, -1]) / 0.35) : kind === 'assemble' ? Math.min(wish, room(p, from)) : wish);
      p.introRec = rec;
      if (rec.type !== 'none') end = Math.max(end, rec.delay + rec.dur);
    });
    this.introLead = lead;
    this.introEnd = end;
    this.duration = def.duration ?? this.defaultDuration();
    if (!(this.duration > 0) || !Number.isFinite(this.duration)) throw new Error(`rasm: duration must be a positive number of seconds, got ${JSON.stringify(def.duration)}.`);

    // stage
    const st = def.stage === false ? {} : { grid: true, footprint: true, ...(def.stage || {}) };
    for (const key of ['grid', 'footprint']) if (this.stage[key]) { this.stage[key].node.removeFromParent(); this.stage[key] = null; }
    const cx = (b.min[0] + b.max[0]) / 2, cy = (b.min[1] + b.max[1]) / 2, z0 = b.min[2];
    const span = Math.max(size[0], size[1]);
    if (st.grid) {
      const step = typeof st.grid === 'number' ? st.grid : niceStep(span / 5);
      const half = Math.ceil((span * 1.6) / step) * step;
      const lines = [];
      for (let v = -half; v <= half + 1e-9; v += step) { lines.push([[v, -half, 0], [v, half, 0]], [[-half, v, 0], [half, v, 0]]); }
      const g = this.kit.strokes(lines, { tone: 'guide' }).at(Math.round(cx / step) * step, Math.round(cy / step) * step, z0).fade(half * 1.02);
      g.isGuide = true; g.introRec = { type: 'fade', delay: 0, dur: 0.6 };
      g.lines.renderOrder = g.echo.renderOrder = -2;   // under every line of the object, whatever their depth order
      this.stage.grid = g;
    }
    if (st.footprint) {
      const m = typeof st.footprint === 'number' ? st.footprint : span * 0.1;
      const w = size[0] + 2 * m, h = size[1] + 2 * m;
      const f = this.kit.outline(S2.rrect(w, h, Math.min(w, h) * 0.12, 10), { tone: 'detail' }).at(cx, cy, z0).dash(6, 5);
      f.isGuide = true; f.isFootprint = true; f.introRec = { type: 'trace', delay: 0.05, dur: 0.9 };
      f.lines.renderOrder = f.echo.renderOrder = -1;
      this.stage.footprint = f;
    }
    // When the stage enters. With a moving intro the ground is there first and the parts land on it. With a drawn
    // intro the faces hide what is behind them from the start, so the ground comes last: no blank silhouettes in the grid.
    {
      const g = this.stage.grid, fp = this.stage.footprint, e = this.introEnd, body = Math.max(0, e - this.introLead);
      const drawn = type === 'trace' || type === 'wipe' || type === 'fade';
      if (g) g.introRec = type === 'none' ? { type: 'none' } : drawn ? { type: 'fade', delay: this.introLead + body * 0.55, dur: Math.max(0.3, body * 0.45) } : { type: 'fade', delay: 0, dur: 0.6 };
      if (fp) fp.introRec = type === 'none' ? { type: 'none' } : type === 'wipe' ? { type: 'wipe', delay: this.introLead, dur, sweep: true }
        : drawn ? { type: 'trace', delay: this.introLead + body * 0.5, dur: Math.max(0.4, body * 0.5) } : { type: 'trace', delay: 0.05, dur: 0.9 };
      for (const q of [g, fp]) if (q && q.introRec.type !== 'none') this.introEnd = Math.max(this.introEnd, q.introRec.delay + q.introRec.dur);
      if (def.duration === undefined) this.duration = this.defaultDuration();
    }
    this.root.node.updateWorldMatrix(true, true);
    this.fitTarget = null;
  }

  /**
   * The loop length when the figure does not give one: the intro and a pause, and long enough for every demo step
   * plus the loop's ending, so an author who writes a demo never has to do that sum.
   */
  defaultDuration() {
    let d = Math.max(this.introEnd + 2.5, 4);
    const demo = this.def.demo;
    if (Array.isArray(demo)) {
      let end = 0;
      for (const s of demo) {
        if (!s || typeof s.at !== 'number') continue;
        const len = typeof s.dur === 'number' ? s.dur : s.hold !== undefined ? 0.8 : s.turn !== undefined ? 0.9 : 0.3;
        end = Math.max(end, s.at + len + (s.turn !== undefined ? s.stay ?? 0.7 : 0));
      }
      const out = clamp(this.introEnd * 0.45, 0.45, 0.9);
      d = Math.max(d, Math.ceil((end + out + 0.8) * 2) / 2);
    }
    return d;
  }

  /** Bounds of everything the author made (stage guides excluded), at the current pose. */
  measure() {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    this.root.eachPoint((x, y, z) => {
      if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x;
      if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y;
      if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z;
    }, { skipGuides: true });
    for (const p of this.def.fit?.include || []) for (let c = 0; c < 3; c++) { if (p[c] < min[c]) min[c] = p[c]; if (p[c] > max[c]) max[c] = p[c]; }
    return { min, max };
  }

  // ------------------------------------------------------------------ camera

  /** The camera's elevation in use, in degrees: the figure's own angle plus any turn of the hand, kept within 0..90. */
  get elevation() { return clamp(this.baseEl + this.orbit.el, 0, 90); }

  cameraBasis() {
    const az = MathUtils.degToRad(this.baseAz + this.orbit.az);
    const el = MathUtils.degToRad(this.elevation);
    const dir = new Vector3(Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)); // from target to camera
    // right and up in closed form, so a true elevation (0 degrees) and a true plan (90) are as valid as any angle
    const right = new Vector3(-Math.sin(az), Math.cos(az), 0);
    const up = new Vector3(-Math.sin(el) * Math.cos(az), -Math.sin(el) * Math.sin(az), Math.cos(el));
    return { dir, right, up };
  }

  /** Frame the rest pose (plus fit.include points) with padding, for the rest camera angle. */
  fit() {
    for (const p of this.allParts) { p.resetFrame(); p.sync(); }
    this.root.node.updateWorldMatrix(true, true);
    // every point of the rest pose, kept so a turned view can be framed without touching the animated pose
    const pts = [];
    this.root.eachPoint((x, y, z) => { pts.push(x, y, z); }, { skipGuides: true });
    for (const p of this.def.fit?.include || []) pts.push(p[0], p[1], p[2]);
    this.fitPoints = Float32Array.from(pts);
    // the dashed footprint is part of the picture too: it may not be cut by the frame
    const foot = [];
    if (this.stage.footprint && this.stageOn) this.stage.footprint.eachPoint((x, y, z) => { foot.push(x, y, z); });
    this.footPoints = Float32Array.from(foot);
    const b = this.measure();
    const saved = this.orbit;
    this.orbit = { ...saved, az: 0, el: 0 };
    const rest = this.cameraBasis();
    this.orbit = saved;
    const e = this.extents(rest);
    const pad = this.def.fit?.pad ?? 0.14;
    const aspect = this.pipe.cssW / this.pipe.cssH;
    this.fitTarget = {
      pad, viewH: Math.max(Math.max(e.h, e.w / aspect) * (1 + 2 * pad), this.footNeed(rest, e, aspect)),
      radius: Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) * 2.5 + this.extent * 6,
    };
  }

  /**
   * The view height that keeps the stage footprint inside the frame with a little air, when the view is centred
   * on the object (centre e.cx, e.cy). 0 when there is no footprint. The object's own padding usually covers it;
   * this matters for low, wide objects and for cameras near the ground, where the outline reaches past the object.
   */
  footNeed(B, e, aspect) {
    const P = this.footPoints;
    if (!P || !P.length) return 0;
    let hw = 0, hh = 0;
    for (let i = 0; i < P.length; i += 3) {
      const px = P[i] * B.right.x + P[i + 1] * B.right.y + P[i + 2] * B.right.z;
      const py = P[i] * B.up.x + P[i + 1] * B.up.y + P[i + 2] * B.up.z;
      hw = Math.max(hw, Math.abs(px - e.cx)); hh = Math.max(hh, Math.abs(py - e.cy));
    }
    return 2 * Math.max(hh, hw / aspect) * 1.06;
  }

  /** Extents of the rest pose as seen along a camera basis: centre (cx, cy) and size (w, h) in the view plane. */
  extents(B) {
    const P = this.fitPoints;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < P.length; i += 3) {
      const px = P[i] * B.right.x + P[i + 1] * B.right.y + P[i + 2] * B.right.z;
      const py = P[i] * B.up.x + P[i + 1] * B.up.y + P[i + 2] * B.up.z;
      if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
    }
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: (x1 - x0) || 1, h: (y1 - y0) || 1 };
  }

  placeCamera() {
    if (!this.fitTarget) this.fit();
    const { viewH, radius, pad } = this.fitTarget;
    const zoom = this.baseZoom * this.orbit.zoom;
    const aspect = this.pipe.cssW / this.pipe.cssH;
    // Frame the rest pose from wherever the camera is now. A long or flat object is wider from some angles than
    // from the rest angle, so a turned view pulls back just enough (never pushes in) and stays centred.
    const B = this.cameraBasis();
    const e = this.extents(B);
    const h = Math.max(viewH, Math.max(e.h, e.w / aspect) * (1 + 2 * pad), this.footNeed(B, e, aspect)) / zoom, w = h * aspect;
    const cam = this.camera;
    cam.left = -w / 2; cam.right = w / 2; cam.top = h / 2; cam.bottom = -h / 2;
    cam.near = 0.01; cam.far = radius * 2;
    const b = this.restBounds;
    const mid = new Vector3((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
    const target = new Vector3().addScaledVector(B.right, e.cx).addScaledVector(B.up, e.cy).addScaledVector(B.dir, mid.dot(B.dir));
    cam.position.copy(target).addScaledVector(B.dir, radius);
    cam.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(B.right, B.up, B.dir));   // not lookAt: that has no answer straight down
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    this.viewH = h;
    this.lineUniforms.uPxPerUnit.value = this.pipe.cssH / h;
    // a line is hidden when it lies more than half a device pixel (measured as depth) behind what covers it
    this.lineUniforms.uDepthBias.value = (0.5 * h) / (this.pipe.cssH * this.pipe.dpr) / (cam.far - cam.near);
    // seen from eye level the floor grid and the footprint are edge-on stripes: let them go below about 10 degrees
    this.lineUniforms.uGuideFade.value = clamp((this.elevation - 2) / 8);
    // seam lines take the crease tone of the current look
    const L = this.lineUniforms, c = L.uColors.value[1];
    this.pipe.seamLook = this.def.stage?.seams === false ? null : { color: [c.x, c.y, c.z], alpha: L.uAlphas.value[1], width: L.uWidths.value[1], viewH: h };
  }

  // ------------------------------------------------------------------ look

  get theme() {
    if (this.themePref === 'light' || this.themePref === 'dark') return this.themePref;
    return this.mq?.matches ? 'dark' : 'light';
  }

  applyLook() {
    const def = this.def;
    const styleArg = typeof def.style === 'object' && this.styleName === def.style ? def.style : this.styleName;
    const look = this.look = resolveLook(styleArg, this.theme, this.accentHex);
    if (this.transparent) look.plateAlpha = 0;
    const L = this.lineUniforms, F = this.fillUniforms;
    const order = ['contour', 'crease', 'detail', 'guide', 'accent', 'ink'];
    order.forEach((name, i) => {
      const tn = look.tones[name];
      L.uColors.value[i].set(tn.color[0], tn.color[1], tn.color[2]);
      L.uAlphas.value[i] = tn.alpha ?? 1;
      L.uWidths.value[i] = tn.width ?? 1.2;
    });
    if (look.hidden) { L.uHidden.value.set(look.hidden.alpha, look.hidden.dash, look.hidden.gap); L.uHiddenColor.value.set(...look.hidden.color); }
    else L.uHidden.value.set(0, 0, 0);
    L.uSketch.value = look.sketch ? look.sketch.amp : 0;
    L.uPress.value = look.sketch ? look.sketch.press : 0;
    L.uOver.value = look.sketch ? look.sketch.overshoot ?? 0 : 0;
    L.uSeed.value = def.seed ?? 1;
    F.uPlate.value.set(...look.plate);
    F.uSeed.value = def.seed ?? 1;
    const steps = look.fill.steps || [0.6, 0.02];
    F.uSteps.value.set(steps[0], steps[1]);
    this.container.style.background = look.plateAlpha > 0 ? toHex(look.plate) : 'transparent';
    this.hasGlow = false;
    this.allParts.forEach((p, i) => { p.paintIndex = i; p.patternDone = null; this.paint(p); });
    this.container.setAttribute('data-rasm-style', look.name);
    this.container.setAttribute('data-rasm-theme', look.theme);
  }

  /** Push the look into one part's materials. */
  paint(p) {
    const look = this.look;
    const hero = p.accented;
    const mode = p.fillMode;
    // a part painted with the solid accent fill takes the hero's line tone (ink on top of the colour);
    // an accent part with no such fill (a stroke, a ghost, a style with no hero fill) is drawn in the accent tone
    const solid = !!p.fill && !!look.hero.fill && ((hero && mode === 'auto') || mode === 'accent');
    if (p.lines) {
      const force = p.isFootprint && look.stage.footprintTone ? TONE[look.stage.footprintTone]
        : p.toneForce ? TONE[p.toneForce] : solid ? TONE[look.hero.line] ?? TONE.ink : hero || mode === 'accent' ? TONE.accent : -1;
      const isGuideGrid = p.isGuide && !p.isFootprint;
      const width = p.widthScale * ((hero || mode === 'accent') && !p.toneForce ? look.hero.width ?? 1 : 1);
      for (const m of [p.lines.material, p.echo.material]) {
        m.uniforms.uForceTone.value = force;
        m.uniforms.uWidthScale.value = width;
        m.uniforms.uDash.value.set(p.dashes ? p.dashes[0] : 0, p.dashes ? p.dashes[1] : 0);
        m.uniforms.uOccluded.value = p.isGuide ? 2 : 1;        // the floor grid never shows through objects, even in x-ray
      }
      p.echo.userData.on = !!(look.sketch && look.sketch.passes > 1) && !isGuideGrid;
      if (p.isGuide) {
        const on = this.stageOn && (p.isFootprint ? !!look.stage.footprint : look.stage.grid > 0);
        p.guideOn = on;
        if (p.isFootprint && look.stage.footprint) for (const m of [p.lines.material, p.echo.material]) m.uniforms.uDash.value.set(look.stage.footprint[0], look.stage.footprint[1]);
      }
    }
    if (p.fill) {
      const u = p.fill.material.uniforms;
      // a pattern is printed on faces the style paints (not on a custom colour, a solid ink part or a quiet guide part)
      let patterned = !!look.pattern && p.patternOpt !== false && !p.decal
        && (mode === 'auto' || mode === 'plate' || mode === 'accent') && p.toneForce !== 'guide';
      p.fill.visible = mode !== 'none';
      u.uShade.value = 0;
      const ramp = (r) => { u.uShade.value = 1; r.forEach((c, i) => u.uRamp.value[i].set(c[0], c[1], c[2])); };
      const flat = (c) => { u.uShade.value = 0; u.uColor.value.set(c[0], c[1], c[2]); };
      let glow = false;
      if (solid) {
        // the hero keeps its own three tones in every style, so a solid accent part still shows its form
        if (look.hero.ramp) ramp(look.hero.ramp); else flat(look.hero.fill);
        patterned = patterned && look.pattern.type === 'hatch';
        glow = true;
      } else if (mode === 'plate') flat(look.plate);
      else if (mode === 'ink') flat(look.inkFill || look.tones.contour.color);
      // 'shade' is dark in every theme (a tyre, an opening, dark glass). On a light page that is the ink colour.
      // On a dark page ink is nearly white, which would turn a hollow into a highlight: there it is a graphite,
      // a third of the way from the plate to the ink.
      else if (mode === 'shade') { const ink = look.inkFill || look.tones.contour.color; flat(look.theme === 'dark' ? mix(look.plate, ink, 0.3) : ink); }
      else if (typeof mode === 'string' && mode[0] === '#') flat(hex(mode));
      else if (look.fill.shade) ramp(look.fill.ramp);
      else flat(look.plate);

      if (patterned) {
        const pat = { ...look.pattern, ...(typeof p.patternOpt === 'object' ? p.patternOpt : {}) };
        // a part may switch between wall patterns (bits, digits, cells, dots) but not turn hatching into print or back
        if ((pat.type === 'hatch') !== (look.pattern.type === 'hatch')) pat.type = look.pattern.type;
        p.patternSpec = pat;
        u.uPattern.value = PATTERN_ID[pat.type] || 0;
        const tinted = (hero || mode === 'accent') && look.hero.hatch;
        const ink = tinted ? look.hero.hatch : pat.ink;
        u.uInk.value.set(ink[0], ink[1], ink[2]);
        u.uInkAlpha.value = pat.alpha ?? 1;
        u.uCells.value = pat.cells ?? 0.42;
        if (pat.type === 'hatch') {
          // each part is hatched at its own slightly different angle, as a hand would
          const n = Math.sin((p.paintIndex ?? 0) * 12.9898 + (this.def.seed ?? 1) * 4.1) * 43758.5453;
          const jitter = (n - Math.floor(n) - 0.5) * 2 * (pat.jitter ?? 7);
          u.uHatch.value.set(MathUtils.degToRad((pat.angle ?? 52) + jitter), pat.spacing ?? 4.6, pat.width ?? 0.95, tinted ? look.hero.hatchBias ?? 0 : 0);
        }
      } else { u.uPattern.value = 0; p.patternSpec = null; }

      p.fill.layers.set(p.hitOnly ? LAYER.hit : p.occlude ? LAYER.fill : LAYER.soft);
      p.fading = false;                        // layers start again from here; frame() moves a fading part (updateOcclusion)
      if (glow && !p.hitOnly && (look.hero.glow.strength > 0 || look.dots)) { p.fill.layers.enable(LAYER.glow); this.hasGlow = true; }
    }
  }

  // ------------------------------------------------------------------ size

  resize() {
    const w = Math.max(2, this.container.clientWidth), h = Math.max(2, this.container.clientHeight);
    const dpr = this.dprCap || Math.min(globalThis.devicePixelRatio || 1, 2);
    const changed = this.pipe.setSize(w, h, dpr);
    if (!changed) return false;
    this.lineUniforms.uRes.value.set(this.pipe.width, this.pipe.height);
    this.lineUniforms.uDpr.value = this.pipe.dpr;
    this.fillUniforms.uDpr.value = this.pipe.dpr;
    if (this.pipe.limited) {
      const { asked, got } = this.pipe.limited;
      this.warn(`the browser limits a drawing to ${got[0]} x ${got[1]} px; ${asked[0]} x ${asked[1]} was asked for, so the figure is drawn at device pixel ratio ${Math.floor(this.pipe.dpr * 100) / 100} and scaled up. Ask for a smaller size or ratio.`);
    }
    this.fitTarget = null;
    return true;
  }

  // ------------------------------------------------------------------ demo

  /**
   * Read the `demo` list: check every step, turn it into timed events on the states (the same events a real pointer
   * makes) and into the path of the drawn cursor. Everything is decided here, once, so any frame can be drawn alone.
   */
  loadDemo() {
    this.states.reset();
    this.demoSteps = []; this.demoEvents = []; this.demoStops = []; this.demoPresses = []; this.demoTurns = [];
    this.loopOut = 0;
    if (this.reduced) this.demoOn = false;   // a visitor who asked for less motion gets no self-playing demo
    if (!this.demoOn || !this.def.demo) return;
    // the hero a named part answers as: its own id, or that of the hero group it is in
    const heroOf = (name) => { const p = this.named.get(name); if (!p) return undefined; for (let q = p; q; q = q.parent) if (q.heroId) return q.heroId; return null; };
    const plan = compileDemo(this.def.demo, { heroes: [...this.heroes.keys()], duration: this.duration, heroOf });
    // the ending of a loop: the intro runs backwards and every state goes home, so the last frame equals the first
    const io = this.def.intro && typeof this.def.intro === 'object' ? this.def.intro : {};
    let out = !this.loopOn || io.out === false || io.out === 0 ? 0 : io.out ?? clamp(this.introEnd * 0.45, 0.45, 0.9);
    if (out > 0 && this.duration - out < this.introEnd) {
      this.warn(`duration (${this.duration}s) is too short for the intro (${round(this.introEnd)}s) plus the loop's ending (${round(out)}s), so the loop cuts instead. Set duration to at least ${round(this.introEnd + out + 0.5, 1)}.`);
      out = 0;
    }
    if (out > 0 && plan.busyUntil > this.duration - out + 1e-9) {
      this.warn(`the demo's last step ends at ${round(plan.busyUntil)}s, inside the loop's ending (the last ${round(out)}s before duration ${this.duration}s), so it is cut short. Set duration to at least ${round(plan.busyUntil + out + 0.2, 1)} or move the step earlier.`);
    }
    if (plan.first < this.introEnd - 1e-9) this.warn(`the demo's first step (${round(plan.first)}s) starts before the intro has finished (${round(this.introEnd)}s): the hero may not be in place yet. Start the demo at ${round(this.introEnd + 0.3, 1)}s or later.`);
    this.loopOut = out;
    // a loop always ends with the cursor gone: add the exit the author did not write
    if (this.loopOn && plan.inside) plan.exit(Math.max(plan.busyUntil, this.duration - Math.max(out, 0.45) - 0.25));
    this.demoSteps = plan.steps; this.demoEvents = plan.events; this.demoStops = plan.stops; this.demoPresses = plan.presses; this.demoTurns = plan.turns;
    for (const e of plan.events) { this.states.now = e.t; this.fire(e.kind, e.id, { script: true, pressed: !!e.pressed }); }
  }

  /** Which hero the scripted cursor is over at time t, or null. */
  demoHover(t) {
    let cur = null;
    for (const e of this.demoEvents || []) { if (e.t > t) break; if (e.kind === 'hover') cur = e.id; else if (e.kind === 'leave') cur = null; }
    return cur;
  }

  warn(text) { const w = `rasm: ${text}`; if (!this.warnings.includes(w)) { this.warnings.push(w); console.warn(w); } }

  /**
   * Run the built-in response and the author's handler for an event, at the time in states.now.
   *   hover / leave   the pointer enters or leaves a hero            -> f.hover(id)
   *   down / up       the button or finger goes down, comes up       -> f.press(id)
   *   click           a press that was not a drag (or Enter / Space) -> f.clicks(id) + 1, f.on(id) flips
   * `script: true` marks a step of the scripted demo that is being loaded: it changes the states but tells nobody yet.
   * `pressed: true` says the click ends a press that was already shown (down, then up), so it needs no tap of its own.
   */
  fire(kind, id, { script = false, source = 'pointer', pressed = false } = {}) {
    const st = this.states, t = st.now;
    const press = st.channel(`press:${id}`, { k: 520, c: 30 });
    if (kind === 'hover') st.channel(`hover:${id}`, { k: 210, c: 22 }).push(t, { to: 1 });
    else if (kind === 'leave') st.channel(`hover:${id}`, { k: 210, c: 22 }).push(t, { to: 0 });
    else if (kind === 'down') { press.cancel(t); press.push(t, { to: 1 }); }   // a release still pending from the last tap is dropped
    else if (kind === 'up') {
      // a quick tap still shows: the press lasts at least 0.13 s
      let since = press.base ? press.base.since : -Infinity;
      for (const e of press.events) if (e.t <= t && e.to === 1) since = e.t;
      press.push(Math.max(t, since + 0.13), { to: 0 }, t);
    } else if (kind === 'click') {
      if (!pressed && press.targetAt(t) < 0.5) { press.cancel(t); press.push(t, { to: 1 }); press.push(t + 0.13, { to: 0 }, t); }   // keyboard, or a bare click
      const clicks = st.channel(`clicks:${id}`, { mode: 'step' }), on = st.channel(`on:${id}`, { k: 170, c: 20 });
      clicks.push(t, { to: clicks.targetAt(t) + 1 });
      on.push(t, { to: on.targetAt(t) > 0.5 ? 0 : 1 });
    } else throw new Error(`rasm: there is no event "${kind}". Events: hover, leave, down, up, click.`);
    const handler = this.def.on?.[kind];
    if (handler) { this.phase = `on.${kind}`; try { handler(id, st.handle()); } finally { this.phase = null; } }
    if (script) return;
    st.compact(t);
    this.emit(kind, id, t, source);
  }

  /** Tell the page: a bubbling `rasm:<kind>` event on the container. */
  emit(kind, id, t, source) {
    this.container.dispatchEvent(new CustomEvent(`rasm:${kind}`, { bubbles: true, detail: { id, t, source, figure: this } }));
  }

  // ------------------------------------------------------------------ clock

  /**
   * Start the live clock. It only runs while the figure can be seen: it sleeps when the figure is scrolled out of
   * view or the tab is hidden, and carries on from the same moment afterwards.
   */
  play() {
    if (this.playing) return;
    this.playing = true;
    if (!this.demoOn) this.states.truncate(this.t);   // the live clock carries on from here: drop what was recorded after it
    this.lastWall = null;
    const tick = (now) => {
      this.raf = 0;
      if (!this.playing || this.asleep) return;
      const dt = this.lastWall === null ? 0 : Math.min(0.1, Math.max(0, (now - this.lastWall) / 1000));
      this.lastWall = now;
      const before = this.t;
      this.t += dt;
      const looping = this.demoOn && this.loopOn && this.demoEvents.length > 0;
      if (looping && this.t >= this.duration) this.t %= this.duration;
      // scripted steps are announced as the clock passes them
      if (this.demoOn) for (const e of this.demoEvents) {
        if (this.t >= before ? e.t > before && e.t <= this.t : e.t > before || e.t <= this.t) this.emit(e.kind, e.id, e.t, 'demo');
      }
      this.tickOrbit?.(dt);
      this.frame(this.t);
      this.raf = requestAnimationFrame(tick);
    };
    this.loop = () => { if (this.playing && !this.asleep && !this.raf) { this.lastWall = null; this.raf = requestAnimationFrame(tick); } };
    if (!this.unwatch) this.unwatch = watchVisibility(this);
    this.loop();
  }

  pause() { this.playing = false; if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; }

  /** Show the exact frame at time t (seconds). Stops the live clock. Returns when it is on the canvas. */
  seek(t) {
    this.pause();
    this.t = Math.max(0, +t || 0);
    this.frame(this.t);
    return this.t;
  }

  /**
   * Pose the figure for time t without drawing it. For measuring where things are at many moments (inspect(),
   * locate()): drawing every one of them is wasted work, and where a browser draws in software it takes seconds.
   * What is on the canvas stays as it was until the next seek() or frame().
   */
  pose(t) {
    this.pause();
    this.t = Math.max(0, +t || 0);
    this.frame(this.t, false);
    return this.t;
  }

  /** Build the pose for time t and draw it (`draw` false: build the pose only). */
  frame(t, draw = true) {
    const def = this.def;
    this.states.now = t;
    if (this.resize()) { /* size changed */ }
    // the last `loopOut` seconds of a looping demo: 0 -> 1
    const tail = this.demoOn && this.loopOut > 0 ? ramp(t, this.duration - this.loopOut, this.duration, 'linear') : 0;
    if (this.demoOn && this.demoTurns.length) { const o = demoOrbit(this.demoTurns, t), k = 1 - EASE.inOutQuad(tail); this.orbit.az = o[0] * k; this.orbit.el = o[1] * k; }
    this.placeCamera();
    const { right } = this.cameraBasis();
    const values = this.states.values(t, tail > 0 ? EASE.inOutQuad(tail) : 0);
    const introT = this.reduced ? Infinity : tail > 0 ? this.introEnd * (1 - tail) : t;
    const f = {
      t, dt: 0, reduced: this.reduced, intro: this.introEnd > 0 ? clamp(introT / this.introEnd) : 1, duration: this.duration, demo: this.demoOn,
      s: values, parts: Object.fromEntries(this.named), refs: this.refs,
      hover: (id) => values[`hover:${this.heroKey('hover', id)}`], press: (id) => values[`press:${this.heroKey('press', id)}`],
      clicks: (id) => Math.round(values[`clicks:${this.heroKey('clicks', id)}`]), on: (id) => values[`on:${this.heroKey('on', id)}`],
      // seconds since the hero was last clicked (Infinity before the first click): the clock of a one-shot sequence
      since: (id) => this.states.since(`clicks:${this.heroKey('since', id)}`, t),
      ramp, pulse, clamp, lerp, ease: EASE,
    };
    for (const p of this.allParts) p.resetFrame();
    if (def.update) {
      this.phase = 'update';
      try { def.update(f); } catch (e) { if (!this.updateFailed) { this.updateFailed = true; this.fail(e); console.error(e); } } finally { this.phase = null; }
    } else {
      // default hero response: lift a little on hover, dip on press
      for (const [id, parts] of this.heroes) {
        const lift = values[`hover:${id}`] * 0.03 - values[`press:${id}`] * 0.05;
        if (lift) for (const p of parts) p.offset(0, 0, lift * this.extent);
      }
    }
    // one curtain for a whole-figure wipe: every part shares the same range across the view
    let curtain = null;
    const sweep = () => {
      if (!curtain) { const r = span1(this.root, right, true), w = r[1] - r[0]; curtain = [r[0] - w * 0.14, r[1] + w * 0.24]; }
      return curtain;
    };
    const apply = (p, up) => {
      const d = p._d;
      // base: opacity without the intro. alpha: opacity of the lines as drawn. draw: how much of the lines is drawn.
      // solid: do the faces hide what is behind? All of them are handed down the tree, so alpha() and draw() on a
      // group (or on a part that has children) reach every part in it.
      let base = d.alpha * up.base, alpha = d.alpha * up.alpha, draw = d.draw * up.draw, solid = up.solid;
      // faces cannot be see-through (they are what hides lines), so a faded part's faces go towards the plate colour
      let fill = d.fill * up.fill * d.alpha;
      // ... and the faces of a solid that is being drawn take their colour over the second half of the drawing
      const wiped = draw < 0.9999 && p.kind === 'solid' ? ramp(draw, 0.5, 1, 'linear') : 1;
      let mode = draw < 0.9999 ? (p.kind === 'stroke' ? 1 : 2) : 0, shared = null;
      const rec = p.introRec;
      let lift = up.lift;   // how far the intro of a part above this one in the tree is carrying it, in world space
      if (rec && rec.type !== 'none') {
        const pose = introPose(introT, rec);
        // The travel of an intro is a vector in the world ("from above"), and each part travels its own: a child
        // must not also ride the travel of the part it stands on, or it starts further out than the frame has room
        // for. So the child gets its own travel minus what already carries it, turned into its parent's space.
        const wx = pose.dx - lift[0], wy = pose.dy - lift[1], wz = pose.dz - lift[2];
        if (wx || wy || wz) {
          const [lx, ly, lz] = p.parent === this.root ? [wx, wy, wz] : p.toParent(wx, wy, wz);
          d.x += lx; d.y += ly; d.z += lz;
        }
        lift = [pose.dx, pose.dy, pose.dz];
        d.sx *= pose.scale; d.sy *= pose.scale; d.sz *= pose.scale;
        alpha *= pose.opacity; solid = solid && pose.solid;
        if (pose.reveal < 0.9999) {
          draw *= pose.reveal;
          if (rec.sweep) { shared = sweep(); mode = 2; } else if (!mode) mode = p.kind === 'stroke' ? 1 : 2;
        }
        if (shared && p.fill) {
          // the faces take their colour just after the curtain has passed the whole part, never before its lines
          const own = span1(p, right), at = shared[0] + draw * (shared[1] - shared[0]);
          fill *= ramp(at, own[1], own[1] + (shared[1] - shared[0]) * 0.14, 'outQuad');
        } else fill *= pose.fill;
      }
      // .hide() means "not there at rest": it holds until update() gives the part an opacity of its own with alpha()
      if (p.hidden && !d.shown) { alpha = 0; base = 0; }
      if (p.isGuide && !p.guideOn) { alpha = 0; base = 0; }
      if (p.isGuide && !p.isFootprint) alpha *= this.look.stage.grid;
      p.sync();
      // children ask where their parent is in this frame (see the intro's travel above)
      if (p.children.length && p !== this.root) { p.node.updateWorldMatrix(false, false); p.turnNode.updateWorldMatrix(false, false); p.body.updateWorldMatrix(false, false); }
      // a part that is only waiting for its intro may already hide what is behind it (never on a see-through plate)
      const ghost = alpha <= 0.002 && base > 0.002 && !!solid && !this.transparent && !p.isGuide;
      p.node.visible = alpha > 0.002 || ghost;
      p.effAlpha = alpha;
      p.effOcc = solid ? clamp(base) : 0;      // how strongly its faces hide what is behind (see updateOcclusion)
      if (p.lines) {
        for (const m of [p.lines.material, p.echo.material]) {
          const u = m.uniforms;
          u.uOpacity.value = alpha;
          u.uReveal.value = draw;
          u.uRevealMode.value = draw < 0.9999 ? mode : 0;
          if (shared && draw < 0.9999) {
            u.uRevealDir.value.set(right.x, right.y, right.z, (shared[1] - shared[0]) * 0.05);
            u.uRevealRange.value.set(shared[0], shared[1]);
          }
        }
        if (draw < 0.9999 && mode === 2 && !shared) this.wipeRange(p, right);
        p.lines.visible = alpha > 0.002 && !p.hitOnly;         // a hit area has no lines to show
        p.echo.visible = alpha > 0.002 && !!p.echo.userData.on && !p.hitOnly;
      }
      if (p.fill) {
        const colour = clamp(fill * wiped);
        p.fill.material.uniforms.uMix.value = colour;
        // see-through until the intro says the faces have arrived
        if (p.fillMode !== 'none') p.fill.visible = alpha <= 0.002 ? ghost : !!solid;
        // faces that have no colour yet must not glow (the look decides which parts glow at all)
        if (p.glowLook !== this.look) { p.glowLook = this.look; p.glows = p.fill.layers.isEnabled(LAYER.glow); }
        if (p.glows) { if (colour > 0.004) p.fill.layers.enable(LAYER.glow); else p.fill.layers.disable(LAYER.glow); }
      }
      const down = p === this.root ? { base: 1, alpha: 1, draw: 1, fill: 1, solid: 1, lift: NO_LIFT } : { base, alpha, draw, fill, solid, lift };
      for (const c of p.children) apply(c, down);
    };
    apply(this.root, { base: 1, alpha: 1, draw: 1, fill: 1, solid: 1, lift: NO_LIFT });
    this.updateOcclusion();
    this.root.node.updateWorldMatrix(true, true);
    this.updatePatterns(t);
    this.updateFades();
    this.updateCursor(t);
    if (draw) this.render();
  }

  /**
   * The id that f.hover / f.press / f.on / f.clicks / f.since was asked about, if it is a hero of this figure. Anything else
   * (no id, a misspelt id, a part) would read 0 for ever and leave the figure dead without a word.
   */
  heroKey(call, id) {
    if (this.heroes.has(id)) return id;
    const ids = [...this.heroes.keys()], list = ids.length ? ids.map((h) => `"${h}"`).join(', ') : 'none (call .hero() on a part in build(k))';
    if (id instanceof Part) throw new Error(`rasm: f.${call}() takes the id of a hero (a string), not the part itself.${id.heroId ? ` Write f.${call}("${id.heroId}").` : ''} Heroes of this figure: ${list}.`);
    if (id === undefined) throw new Error(`rasm: f.${call}() needs the id of a hero, as in f.${call}(${ids.length ? `"${ids[0]}"` : '"lid"'}). Heroes of this figure: ${list}.`);
    const near = typeof id === 'string' ? closest(id, ids) : null;
    throw new Error(`rasm: f.${call}(${show(id)}): there is no hero ${show(id)}, so it would read 0 for ever.${near ? ` Did you mean "${near}"?` : ''} Heroes of this figure: ${list}.`);
  }

  /**
   * A part whose author is fading it (alpha between 0 and 1 in update) hides what is behind it only in part: its
   * faces move to their own layer, the pipeline draws a second depth picture without them, and the line shader
   * shows lines behind them by the opacity that is left. On every other frame none of this costs anything.
   */
  updateOcclusion() {
    let any = false;
    for (const p of this.allParts) {
      if (!p.fill || !p.occlude) continue;
      const fading = p.effOcc > 0.002 && p.effOcc < 0.998;
      if (fading !== !!p.fading) {
        p.fading = fading;
        p.fill.layers.disable(fading ? LAYER.fill : LAYER.fade);
        p.fill.layers.enable(fading ? LAYER.fade : LAYER.fill);
      }
      if (fading && p.fill.visible && visibleUp(p.node)) any = true;
    }
    this.anyFading = any;
    this.lineUniforms.uFading.value = any ? 1 : 0;
  }

  wipeRange(p, right) {
    let lo = Infinity, hi = -Infinity;
    p.eachPoint((x, y, z) => { const v = x * right.x + y * right.y + z * right.z; if (v < lo) lo = v; if (v > hi) hi = v; });
    for (const m of [p.lines.material, p.echo.material]) {
      m.uniforms.uRevealDir.value.set(right.x, right.y, right.z, (hi - lo) * 0.18);
      m.uniforms.uRevealRange.value.set(lo, hi);
    }
  }

  updatePatterns(t) {
    // Digits change two or three times a second. One loop holds a whole number of changes and the count starts
    // again with the loop, so the last frame of a loop is the first one again.
    const D = this.duration, ticks = Math.max(1, Math.round(D * 2.5));
    this.fillUniforms.uTick.value = Math.floor(((((t % D) + D) % D) / D) * ticks + 1e-9);
    const rest = this.fitTarget?.viewH || this.viewH;          // the rest framing: pattern sizes do not change while the hand zooms
    // sketch: one noise unit is about 40 CSS px of the rest framing
    this.lineUniforms.uWobble.value = this.pipe.cssH / rest / 40;
    const pat0 = this.look.pattern;
    if (!pat0) return;
    if (pat0.type === 'hatch') {
      // hatching is drawn in screen space; anchoring it to each part's origin makes it travel with the part
      for (const p of this.allParts) {
        if (!p.fill || !p.patternSpec || !p.node.visible) continue;
        const w = p.node.getWorldPosition(new Vector3());
        const [x, y] = this.project(w.x, w.y, w.z);
        p.fill.material.uniforms.uAnchor.value.set(x, this.pipe.cssH - y);
      }
      return;
    }
    const key = `${rest}:${this.pipe.cssW}:${this.pipe.cssH}:${this.pipe.dpr}:${this.look.name}`;
    const pxPerUnit = this.pipe.cssH / rest;                   // CSS px per world unit at rest
    // The type is sized against the SHORTER side of the frame, which is the side the figure is fitted to. In a tall
    // (portrait) frame the height is mostly empty plate, and sizing by it would make the digits too big for any wall.
    const frame = rest * Math.min(1, this.pipe.cssW / this.pipe.cssH);
    for (const p of this.allParts) {
      if (!p.fill || !p.patternSpec || p.patternDone === key) continue;
      p.patternDone = key;
      const pat = p.patternSpec;
      const u = p.fill.material.uniforms;
      u.uPattern.value = PATTERN_ID[pat.type] || 0;
      // The glyph row: digits are `cell` wide (as a share of the frame height) and 1.45 times as tall, the same
      // size on every part, like one font. A digit under about 7.6 device px tall loses the hole in its zero, so
      // the type is then drawn larger if the wall has room, or left out.
      const minRow = 7.6 / this.pipe.dpr / pxPerUnit / 0.8;    // 0.8: an upright wall is foreshortened in a raised view
      const rowH = Math.max((pat.cell ?? 0.0105) * frame * 1.45, minRow);
      // where the part's four outer walls are flat (between rounded corners, under a fillet), measured once from its points
      if (!p.wallSpans && p.localPoints) {
        const P = p.localPoints;
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (let i = 0; i < P.length; i += 3) { x0 = Math.min(x0, P[i]); x1 = Math.max(x1, P[i]); y0 = Math.min(y0, P[i + 1]); y1 = Math.max(y1, P[i + 1]); }
        const eps = 1e-4 * Math.max(x1 - x0, y1 - y0, 1e-9);
        let zLo = -Infinity, zHi = Infinity, walls = 0;
        const span = (axis, value) => {
          let lo = Infinity, hi = -Infinity, a = Infinity, b = -Infinity;
          for (let i = 0; i < P.length; i += 3) if (Math.abs(P[i + axis] - value) < eps) { lo = Math.min(lo, P[i + 1 - axis]); hi = Math.max(hi, P[i + 1 - axis]); a = Math.min(a, P[i + 2]); b = Math.max(b, P[i + 2]); }
          if (!(hi - lo > eps && b - a > eps)) return [1, -1];
          zLo = Math.max(zLo, a); zHi = Math.min(zHi, b); walls++;
          return [lo, hi];
        };
        // the four outer walls in the order the shader reads them: facing -y, +y, +x, -x
        p.wallSpans = { box: [x0, x1, y0, y1], eps, walls: [[1, y0, span(1, y0)], [1, y1, span(1, y1)], [0, x1, span(0, x1)], [0, x0, span(0, x0)]], z: walls ? [zLo, zHi] : null };
      }
      let band = pat.band;
      u.uEdge.value = 0;
      if (!band) {
        const [z0, z1] = p.wallSpans?.z || p.zRange || [0, 0];
        const h = z1 - z0;
        // By default a part carries one row of type: a little below the middle of a low slab (plinth, case, tray),
        // low on the wall of a taller part. A part too short for the type gets none. A really tall part is not
        // printed across: in "bits" its side walls get a few columns of cells up the front edge instead
        // (pattern.edge columns; 0 switches that off). The author can place a row anywhere with .pattern({ band: [z0, z1] }).
        if (h < rowH * 1.25) { u.uPattern.value = 0; continue; }
        if (h > rowH * 12) {
          const cols = pat.type === 'bits' ? pat.edge ?? 0 : 0;
          if (!(cols > 0) || !p.wallSpans?.z) { u.uPattern.value = 0; continue; }
          u.uEdge.value = cols;
          u.uBand.value.set(z0 + h * 0.04, z1 - h * 0.04, rowH / 1.45, 1);
        } else {
          const mid = z0 + Math.min(h * 0.48, rowH * 2);
          band = [mid - rowH / 2, mid + rowH / 2];
        }
      }
      if (band) {
        const row = band[1] - band[0];
        u.uBand.value.set(band[0], band[1], row / 1.45, pat.density ?? 1);
      }
      if (p.wallSpans) {
        // A wall carries print only where it can carry it well: the strip the row lies in must be a full rectangle
        // of the wall (not the cap of a cylinder, a gable, a wall with a window in the row) and long enough for a
        // run of type, not two or three stray glyphs. Any other outer wall stays clean.
        const ws = p.wallSpans, tri = p.fill.geometry.attributes.position.array;
        const [v0, v1] = [u.uBand.value.x, u.uBand.value.y], adv = u.uBand.value.z;
        const spans = ws.walls.map(([axis, value, [lo, hi]], n) => {
          if (!(hi > lo)) return [1, -1];                                   // not a flat outer wall: the shader decides per facet
          const cells = pat.type === 'cells' || (pat.type === 'bits' && axis === 0);
          const need = pat.type === 'dots' ? 0 : u.uEdge.value > 0 ? 2.5 * adv * 0.9 : cells ? 6 * (v1 - v0) * 0.62 : 6 * adv;
          const full = wallCover(tri, axis, value, ws.eps, lo, hi, Math.max(v0, ws.z ? ws.z[0] : v0), Math.min(v1, ws.z ? ws.z[1] : v1)) > 0.97;
          if (!full || hi - lo < need) return [3, -3];                      // known, and not to be printed on
          return n === 1 || n === 3 ? [-hi, -lo] : [lo, hi];                // u runs left to right as you face the wall
        });
        u.uBox.value.set(...ws.box); u.uSpanY.value.set(...spans[0], ...spans[1]); u.uSpanX.value.set(...spans[2], ...spans[3]);
      }
    }
  }

  updateFades() {
    for (const p of this.allParts) {
      if (!p.lines || !p.fadeRadius) continue;
      const w = p.node.getWorldPosition(new Vector3());
      for (const m of [p.lines.material, p.echo.material]) m.uniforms.uFade.value.set(w.x, w.y, w.z, p.fadeRadius);
    }
  }

  render() {
    const look = this.look;
    const ptr = look.dots && this.pointer.inside ? [this.pointer.x * this.pipe.dpr, (this.pipe.cssH - this.pointer.y) * this.pipe.dpr, 70] : null;
    this.pipe.render(this.scene, this.camera, {
      plate: look.plate, plateAlpha: look.plateAlpha, glow: look.hero.glow, hasGlow: this.hasGlow, fading: this.anyFading,
      grain: look.grain, grainSeed: this.def.seed ?? 1, vignette: look.vignette, dots: look.dots, pointer: ptr,
    });
    this.frames++;
  }

  // ------------------------------------------------------------------ scripted cursor

  /** Place the drawn cursor of the scripted demo for time t. A pure function of t, like everything else in a frame. */
  updateCursor(t) {
    const layer = this.cursor, stops = this.demoOn && this.cursorKind ? this.demoStops || [] : [];
    let i = -1;
    for (let j = 0; j < stops.length; j++) if (stops[j].dep <= t) i = j;
    if (i < 0 || (stops[i].exit && t >= stops[i].arrive)) { if (layer.style.display !== 'none') layer.style.display = 'none'; return; }
    const W = this.pipe.cssW, H = this.pipe.cssH, ui = layer.rasm;
    const found = new Map();
    const hero = (id, aim) => {
      const key = aim ? `${id}\n${aim}` : id;
      if (!found.has(key)) {
        // the part the step aims at, when it can be reached there; otherwise the hero as a whole
        let xy = (aim && this.locate(id, aim)) || this.locate(id);
        if (!xy) {   // covered or not drawn yet: aim at the middle of where it is
          let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
          const parts = (aim && this.named.get(aim) ? [this.named.get(aim)] : this.heroes.get(id)) || [];
          for (const p of parts) { const q = this.screenBox(p); if (q) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[2]); y1 = Math.max(y1, q[3]); } }
          xy = x0 === Infinity ? [W / 2, H / 2] : [(x0 + x1) / 2, (y0 + y1) / 2];
        }
        found.set(key, xy);
      }
      return found.get(key);
    };
    const below = (x) => [clamp(x, W * 0.06, W * 0.96), H + 46];   // just outside the bottom edge
    const where = (j) => {   // where the target of stop j is at this moment
      const s = stops[j];
      if (s.exit) return below((j > 0 ? where(j - 1)[0] : W * 0.6) + W * 0.1);
      let xy = s.id ? hero(s.id, s.aim) : [s.xy[0] * W, s.xy[1] * H];
      for (const g of s.drags || []) {   // a drag that turns the camera: the same pixels a real drag of that angle covers
        const k = ramp(t, g.t0, g.t1, 'inOutQuad');
        xy = [xy[0] - (g.az / ORBIT.perPx[0]) * k, xy[1] + (g.el / ORBIT.perPx[1]) * k];
      }
      return xy;
    };
    const s = stops[i], to = where(i), from = i > 0 ? where(i - 1) : below(to[0] + W * 0.14);
    const k = ramp(t, s.dep, s.arrive, 'inOutCubic'), bow = Math.sin(Math.PI * k) * 0.06;   // a slight bow, the way a hand moves
    const x = lerp(from[0], to[0], k) - (to[1] - from[1]) * bow, y = lerp(from[1], to[1], k) + (to[0] - from[0]) * bow;
    let down = 0, ring = 0, ringAge = 1;
    for (const q of this.demoPresses) {
      down = Math.max(down, pulse(t, q.t0 - 0.05, q.t0 + 0.03, q.t1, q.t1 + 0.12, 'outQuad'));
      if (q.ring && t >= q.t0 && t < q.t0 + 0.5) { ringAge = (t - q.t0) / 0.5; ring = (1 - ringAge) * (1 - ringAge); }
    }
    const gone = this.loopOut > 0 ? ramp(t, this.duration - this.loopOut, this.duration - this.loopOut * 0.5, 'linear') : 0;
    layer.style.display = 'block';
    ui.hand.style.display = this.cursorKind === 'hand' ? 'block' : 'none';
    ui.arrow.style.display = this.cursorKind === 'arrow' ? 'block' : 'none';
    ui.pointer.style.opacity = (1 - gone).toFixed(3);
    // drawn at 30 CSS px in a small frame, larger in a large one (a 1080 px video frame gets about twice that)
    ui.pointer.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${clamp(Math.min(W, H) / 560, 1, 2.2).toFixed(3)})`;
    const art = `scale(${(1 - 0.13 * down).toFixed(3)})`;
    ui.hand.style.transform = art; ui.arrow.style.transform = art;
    ui.ring.style.opacity = ring.toFixed(3);
    ui.ring.style.transform = `scale(${(0.3 + 1.2 * EASE.outCubic(ringAge)).toFixed(3)})`;
  }

  // ------------------------------------------------------------------ queries

  project(x, y, z) {
    const v = new Vector3(x, y, z).project(this.camera);
    return [(v.x * 0.5 + 0.5) * this.pipe.cssW, (1 - (v.y * 0.5 + 0.5)) * this.pipe.cssH];
  }

  screenBox(part) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    part.eachPoint((x, y, z) => { const [sx, sy] = this.project(x, y, z); if (sx < x0) x0 = sx; if (sx > x1) x1 = sx; if (sy < y0) y0 = sy; if (sy > y1) y1 = sy; });
    return x0 === Infinity ? null : [x0, y0, x1, y1];
  }

  /** Hero id under a point in CSS px (canvas-relative), or null. Parts in front block parts behind. */
  pick(x, y) {
    const ray = this.raycaster || (this.raycaster = new Raycaster());
    ray.layers.set(LAYER.fill);
    ray.layers.enable(LAYER.soft);
    ray.layers.enable(LAYER.fade);
    ray.layers.enable(LAYER.hit);
    ray.setFromCamera(new Vector2((x / this.pipe.cssW) * 2 - 1, -((y / this.pipe.cssH) * 2 - 1)), this.camera);
    const meshes = [];
    for (const p of this.allParts) if (p.fill && p.fill.visible && p.effAlpha > 0.5 && visibleUp(p.node)) meshes.push(p.fill);
    const hit = ray.intersectObjects(meshes, false)[0];
    if (!hit) return null;
    let p = hit.object.userData.part;
    while (p) { if (p.heroId) return p.heroId; p = p.parent; }
    return null;
  }

  /**
   * A point (CSS px) where the hero `id` is really under the pointer, or null when it is fully covered.
   * The middle of the hero when that is visible, otherwise the visible point nearest to the middle.
   */
  locate(id, only = null) {
    const family = this.heroes.get(id);
    if (!family) return null;
    const within = (parts) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of parts) { const b = this.screenBox(p); if (!b) continue; x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); }
      if (x0 === Infinity) return null;
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      if (this.pick(cx, cy) === id) return [cx, cy];
      for (const n of [5, 9]) {
        let best = null, bestD = Infinity;
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
          const x = x0 + ((i + 0.5) / n) * (x1 - x0), y = y0 + ((j + 0.5) / n) * (y1 - y0);
          const d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
          if (d < bestD && this.pick(x, y) === id) { best = [x, y]; bestD = d; }
        }
        if (best) return best;
      }
      return null;
    };
    // one named part of the hero, when a demo step aims at it
    if (only) { const p = this.named.get(only); return p ? within([p]) : null; }
    // the parts that are drawn first: a pointer should land on something. The invisible targets only if none can be reached
    const drawn = family.filter((p) => !p.hitOnly);
    return (drawn.length ? within(drawn) : null) || (drawn.length < family.length ? within(family) : null);
  }

  // ------------------------------------------------------------------ settings

  set({ style, theme, accent, stage, demo, transparent } = {}) {
    if (style !== undefined) { if (typeof style === 'string' && !STYLE_NAMES.includes(style)) throw new Error(`rasm: there is no style "${style}". Styles: ${STYLE_NAMES.join(', ')}.`); this.styleName = style; }
    if (theme !== undefined) this.themePref = theme;
    if (accent !== undefined) { hex(accent); this.accentHex = accent; }
    if (stage !== undefined && !!stage !== this.stageOn) { this.stageOn = !!stage; this.fitTarget = null; }   // the footprint is part of the frame
    if (transparent !== undefined) this.transparent = !!transparent;
    if (demo !== undefined) { this.demoOn = !!demo; this.loadDemo(); }
    for (const p of this.allParts) p.patternDone = null;
    this.applyLook();
    this.frame(this.t);
    return this;
  }

  /** Everything the verifier needs to know about the frame on screen, as plain JSON. */
  inspect() {
    const cssW = this.pipe.cssW, cssH = this.pipe.cssH;
    const seenHero = new Map();
    // an unnamed part of a hero is reported under the hero's id (lid, then lid~2, lid~3 for the rest of the family)
    const heroName = (p) => { if (!p.heroId) return null; const n = (seenHero.get(p.heroId) || 0) + 1; seenHero.set(p.heroId, n); return n === 1 && !this.named.has(p.heroId) ? p.heroId : `${p.heroId}~${n}`; };
    const parts = this.userParts.filter((p) => !p.isGuide && !p.hitOnly && p.kind !== 'group').map((p, i) => ({
      name: p.id || heroName(p) || `#${i}`, kind: p.kind, hero: p.heroId, accent: p.accented, visible: visibleUp(p.node), alpha: round(p.effAlpha ?? 1),
      triangles: p.stats.triangles || 0, segments: p.stats.segments || 0, open: p.stats.open || 0, nonManifold: p.stats.nonManifold || 0,
      degenerate: p.stats.degenerate || 0, box: (this.screenBox(p) || []).map(round),
    }));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of parts) if (p.visible && p.box.length) { x0 = Math.min(x0, p.box[0]); y0 = Math.min(y0, p.box[1]); x1 = Math.max(x1, p.box[2]); y1 = Math.max(y1, p.box[3]); }
    const box = x0 === Infinity ? null : [x0, y0, x1, y1].map(round);
    const heroes = [...this.heroes.keys()].map((id) => {
      const pt = this.locate(id);
      return { id, parts: this.heroes.get(id).length, point: pt ? pt.map(round) : null };
    });
    const states = {};
    for (const [name, ch] of this.states.channels) states[name] = round(ch.value(this.t), 4);
    return {
      id: this.def.id, version: VERSION, error: this.error || null,
      style: this.look.name, theme: this.look.theme, accent: toHex(this.look.accent), plate: toHex(this.look.plate),
      t: round(this.t, 4), duration: round(this.duration, 3), introEnd: round(this.introEnd, 3), reduced: this.reduced, demo: this.demoOn, playing: this.playing,
      size: { width: cssW, height: cssH, dpr: this.pipe.dpr },
      camera: { azimuth: round(this.baseAz + this.orbit.az), elevation: round(this.elevation), zoom: round(this.baseZoom * this.orbit.zoom, 3) },
      parts, heroes, states,
      frame: box ? {
        box, margin: { left: round(box[0]), top: round(box[1]), right: round(cssW - box[2]), bottom: round(cssH - box[3]) },
        fill: round(Math.max((box[2] - box[0]) / cssW, (box[3] - box[1]) / cssH), 3),
      } : null,
      totals: { parts: parts.length, triangles: parts.reduce((n, p) => n + p.triangles, 0), segments: parts.reduce((n, p) => n + p.segments, 0) },
      perf: { ms: round(this.pipe.info.ms), calls: this.pipe.info.calls, frames: this.frames },
      cursor: this.pointer.hover ? 'pointer' : this.canvas.style.cursor || 'default',
      warnings: this.warnings,
    };
  }

  /** Stop, let go of the page and free the GPU: the WebGL context is released at once, not when the page is collected. */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.pause();
    this.detach?.();
    this.unwatch?.();
    this.ro?.disconnect();
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.mq?.removeEventListener?.('change', this.onScheme);
    const reg = registry();
    reg.figures = reg.figures.filter((f) => f !== this);
    if (reg.last === this) reg.last = reg.figures[reg.figures.length - 1] || null;
    for (const p of this.allParts) { p.fill?.geometry.dispose(); p.fill?.material.dispose(); p.lines?.geometry.dispose(); p.lines?.material.dispose(); p.echo?.material.dispose(); }
    this.pipe.dispose();
    try { this.pipe.gl.forceContextLoss(); } catch { /* the context is already gone */ }
    this.canvas.width = 1; this.canvas.height = 1;
    this.canvas.remove(); this.cursor.remove();
    const c = this.container;
    c.classList.remove('rasm');
    c.removeAttribute('data-rasm-style'); c.removeAttribute('data-rasm-theme');
    c.style.background = '';
  }
}

const round = (v, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : v);
/** The share of the strip u0..u1 by v0..v1 of an outer wall (the plane `axis` = `value`) that the wall's own faces cover. */
function wallCover(P, axis, value, eps, u0, u1, v0, v1) {
  if (!(u1 > u0) || !(v1 > v0)) return 0;
  const o = 1 - axis;
  // the part of a polygon on one side of a height: sign * (v - at) >= 0
  const cut = (poly, at, sign) => {
    const out = [];
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k], b = poly[(k + 1) % poly.length], da = sign * (a[1] - at), db = sign * (b[1] - at);
      if (da >= 0) out.push(a);
      if ((da >= 0) !== (db >= 0)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    }
    return out;
  };
  let area = 0;
  for (let i = 0; i + 8 < P.length; i += 9) {
    if (Math.abs(P[i + axis] - value) > eps || Math.abs(P[i + 3 + axis] - value) > eps || Math.abs(P[i + 6 + axis] - value) > eps) continue;
    const poly = cut(cut([[P[i + o], P[i + 2]], [P[i + 3 + o], P[i + 5]], [P[i + 6 + o], P[i + 8]]], v0, 1), v1, -1);
    let a = 0;
    for (let k = 0; k < poly.length; k++) { const c = poly[k], d = poly[(k + 1) % poly.length]; a += c[0] * d[1] - d[0] * c[1]; }
    area += Math.abs(a) / 2;
  }
  return area / ((u1 - u0) * (v1 - v0));
}

function visibleUp(node) { for (let n = node; n; n = n.parent) if (!n.visible) return false; return true; }
function niceStep(x) {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(x, 1e-9))));
  const m = x / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

// ---------------------------------------------------------------- scripted demo: cursor artwork, steps, camera turns

/**
 * The drawn pointer of the scripted demo. Our own artwork, as vector shapes, so it is crisp at any pixel ratio:
 * white with a dark edge and a soft shadow, which reads on light and on dark plates.
 * Returns a clipping layer over the canvas; the pointer inside it can glide in from beyond the edge.
 */
function makeCursor() {
  const layer = document.createElement('div');
  layer.className = 'rasm-cursor';
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;display:none;z-index:2;';
  const INK = '#15151a';
  // the hand: rounded bars for the pointing finger, three knuckles, the palm and the thumb. Tip of the finger at (11, 2).
  const bars = '<rect x="8.2" y="1.2" width="5.6" height="17" rx="2.8"/><rect x="13" y="9.4" width="5.2" height="9" rx="2.6"/>'
    + '<rect x="17.4" y="10.6" width="5" height="9" rx="2.5"/><rect x="21.6" y="12.2" width="4.6" height="8.4" rx="2.3"/>'
    + '<rect x="8.2" y="13.2" width="18" height="14.6" rx="5.6"/><rect x="3.4" y="14.4" width="5.6" height="10.6" rx="2.8" transform="rotate(-38 8.6 22.6)"/>';
  const hand = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 30" width="30" height="30" style="position:absolute;left:-11px;top:-2px;transform-origin:11px 2px;overflow:visible;filter:drop-shadow(0 1px 1.5px rgba(0,0,0,.32))">`
    + `<g fill="${INK}" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round">${bars}</g><g fill="#fff">${bars}</g>`
    + `<g stroke="${INK}" stroke-width="1" stroke-linecap="round" opacity=".55"><path d="M13.4 12.6v4.2M17.8 13.4v3.6M22 14.6v3"/></g></svg>`;
  // the arrow: a plain dart. Its tip is at (3, 2).
  const arrow = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 26" width="24" height="26" style="position:absolute;left:-3px;top:-2px;transform-origin:3px 2px;overflow:visible;filter:drop-shadow(0 1px 1.5px rgba(0,0,0,.32))">`
    + `<path d="M3 2 L3.4 20.4 L8.6 15.9 L16.4 15.4 Z" fill="#fff" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
  layer.innerHTML = '<div style="position:absolute;left:0;top:0;width:0;height:0;will-change:transform">'
    + '<div style="position:absolute;left:-19px;top:-19px;width:38px;height:38px;box-sizing:border-box;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px rgba(21,21,26,.6),inset 0 0 0 1px rgba(21,21,26,.6);opacity:0"></div>'
    + hand + arrow + '</div>';
  const pointer = layer.firstChild;
  layer.rasm = { pointer, ring: pointer.children[0], hand: pointer.children[1], arrow: pointer.children[2] };
  return layer;
}

function cursorKind(v) {
  if (v === false || v === null || v === '0' || v === 'false' || v === 'none' || v === 'off') return null;
  if (v === true || v === '1' || v === '' || v === 'hand') return 'hand';
  if (v === 'arrow') return 'arrow';
  throw new Error(`rasm: cursor must be 'hand', 'arrow' or false (no drawn cursor), got ${JSON.stringify(v)}.`);
}

const STEP_ACTIONS = ['hover', 'click', 'hold', 'move', 'leave', 'turn'];
const STEP_KEYS = ['at', ...STEP_ACTIONS, 'dur', 'stay', 'from', 'aim'];
const TRAVEL = 0.6, EXIT = 0.55, TAP = 0.13;

/**
 * Check a `demo` list and turn it into what a frame needs:
 *   events   [{ t, kind, id }]                 hover, leave, down, up, click: the same events a real pointer makes
 *   stops    [{ id | xy | exit, dep, arrive }] where the drawn cursor goes: it sets off at `dep` and is there at `arrive`
 *            (with `aim`, the named part of the hero the cursor lands on instead of the middle of the hero)
 *   presses  [{ t0, t1, ring }]                when the cursor is pressed down
 *   turns    [{ t0, t1, stay, az, el }]        camera turns made by dragging
 * `heroOf(name)`: the hero id a named part answers as, null when it answers as none, undefined when there is no such part.
 */
export function compileDemo(list, { heroes, duration, heroOf = () => undefined }) {
  const say = (v) => JSON.stringify(v);
  const heroList = heroes.length ? heroes.map((h) => `"${h}"`).join(', ') : '(none: call .hero() on a part)';
  const steps = list.map((raw, i) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`rasm: demo step ${i + 1} must be an object like { at: 2, click: "lid" }, got ${say(raw)}.`);
    for (const key of Object.keys(raw)) if (!STEP_KEYS.includes(key)) throw new Error(`rasm: demo step ${say(raw)} has an unknown key "${key}". A step is { at: seconds } plus one of ${STEP_ACTIONS.join(', ')}; hold and turn also take dur, turn takes stay and from, and a step on a hero takes aim (the name of the part to land on).`);
    if (typeof raw.at !== 'number' || !Number.isFinite(raw.at) || raw.at < 0) throw new Error(`rasm: every demo step needs a time in seconds, like { at: 2, click: "lid" }. Got ${say(raw)}.`);
    const acts = STEP_ACTIONS.filter((a) => raw[a] !== undefined);
    if (acts.length === 0) throw new Error(`rasm: demo step at ${raw.at}s does nothing. Add one of: ${STEP_ACTIONS.join(', ')}.`);
    if (acts.length > 1) throw new Error(`rasm: demo step at ${raw.at}s does ${acts.join(' and ')} at once. Write one step for each, each with its own time.`);
    const act = acts[0], v = raw[act], at = raw.at;
    const point = (q, what) => { if (!Array.isArray(q) || q.length !== 2 || !q.every((n) => typeof n === 'number' && n >= 0 && n <= 1)) throw new Error(`rasm: demo step at ${at}s: ${what} must be [x, y] between 0 and 1 (0, 0 is the top left of the frame), got ${say(q)}.`); return q; };
    const isHero = (id) => { if (!heroes.includes(id)) throw new Error(`rasm: demo step at ${at}s refers to hero "${id}", but the heroes are: ${heroList}.`); return id; };
    if (act === 'hover' || act === 'click' || act === 'hold') { if (typeof v !== 'string') throw new Error(`rasm: demo step at ${at}s: ${act} takes a hero id (${heroList}), got ${say(v)}.`); isHero(v); }
    else if (act === 'move') { if (typeof v === 'string') isHero(v); else point(v, 'move takes a hero id or a point; a point'); }
    else if (act === 'leave') { if (v !== true) throw new Error(`rasm: demo step at ${at}s: write leave: true (got ${say(v)}). To move somewhere else use move: [x, y].`); }
    else if (act === 'turn') {
      if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => typeof n === 'number' && Number.isFinite(n))) throw new Error(`rasm: demo step at ${at}s: turn takes [azimuth, elevation] in degrees, like turn: [-25, 6], got ${say(v)}.`);
      if (Math.abs(v[0]) > ORBIT.az || v[1] > ORBIT.up || v[1] < -ORBIT.down) throw new Error(`rasm: demo step at ${at}s: turn ${say(v)} is further than a drag can go. Azimuth is limited to -${ORBIT.az}..${ORBIT.az} degrees and elevation to -${ORBIT.down}..${ORBIT.up}.`);
      if (raw.from !== undefined) point(raw.from, 'from');
      if (raw.stay !== undefined && !(typeof raw.stay === 'number' && raw.stay >= 0)) throw new Error(`rasm: demo step at ${at}s: stay must be zero or more seconds, got ${say(raw.stay)}.`);
    }
    if (raw.dur !== undefined && act !== 'hold' && act !== 'turn') throw new Error(`rasm: demo step at ${at}s: dur only applies to hold and turn, not to ${act}.`);
    if (raw.dur !== undefined && !(typeof raw.dur === 'number' && raw.dur > 0 && Number.isFinite(raw.dur))) throw new Error(`rasm: demo step at ${at}s: dur must be a positive number of seconds, got ${say(raw.dur)}.`);
    if ((raw.stay !== undefined || raw.from !== undefined) && act !== 'turn') throw new Error(`rasm: demo step at ${at}s: stay and from only apply to turn, not to ${act}.`);
    if (raw.aim !== undefined) {
      // where on the hero the cursor lands: one of its named parts (a hero of several parts is aimed at its middle otherwise)
      const target = typeof v === 'string' && act !== 'leave' ? v : null;
      if (!target) throw new Error(`rasm: demo step at ${at}s: aim names a part of the hero the cursor goes to, so it only applies to hover, click, hold and move with a hero id, not to ${act}${act === 'move' ? ' to a point' : ''}.`);
      if (typeof raw.aim !== 'string') throw new Error(`rasm: demo step at ${at}s: aim takes the name of a part of the hero "${target}", like aim: "pedal", got ${say(raw.aim)}.`);
      const owner = heroOf(raw.aim);
      if (owner === undefined) throw new Error(`rasm: demo step at ${at}s aims at "${raw.aim}", but no part has that name. Give the part a name with .name("${raw.aim}").`);
      if (owner !== target) throw new Error(`rasm: demo step at ${at}s aims at "${raw.aim}", which ${owner ? `belongs to the hero "${owner}"` : 'is not part of a hero'}, not to "${target}". Aim at a part of the hero the step acts on.`);
    }
    const dur = act === 'hold' ? raw.dur ?? 0.8 : act === 'turn' ? raw.dur ?? 0.9 : act === 'click' ? TAP : 0;
    if (at + dur > duration + 1e-9) throw new Error(`rasm: demo step at ${at}s${dur ? ` (it lasts ${round(dur)}s)` : ''} runs past the end of the loop (duration ${duration}s). Set duration to at least ${round(at + dur + 1, 1)} or move the step earlier.`);
    return { ...raw, act, dur, i };
  }).sort((a, b) => a.at - b.at || a.i - b.i);

  const events = [], stops = [], presses = [], turns = [];
  let hover = null, busy = 0, inside = false;
  const leave = (t) => { if (hover) { events.push({ t, kind: 'leave', id: hover }); hover = null; } };
  // send the cursor somewhere so that it is there at `at`; returns when it sets off
  const go = (at, target) => {
    const last = stops[stops.length - 1];
    if (inside && last && ((target.id && last.id === target.id && (last.aim || null) === (target.aim || null)) || (target.xy && last.xy && !last.drags && last.xy[0] === target.xy[0] && last.xy[1] === target.xy[1]))) return at;
    const dep = Math.max(busy, at - (inside ? TRAVEL : TRAVEL + 0.15), 0);
    stops.push({ ...target, dep, arrive: at });
    inside = true;
    return dep;
  };
  // onto a hero: a hover begins unless the cursor is on that hero already; with another aim it only moves across it
  const onto = (at, id, aim) => {
    const target = aim ? { id, aim } : { id };
    if (hover !== id) { leave(go(at, target)); events.push({ t: at, kind: 'hover', id }); hover = id; } else go(at, target);
  };
  for (const s of steps) {
    const at = s.at;
    if (at < busy - 1e-9) throw new Error(`rasm: demo step at ${at}s (${s.act}) starts before the step before it has finished (at ${round(busy)}s). Move it to ${round(busy, 2)}s or later.`);
    if (s.act === 'hover') onto(at, s.hover, s.aim);
    else if (s.act === 'move') { if (typeof s.move === 'string') onto(at, s.move, s.aim); else leave(go(at, { xy: s.move })); }
    else if (s.act === 'click') { onto(at, s.click, s.aim); events.push({ t: at, kind: 'click', id: s.click }); presses.push({ t0: at, t1: at + TAP, ring: true }); }
    else if (s.act === 'hold') {
      onto(at, s.hold, s.aim);
      events.push({ t: at, kind: 'down', id: s.hold }, { t: at + s.dur, kind: 'up', id: s.hold }, { t: at + s.dur, kind: 'click', id: s.hold, pressed: true });
      presses.push({ t0: at, t1: at + s.dur, ring: true });
    } else if (s.act === 'leave') {
      if (!inside) throw new Error(`rasm: demo step at ${at}s leaves, but the cursor is not in the frame at that point. Remove the step, or put a hover, click or move before it.`);
      leave(at); stops.push({ exit: true, dep: at, arrive: at + EXIT }); inside = false;
    } else if (s.act === 'turn') {
      // a drag on empty ground: from `from`, from where the cursor already rests, or from a default spot low in the frame
      let stop = stops[stops.length - 1];
      if (s.from || !(inside && stop && stop.xy)) { leave(go(at, { xy: s.from || [0.5, 0.86] })); stop = stops[stops.length - 1]; }
      (stop.drags || (stop.drags = [])).push({ t0: at, t1: at + s.dur, az: s.turn[0], el: s.turn[1] });
      turns.push({ t0: at, t1: at + s.dur, stay: s.stay ?? 0.7, az: s.turn[0], el: s.turn[1] });
      presses.push({ t0: at, t1: at + s.dur, ring: false });
    }
    busy = Math.max(busy, at + (s.act === 'leave' ? EXIT : s.dur));
  }
  events.sort((a, b) => a.t - b.t);   // stable: a hover stays ahead of the click at the same instant
  const plan = {
    steps, events, stops, presses, turns, first: steps.length ? steps[0].at : Infinity, busyUntil: busy,
    get inside() { return inside; },
    /** Take the cursor out of the frame at time t (used to end a loop the author left open). */
    exit(t) { leave(t); stops.push({ exit: true, dep: t, arrive: t + EXIT }); inside = false; },
  };
  return plan;
}

/** Camera turn [azimuth, elevation] of the scripted drags at time t: each one eases out, stays, and eases back. */
export function demoOrbit(turns, t) {
  let az = 0, el = 0;
  for (const u of turns) {
    const w = ramp(t, u.t0, u.t1, 'inOutQuad') * (1 - ramp(t, u.t1 + u.stay, u.t1 + u.stay + 0.9, 'inOutCubic'));
    az += u.az * w; el += u.el * w;
  }
  return [clamp(az, -ORBIT.az, ORBIT.az), clamp(el, -ORBIT.down, ORBIT.up)];
}

// ---------------------------------------------------------------- intro helpers

const INTRO_KEYS = ['type', 'dur', 'stagger', 'delay', 'from', 'dist', 'out'];

/** Check the numbers of an intro setting. `whole` is true for the figure's own `intro`, false for a part's. */
function checkIntro(o, what, whole) {
  if (o.type !== undefined && !INTROS.includes(o.type)) throw new Error(`rasm: ${what} has an unknown type ${JSON.stringify(o.type)}. Intros: ${INTROS.join(', ')}.`);
  for (const key of Object.keys(o)) if (!INTRO_KEYS.includes(key) || (!whole && (key === 'stagger' || key === 'out'))) throw new Error(`rasm: ${what} has an unknown setting "${key}". Settings: ${(whole ? INTRO_KEYS : INTRO_KEYS.filter((q) => q !== 'stagger' && q !== 'out')).join(', ')}.`);
  for (const key of ['dur', 'stagger', 'delay', 'dist']) if (o[key] !== undefined && !(typeof o[key] === 'number' && o[key] >= 0 && Number.isFinite(o[key]))) throw new Error(`rasm: ${what}: ${key} must be a number, zero or more, got ${JSON.stringify(o[key])}.`);
  if (o.out !== undefined && o.out !== false && !(typeof o.out === 'number' && o.out >= 0 && Number.isFinite(o.out))) throw new Error(`rasm: ${what}: out must be a number of seconds, or false for a loop that cuts, got ${JSON.stringify(o.out)}.`);
  if (o.from !== undefined) unit3(o.from, what);
}

function unit3(v, what = 'intro') {
  const ok = Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
  const len = ok ? Math.hypot(v[0], v[1], v[2]) : 0;
  if (!(len > 1e-9)) throw new Error(`rasm: ${what}: from must be a direction [x, y, z] such as [0, 0, 1] (from above), got ${JSON.stringify(v)}.`);
  return [v[0] / len, v[1] / len, v[2] / len];
}

/** Extent [lo, hi] of a part (and its children) along a direction, at the current pose. */
function span1(part, dir, skipGuides = false) {
  let lo = Infinity, hi = -Infinity;
  part.eachPoint((x, y, z) => { const v = x * dir.x + y * dir.y + z * dir.z; if (v < lo) lo = v; if (v > hi) hi = v; }, { skipGuides });
  return lo === Infinity ? [0, 0] : [lo, hi];
}

/** Box [x0, x1, y0, y1] of a part in the view plane spanned by `right` and `up`. */
function span2(part, right, up, skipGuides = false) {
  const a = span1(part, right, skipGuides), b = span1(part, up, skipGuides);
  return [a[0], a[1], b[0], b[1]];
}

/** Mount a figure definition into an element. */
export function mount(container, def, opts = {}) {
  if (!container) throw new Error('rasm: mount() needs an element to draw into.');
  return new Figure(container, def, opts);
}
