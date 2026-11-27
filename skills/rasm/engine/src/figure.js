// A Figure: one definition mounted in one element. It owns the scene, the camera, the clock, the look and the
// inspection API that the verifier reads. See ../rasm.js for the public entry and references/api.md for the guide.

import { Scene, OrthographicCamera, Vector3, Raycaster, Vector2, MathUtils } from '../three.js';
import { Pipeline, LAYER } from './render.js';
import { sharedLineUniforms, TONE } from './lines.js';
import { sharedFillUniforms } from './fills.js';
import { Part, createKit, PATTERN_ID } from './kit.js';
import { resolveLook, STYLE_NAMES, DEFAULT_ACCENT, hex, toHex } from './styles.js';
import { States, Channel, introPose, ramp, pulse, clamp, lerp, EASE } from './anim.js';
import { attachPointer } from './interact.js';
import * as S2 from './shapes.js';

export const VERSION = '0.1.0';

const VIEWS = { iso: [-45, 35.264], dimetric: [-45, 30], low: [-45, 20], high: [-45, 50], front: [-90, 0], side: [0, 0], top: [-90, 89.9] };
const INTROS = ['assemble', 'trace', 'wipe', 'pop', 'fade', 'rise', 'none'];
const DEF_KEYS = ['id', 'title', 'style', 'accent', 'theme', 'camera', 'stage', 'intro', 'duration', 'build', 'states', 'on', 'update', 'demo', 'fit', 'aspect', 'seed', 'hero'];

/**
 * Check a figure definition and return it. Throws with a plain-language message that says what to fix.
 */
export function figure(def) {
  if (def && def.__rasm) return def;
  if (!def || typeof def !== 'object') throw new Error('rasm: a figure module must export default a definition object: export default { id, build(k) { ... } }.');
  if (typeof def.id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(def.id)) throw new Error(`rasm: figure id must be lowercase letters, digits and dashes (for example "desk-lamp"), got ${JSON.stringify(def.id)}.`);
  if (typeof def.build !== 'function') throw new Error('rasm: figure needs a build(k) function that makes its parts.');
  for (const key of Object.keys(def)) if (!DEF_KEYS.includes(key)) throw new Error(`rasm: figure has an unknown field "${key}". Known fields: ${DEF_KEYS.join(', ')}.`);
  if (def.style && typeof def.style === 'string' && !STYLE_NAMES.includes(def.style)) throw new Error(`rasm: there is no style "${def.style}". Styles: ${STYLE_NAMES.join(', ')}.`);
  const introType = typeof def.intro === 'string' ? def.intro : def.intro?.type;
  if (introType && !INTROS.includes(introType)) throw new Error(`rasm: there is no intro "${introType}". Intros: ${INTROS.join(', ')}.`);
  if (def.accent) hex(def.accent);
  if (def.demo && !Array.isArray(def.demo)) throw new Error('rasm: demo must be a list of steps like { at: 2, click: "lid" }.');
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
   * @param {object} opts  { style, theme, accent, demo, reduced, t, stage, orbit, transparent, dpr, url, interactive }
   */
  constructor(container, def, opts = {}) {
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
    this.allParts = []; this.named = new Map(); this.heroes = new Map();
    this.root = null;
    this.root = new Part(this, null);
    this.scene.add(this.root.node);
    this.warnings = [];

    const kit = createKit(this);
    this.kit = kit;
    try { this.refs = def.build(kit) || {}; } catch (e) { this.fail(e); throw e; }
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
    this.ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { if (this.resize()) this.render(); }) : null;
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

    // intro schedule
    const intro = typeof def.intro === 'string' ? { type: def.intro } : def.intro || {};
    const type = intro.type || 'assemble';
    const dur = intro.dur ?? (type === 'trace' ? 0.9 : type === 'wipe' ? 1.1 : 0.6);
    const units = [];
    const walk = (p, covered) => {
      const own = !!p.introOpt;
      if (!covered && (own || (p.kind !== 'group' && p !== this.root))) units.push(p);
      for (const c of p.children) walk(c, covered || own);
    };
    walk(this.root, false);
    const keyed = units.map((p, i) => ({ p, i, z: Math.round(p.bounds().min[2] * 1e3) / 1e3 }));
    if (type === 'assemble' || type === 'rise' || type === 'pop') keyed.sort((a, c) => a.z - c.z || a.i - c.i);
    const n = keyed.length;
    const spread = intro.stagger !== undefined ? intro.stagger * Math.max(0, n - 1) : Math.min(1.15, 0.11 * Math.max(0, n - 1));
    let end = 0;
    keyed.forEach(({ p }, rank) => {
      const o = p.introOpt || {};
      const rec = {
        type: o.type || type,
        delay: o.delay ?? (intro.delay ?? 0.15) + (n > 1 ? (rank / (n - 1)) * spread : 0),
        dur: o.dur ?? dur,
        from: o.from || intro.from || [0, 0, 1],
        dist: o.dist ?? intro.dist ?? this.extent * 0.12,   // short enough to stay inside the default padding
      };
      p.introRec = rec;
      if (rec.type !== 'none') end = Math.max(end, rec.delay + rec.dur);
    });
    this.introEnd = end;
    this.duration = def.duration ?? Math.max(end + 2.5, 4);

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
      this.stage.grid = g;
    }
    if (st.footprint) {
      const m = typeof st.footprint === 'number' ? st.footprint : span * 0.1;
      const w = size[0] + 2 * m, h = size[1] + 2 * m;
      const f = this.kit.outline(S2.rrect(w, h, Math.min(w, h) * 0.12, 10), { tone: 'detail' }).at(cx, cy, z0).dash(6, 5);
      f.isGuide = true; f.isFootprint = true; f.introRec = { type: 'trace', delay: 0.05, dur: 0.9 };
      this.stage.footprint = f;
    }
    this.root.node.updateWorldMatrix(true, true);
    this.fitTarget = null;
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

  cameraBasis() {
    const az = MathUtils.degToRad(this.baseAz + this.orbit.az);
    const el = MathUtils.degToRad(clamp(this.baseEl + this.orbit.el, 3, 89.9));
    const dir = new Vector3(Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)); // from target to camera
    const right = new Vector3().crossVectors(new Vector3(0, 0, 1), dir).normalize();
    const up = new Vector3().crossVectors(dir, right).normalize();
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
    const b = this.measure();
    const saved = this.orbit;
    this.orbit = { ...saved, az: 0, el: 0 };
    const rest = this.cameraBasis();
    this.orbit = saved;
    const e = this.extents(rest);
    const pad = this.def.fit?.pad ?? 0.14;
    const aspect = this.pipe.cssW / this.pipe.cssH;
    this.fitTarget = {
      pad, viewH: Math.max(e.h, e.w / aspect) * (1 + 2 * pad),
      radius: Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) * 2.5 + this.extent * 6,
    };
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
    const h = Math.max(viewH, Math.max(e.h, e.w / aspect) * (1 + 2 * pad)) / zoom, w = h * aspect;
    const cam = this.camera;
    cam.left = -w / 2; cam.right = w / 2; cam.top = h / 2; cam.bottom = -h / 2;
    cam.near = 0.01; cam.far = radius * 2;
    const b = this.restBounds;
    const mid = new Vector3((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
    const target = new Vector3().addScaledVector(B.right, e.cx).addScaledVector(B.up, e.cy).addScaledVector(B.dir, mid.dot(B.dir));
    cam.position.copy(target).addScaledVector(B.dir, radius);
    cam.lookAt(target);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    this.viewH = h;
    this.lineUniforms.uPxPerUnit.value = this.pipe.cssH / h;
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

      p.fill.layers.set(p.occlude ? LAYER.fill : LAYER.soft);
      if (glow && (look.hero.glow.strength > 0 || look.dots)) { p.fill.layers.enable(LAYER.glow); this.hasGlow = true; }
    }
  }

  // ------------------------------------------------------------------ size

  resize() {
    const w = Math.max(2, this.container.clientWidth), h = Math.max(2, this.container.clientHeight);
    const dpr = this.dprCap || Math.min(globalThis.devicePixelRatio || 1, 2);
    const changed = this.pipe.setSize(w, h, dpr);
    if (!changed) return false;
    this.lineUniforms.uRes.value.set(this.pipe.width, this.pipe.height);
    this.lineUniforms.uDpr.value = dpr;
    this.fillUniforms.uDpr.value = dpr;
    this.fitTarget = null;
    return true;
  }

  // ------------------------------------------------------------------ demo

  loadDemo() {
    this.states.reset();
    this.demoSteps = [];
    if (!this.demoOn || !this.def.demo) return;
    const steps = [...this.def.demo].sort((a, b) => a.at - b.at);
    for (const s of steps) {
      if (!Number.isFinite(s.at)) throw new Error(`rasm: every demo step needs a time, like { at: 2, click: "lid" }. Got ${JSON.stringify(s)}.`);
      const id = s.click || s.hover || s.move;
      if (typeof id === 'string' && !this.heroes.has(id)) throw new Error(`rasm: demo step at ${s.at}s refers to hero "${id}", but the heroes are: ${[...this.heroes.keys()].join(', ') || '(none)'}.`);
      this.demoSteps.push(s);
      this.states.now = s.at;
      if (s.hover) this.fire('hover', s.hover);
      if (s.click) { if (this.demoHover(s.at) !== s.click) this.fire('hover', s.click); this.fire('click', s.click); }
      if (s.leave) { const cur = this.demoHover(s.at - 1e-6); if (cur) this.fire('leave', cur); }
    }
  }

  /** Which hero the scripted cursor is over at time t. */
  demoHover(t) {
    let cur = null;
    for (const s of this.demoSteps) { if (s.at > t) break; if (s.hover) cur = s.hover; if (s.click) cur = s.click; if (s.leave || s.move) cur = typeof s.move === 'string' ? s.move : null; }
    return cur;
  }

  /** Run the built-in response and the author's handler for an event, at the time in states.now. */
  fire(kind, id) {
    const s = this.states.handle();
    const ch = (name, cfg) => { if (!this.states.channels.has(name)) this.states.channels.set(name, new Channel(cfg)); return this.states.channels.get(name); };
    const hover = ch(`hover:${id}`, { k: 210, c: 22 });
    const press = ch(`press:${id}`, { k: 520, c: 30 });
    const clicks = ch(`clicks:${id}`, { mode: 'step' });
    const on = ch(`on:${id}`, { k: 170, c: 20 });
    const t = this.states.now;
    if (kind === 'hover') hover.push(t, { to: 1 });
    else if (kind === 'leave') hover.push(t, { to: 0 });
    else if (kind === 'click') {
      press.push(t, { to: 1 }); press.push(t + 0.13, { to: 0 });
      clicks.push(t, { to: clicks.targetAt(t) + 1 });
      on.push(t, { to: on.targetAt(t) > 0.5 ? 0 : 1 });
    }
    const handler = this.def.on?.[kind];
    if (handler) handler(id, s);
    this.container.dispatchEvent(new CustomEvent(`rasm:${kind}`, { detail: { id, t }, bubbles: true }));
  }

  // ------------------------------------------------------------------ clock

  play() {
    if (this.playing) return;
    this.playing = true;
    this.lastWall = performance.now();
    const tick = (now) => {
      if (!this.playing) return;
      const dt = Math.min(0.1, (now - this.lastWall) / 1000);
      this.lastWall = now;
      this.t += dt;
      if (this.demoOn && this.demoSteps.length && this.t > this.duration) this.t = 0;
      this.tickOrbit?.(dt);
      this.frame(this.t);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  pause() { this.playing = false; cancelAnimationFrame(this.raf); }

  /** Show the exact frame at time t (seconds). Stops the live clock. Returns when it is on the canvas. */
  seek(t) {
    this.pause();
    this.t = Math.max(0, +t || 0);
    this.frame(this.t);
    return this.t;
  }

  /** Build the pose for time t and draw it. */
  frame(t) {
    const def = this.def;
    this.states.now = t;
    if (this.resize()) { /* size changed */ }
    this.placeCamera();
    const { right } = this.cameraBasis();
    const values = this.states.values(t);
    const f = {
      t, dt: 0, reduced: this.reduced, intro: this.introEnd > 0 ? clamp(t / this.introEnd) : 1, duration: this.duration,
      s: values, parts: Object.fromEntries(this.named), refs: this.refs,
      hover: (id) => values[`hover:${id}`], press: (id) => values[`press:${id}`], clicks: (id) => Math.round(values[`clicks:${id}`]), on: (id) => values[`on:${id}`],
      ramp, pulse, clamp, lerp, ease: EASE,
    };
    for (const p of this.allParts) p.resetFrame();
    if (def.update) {
      try { def.update(f); } catch (e) { if (!this.updateFailed) { this.updateFailed = true; this.fail(e); console.error(e); } }
    } else {
      // default hero response: lift a little on hover, dip on press
      for (const [id, parts] of this.heroes) {
        const lift = values[`hover:${id}`] * 0.03 - values[`press:${id}`] * 0.05;
        if (lift) for (const p of parts) p.offset(0, 0, lift * this.extent);
      }
    }
    const introT = this.reduced ? Infinity : t;
    const apply = (p, inherited) => {
      const d = p._d;
      let alpha = d.alpha * inherited.alpha, draw = d.draw, fill = d.fill * inherited.fill;
      if (p.introRec) {
        const pose = introPose(introT, p.introRec);
        d.x += pose.dx; d.y += pose.dy; d.z += pose.dz;
        d.sx *= pose.scale; d.sy *= pose.scale; d.sz *= pose.scale;
        alpha *= pose.opacity; draw *= pose.reveal; fill *= pose.fill;
      }
      if (p.hidden) alpha = 0;
      if (p.isGuide && !p.guideOn) alpha = 0;
      if (p.isGuide && !p.isFootprint) alpha *= this.look.stage.grid;
      p.sync();
      p.node.visible = alpha > 0.002;
      p.effAlpha = alpha;
      if (p.lines) {
        const stroke = p.kind === 'stroke';
        for (const m of [p.lines.material, p.echo.material]) {
          const u = m.uniforms;
          u.uOpacity.value = alpha;
          u.uReveal.value = draw;
          u.uRevealMode.value = draw < 0.9999 ? (stroke ? 1 : 2) : 0;
        }
        if (draw < 0.9999 && !stroke) this.wipeRange(p, right);
        p.echo.visible = !!p.echo.userData.on;
      }
      if (p.fill) p.fill.material.uniforms.uMix.value = clamp(fill * (draw < 0.9999 && p.kind === 'solid' ? ramp(draw, 0.5, 1, 'linear') : 1));
      for (const c of p.children) apply(c, p === this.root ? { alpha: 1, fill: 1 } : { alpha, fill });
    };
    apply(this.root, { alpha: 1, fill: 1 });
    this.root.node.updateWorldMatrix(true, true);
    this.updatePatterns(t);
    this.updateFades();
    this.updateCursor(t);
    this.render();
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
    this.fillUniforms.uTick.value = Math.floor(t * 2.5);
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
        const neg = ([lo, hi]) => (hi > lo ? [-hi, -lo] : [lo, hi]);     // u runs left to right as you face the wall
        p.wallSpans = { box: [x0, x1, y0, y1], y: [...span(1, y0), ...neg(span(1, y1))], x: [...span(0, x1), ...neg(span(0, x0))], z: walls ? [zLo, zHi] : null };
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
      if (p.wallSpans) { u.uBox.value.set(...p.wallSpans.box); u.uSpanY.value.set(...p.wallSpans.y); u.uSpanX.value.set(...p.wallSpans.x); }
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
      plate: look.plate, plateAlpha: look.plateAlpha, glow: look.hero.glow, hasGlow: this.hasGlow,
      grain: look.grain, grainSeed: this.def.seed ?? 1, vignette: look.vignette, dots: look.dots, pointer: ptr,
    });
    this.frames++;
  }

  // ------------------------------------------------------------------ scripted cursor

  updateCursor(t) {
    const el = this.cursor;
    if (!this.demoOn || !this.demoSteps.length) { el.style.display = 'none'; return; }
    const pts = [];
    const home = [this.pipe.cssW * 0.82, this.pipe.cssH * 0.86];
    for (const s of this.demoSteps) {
      const id = s.click || s.hover || (typeof s.move === 'string' ? s.move : null);
      let xy = null;
      if (id) xy = this.locate(id);
      else if (Array.isArray(s.move)) xy = [s.move[0] * this.pipe.cssW, s.move[1] * this.pipe.cssH];
      else if (s.leave) xy = home;
      if (xy) pts.push({ at: s.at, xy, click: !!s.click });
    }
    if (!pts.length) { el.style.display = 'none'; return; }
    // travel to each point over the 0.55 s before it
    let pos = home, down = 0;
    let prev = { at: -Infinity, xy: home };
    for (const p of pts) {
      const k = ramp(t, p.at - 0.55, p.at, 'inOutCubic');
      if (t >= p.at - 0.55) pos = [lerp(prev.xy[0], p.xy[0], k), lerp(prev.xy[1], p.xy[1], k)];
      if (p.click) down = Math.max(down, pulse(t, p.at - 0.02, p.at + 0.05, p.at + 0.1, p.at + 0.22, 'outQuad'));
      if (t < p.at) break;
      prev = p;
    }
    const show = ramp(t, pts[0].at - 0.75, pts[0].at - 0.45, 'outQuad');
    el.style.display = show > 0.01 ? 'block' : 'none';
    el.style.opacity = String(show);
    el.style.transform = `translate(${pos[0].toFixed(2)}px, ${pos[1].toFixed(2)}px) scale(${(1 - 0.14 * down).toFixed(3)})`;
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
    ray.setFromCamera(new Vector2((x / this.pipe.cssW) * 2 - 1, -((y / this.pipe.cssH) * 2 - 1)), this.camera);
    const meshes = [];
    for (const p of this.allParts) if (p.fill && p.fill.visible && p.effAlpha > 0.5 && visibleUp(p.node)) meshes.push(p.fill);
    const hit = ray.intersectObjects(meshes, false)[0];
    if (!hit) return null;
    let p = hit.object.userData.part;
    while (p) { if (p.heroId) return p.heroId; p = p.parent; }
    return null;
  }

  /** A point (CSS px) where the hero `id` is really under the pointer, or null when it is fully covered. */
  locate(id) {
    const parts = this.heroes.get(id);
    if (!parts) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of parts) { const b = this.screenBox(p); if (!b) continue; x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); }
    if (x0 === Infinity) return null;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    if (this.pick(cx, cy) === id) return [cx, cy];
    for (const n of [5, 9]) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = x0 + ((i + 0.5) / n) * (x1 - x0), y = y0 + ((j + 0.5) / n) * (y1 - y0);
      if (this.pick(x, y) === id) return [x, y];
    }
    return null;
  }

  // ------------------------------------------------------------------ settings

  set({ style, theme, accent, stage, demo, transparent } = {}) {
    if (style !== undefined) { if (typeof style === 'string' && !STYLE_NAMES.includes(style)) throw new Error(`rasm: there is no style "${style}". Styles: ${STYLE_NAMES.join(', ')}.`); this.styleName = style; }
    if (theme !== undefined) this.themePref = theme;
    if (accent !== undefined) { hex(accent); this.accentHex = accent; }
    if (stage !== undefined) this.stageOn = !!stage;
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
    const parts = this.userParts.filter((p) => !p.isGuide && p.kind !== 'group').map((p, i) => ({
      name: p.id || `#${i}`, kind: p.kind, hero: p.heroId, accent: p.accented, visible: visibleUp(p.node), alpha: round(p.effAlpha ?? 1),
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
      camera: { azimuth: round(this.baseAz + this.orbit.az), elevation: round(this.baseEl + this.orbit.el), zoom: round(this.baseZoom * this.orbit.zoom, 3) },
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

  dispose() {
    this.pause();
    this.detach?.();
    this.ro?.disconnect();
    this.mq?.removeEventListener?.('change', this.onScheme);
    const reg = registry();
    reg.figures = reg.figures.filter((f) => f !== this);
    for (const p of this.allParts) { p.fill?.geometry.dispose(); p.fill?.material.dispose(); p.lines?.geometry.dispose(); p.lines?.material.dispose(); p.echo?.material.dispose(); }
    this.pipe.dispose();
    this.canvas.remove(); this.cursor.remove();
  }
}

const round = (v, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : v);
function visibleUp(node) { for (let n = node; n; n = n.parent) if (!n.visible) return false; return true; }
function niceStep(x) {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(x, 1e-9))));
  const m = x / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

function makeCursor() {
  const el = document.createElement('div');
  el.className = 'rasm-cursor';
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText = 'position:absolute;left:0;top:0;width:28px;height:28px;margin:-3px 0 0 -9px;pointer-events:none;display:none;transform-origin:9px 3px;will-change:transform;z-index:2;';
  el.innerHTML = '<svg viewBox="0 0 28 28" width="28" height="28" xmlns="http://www.w3.org/2000/svg"><path d="M9 3.2c0-1 .8-1.7 1.7-1.7s1.7.8 1.7 1.7v8.1l.6-.1v-1c0-.9.7-1.6 1.6-1.6s1.6.7 1.6 1.6v1.3l.5-.1c.2-.7.8-1.2 1.6-1.2.9 0 1.6.7 1.6 1.6v1.2c.2-.5.8-.9 1.4-.9.9 0 1.6.7 1.6 1.6v5.6c0 3.9-3.100 7-7 7h-1.700c-2.400 0-4.600-1.200-5.900-3.200l-4.500-6.900c-.5-.8-.3-1.800.5-2.300.700-.5 1.700-.3 2.200.3L9 16.300z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  return el;
}

/** Mount a figure definition into an element. */
export function mount(container, def, opts = {}) {
  if (!container) throw new Error('rasm: mount() needs an element to draw into.');
  return new Figure(container, def, opts);
}
