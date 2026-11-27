// The kit: what a figure's `build(k)` uses to make parts. A Part is a solid (faces + lines), a stroke (lines only)
// or an empty group. Parts form a tree; moving a part moves its children.
//
// Two kinds of calls on a Part:
//   build time (in `build`)    at, on, sit, rot, scale, pivot, name, hero, fill, tone, dash ...  set the REST pose and look
//   frame time (in `update`)   offset, turn, grow, alpha, draw                                   add to the rest pose for this frame only
// Every frame starts again from the rest pose, so `update` is a pure function of the clock.

import { Group, Mesh, BufferGeometry, BufferAttribute, Vector3, Matrix4, MathUtils } from '../three.js';
import { analyze, segmentsOf, strokeSegments, SEG_STRIDE } from './edges.js';
import { lineMesh, TONE } from './lines.js';
import { fillMaterial } from './fills.js';
import { LAYER } from './render.js';
import { SeamPass } from './seams.js';
import * as S2 from './shapes.js';
import * as S3 from './solids.js';

const PATTERN_ID = { digits: 1, cells: 2, hatch: 3, dots: 4, bits: 5 };
const TONES = Object.keys(TONE);
const v3 = new Vector3();

export class Part {
  constructor(fig, geo = null, opts = {}) {
    this.fig = fig;
    this.id = null;
    this.kind = geo ? (opts.stroke ? 'stroke' : 'solid') : 'group';
    this.parent = null;
    this.children = [];
    this.pos = [0, 0, 0]; this.rotation = [0, 0, 0]; this.scl = [1, 1, 1]; this.piv = [0, 0, 0];
    this.heroId = null; this.accented = false;
    this.fillMode = opts.stroke ? 'none' : 'auto';
    this.toneForce = opts.tone || null;
    this.dashes = opts.dash || null;
    this.widthScale = 1;
    this.patternOpt = undefined;      // undefined = style default, false = off, object = override
    this.introOpt = null;
    this.hidden = false;
    this.decal = !!opts.decal;
    this.crease = opts.crease ?? 32;
    this.fadeRadius = 0;
    this.occlude = true;
    this._d = null;
    this.resetFrame();

    this.node = new Group();       // rest position
    this.turnNode = new Group();   // pivot, rotation, scale
    this.body = new Group();       // geometry and children
    this.node.add(this.turnNode); this.turnNode.add(this.body);
    this.node.userData.part = this;

    this.fill = null; this.lines = null; this.echo = null;
    this.localPoints = null;       // Float32Array of points used for bounds
    this.stats = { triangles: 0, segments: 0, degenerate: 0, open: 0, nonManifold: 0, nonFinite: 0 };
    if (geo) this.setGeometry(geo, opts);
    if (fig.root) fig.root.add(this);
    fig.allParts.push(this);
  }

  // ------------------------------------------------------------ geometry

  setGeometry(geo, opts = {}) {
    const fig = this.fig;
    let rows;
    if (opts.stroke) {
      const chunks = geo.strokes.map((s, i) => strokeSegments(s.points, { closed: s.closed, chainId: i }));
      rows = concat(chunks);
      const pts = [];
      for (const s of geo.strokes) for (const p of s.points) pts.push(p[0], p[1], p[2]);
      this.localPoints = Float32Array.from(pts);
      this.stats.segments = rows.length / SEG_STRIDE;
    } else {
      const an = analyze(geo.positions, geo.indices, { crease: this.crease });
      if (an.stats.triangles === 0) throw new Error('rasm: a solid has no triangles. Check its sizes: a width, height or radius is probably 0 or NaN.');
      const n = an.tri.length;
      const pos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) pos.set(an.P.subarray(an.tri[i] * 3, an.tri[i] * 3 + 3), i * 3);
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(pos, 3));
      g.setAttribute('normal', new BufferAttribute(an.normals, 3));
      g.computeBoundingSphere();
      const mat = fillMaterial(fig.fillUniforms);
      if (this.decal) { mat.polygonOffsetFactor = 0.4; mat.polygonOffsetUnits = 0; }
      this.fill = new Mesh(g, mat);
      this.fill.userData.part = this;
      SeamPass.tag(this.fill, (fig.seamIds = (fig.seamIds || 0) + 1), () => this.effAlpha ?? 1);
      this.body.add(this.fill);
      const rim = (geo.rims || []).map((loop, i) => strokeSegments(loop, { closed: true, chainId: 1e4 + i }));
      // rim strokes behave like creases: give them kind HARD-like tone by tagging them as marks in the crease tone
      rows = concat([segmentsOf(an), ...rim]);
      this.rimStart = segmentsOf(an).length / SEG_STRIDE;
      this.localPoints = an.P;
      this.stats = { ...an.stats, segments: rows.length / SEG_STRIDE };
      this.zRange = [an.bounds.min[2], an.bounds.max[2]];
    }
    this.lines = lineMesh(rows, fig.lineUniforms, opts.stroke ? TONE.detail : TONE.crease);
    this.lines.layers.set(LAYER.line);
    this.echo = new Mesh(this.lines.geometry, this.lines.material.clone());
    // the clone must keep pointing at the figure's shared uniforms
    for (const key of Object.keys(fig.lineUniforms)) this.echo.material.uniforms[key] = fig.lineUniforms[key];
    this.echo.material.uniforms.uPass = { value: 1 };
    this.echo.frustumCulled = false;
    this.echo.layers.set(LAYER.line);
    this.echo.visible = false;
    this.body.add(this.lines, this.echo);
    return this;
  }

  // ------------------------------------------------------------ build-time: pose

  /** Rest position of the part's origin, in its parent's space. Solids stand on their origin. */
  at(x = 0, y = 0, z = 0) { this.pos = [num(x, 'at x'), num(y, 'at y'), num(z, 'at z')]; return this.sync(); }
  move(dx = 0, dy = 0, dz = 0) { this.pos = [this.pos[0] + dx, this.pos[1] + dy, this.pos[2] + dz]; return this.sync(); }
  /** Rest rotation in degrees about the x, y and z axes (applied in that order), around the pivot. */
  rot(rx = 0, ry = 0, rz = 0) { this.rotation = [num(rx, 'rot x'), num(ry, 'rot y'), num(rz, 'rot z')]; return this.sync(); }
  scale(sx = 1, sy = sx, sz = sx) { this.scl = [sx, sy, sz]; return this.sync(); }
  /** The point (in the part's own space) that rotation and scale happen around. Default: the origin. */
  pivot(x = 0, y = 0, z = 0) { this.piv = [x, y, z]; return this.sync(); }

  /** Lift or lower the part so its lowest point rests at world height z. */
  sit(z = 0) {
    const b = this.bounds();
    return this.shiftWorld(0, 0, z - b.min[2]);
  }

  /** Stand this part on top of `other`, centred on it, then shifted by (dx, dy). */
  on(other, dx = 0, dy = 0) {
    if (!(other instanceof Part)) throw new Error('rasm: .on() needs another part.');
    const o = other.bounds();
    const me = this.bounds();
    return this.shiftWorld(
      (o.min[0] + o.max[0]) / 2 + dx - (me.min[0] + me.max[0]) / 2,
      (o.min[1] + o.max[1]) / 2 + dy - (me.min[1] + me.max[1]) / 2,
      o.max[2] - me.min[2],
    );
  }

  /** Move the rest position by a world-space vector (converted into the parent's space). */
  shiftWorld(wx, wy, wz) {
    const parent = this.node.parent;
    const a = new Vector3(0, 0, 0), b = new Vector3(wx, wy, wz);
    if (parent) {
      parent.updateWorldMatrix(true, false);
      const inv = new Matrix4().copy(parent.matrixWorld).invert();
      a.applyMatrix4(inv); b.applyMatrix4(inv);
    }
    this.pos = [this.pos[0] + b.x - a.x, this.pos[1] + b.y - a.y, this.pos[2] + b.z - a.z];
    return this.sync();
  }

  // ------------------------------------------------------------ build-time: identity and look

  /** A unique name. Named parts are passed to `update` as `f.parts.<name>` and appear in the verify report. */
  name(id) {
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]*$/i.test(id)) throw new Error(`rasm: a part name must be letters, digits or dashes, got "${id}".`);
    if (this.fig.named.has(id) && this.fig.named.get(id) !== this) throw new Error(`rasm: two parts are both named "${id}". Names must be unique.`);
    if (this.id) this.fig.named.delete(this.id);
    this.id = id; this.fig.named.set(id, this);
    return this;
  }

  /**
   * Make this the hero: it takes the accent look and answers hover and click. Parts sharing a hero id act as one.
   * @param {string} [id] defaults to the part's name
   */
  hero(id) {
    const hid = id || this.id;
    if (!hid) throw new Error('rasm: hero() needs an id, or name the part first.');
    this.heroId = hid; this.accented = true;
    if (!this.fig.heroes.has(hid)) this.fig.heroes.set(hid, []);
    if (!this.fig.heroes.get(hid).includes(this)) this.fig.heroes.get(hid).push(this);
    return this;
  }

  /** Give the part the accent look without making it interactive (a cursor block, a status light). */
  accent(on = true) { this.accented = on; return this; }

  /**
   * What the faces are painted with: 'auto' (the style decides), 'plate', 'none' (see-through, hides nothing),
   * 'ink' (solid dark), 'accent', or a '#rrggbb' colour.
   */
  fillWith(mode) { this.fillMode = mode; if (mode === 'none') this.occlude = false; return this; }
  /** Lines only: no faces, so the part hides nothing behind it. */
  ghost() { this.fillMode = 'none'; this.occlude = false; return this; }
  /** Force every line of the part to one tone: contour, crease, detail, guide, accent or ink. */
  tone(name) {
    if (!TONES.includes(name)) throw new Error(`rasm: there is no tone "${name}". Tones: ${TONES.join(', ')}.`);
    this.toneForce = name; return this;
  }
  /** Dashed lines: dash and gap lengths in CSS px. dash(0) makes them solid again. */
  dash(d = 6, gap = d * 0.8) { this.dashes = d > 0 ? [d, gap] : null; return this; }
  /** Line width multiplier for this part. */
  weight(s) { this.widthScale = s; return this; }
  /**
   * Wall print or hatching, for styles that have one. false switches it off for this part.
   * bits: { band: [z0, z1], cell, density, cells, edge, type: 'bits' | 'digits' | 'cells' | 'dots' }.
   * sketch: { spacing, angle, width, jitter }. See references/styles.md.
   */
  pattern(opt) { this.patternOpt = opt; return this; }
  /** How this part enters: { type, delay, dur, from: [x, y, z], dist }. type 'none' shows it from the first frame. */
  intro(opt) {
    if (typeof opt !== 'string' && (!opt || typeof opt !== 'object' || Array.isArray(opt))) throw new Error(`rasm: .intro() takes a type such as 'pop', or settings { type, delay, dur, from, dist }, got ${JSON.stringify(opt)}.`);
    this.introOpt = { ...(this.introOpt || {}), ...(typeof opt === 'string' ? { type: opt } : opt) };
    return this;
  }
  /** Hide in the rest pose (show it later with alpha() in update). */
  hide(h = true) { this.hidden = h; return this; }
  /** Lines fade out with distance from the part's origin (used by floor grids). */
  fade(radius) { this.fadeRadius = radius; return this; }

  // ------------------------------------------------------------ tree

  add(...kids) {
    for (const k of kids.flat()) {
      if (!(k instanceof Part)) throw new Error('rasm: add() takes parts.');
      if (k.parent) { k.parent.children.splice(k.parent.children.indexOf(k), 1); k.node.removeFromParent(); }
      k.parent = this; this.children.push(k); this.body.add(k.node);
    }
    return this;
  }

  /** A copy with the same shape and look (not the children), free to place elsewhere. */
  clone() {
    const p = new Part(this.fig, null);
    p.kind = this.kind; p.crease = this.crease; p.decal = this.decal;
    if (this.fill) {
      const mat = fillMaterial(this.fig.fillUniforms);
      mat.polygonOffsetFactor = this.fill.material.polygonOffsetFactor; mat.polygonOffsetUnits = this.fill.material.polygonOffsetUnits;
      p.fill = new Mesh(this.fill.geometry, mat); p.fill.userData.part = p; p.body.add(p.fill);
      SeamPass.tag(p.fill, (this.fig.seamIds = (this.fig.seamIds || 0) + 1), () => p.effAlpha ?? 1);
    }
    if (this.lines) {
      p.lines = lineMesh(new Float32Array(0), this.fig.lineUniforms);
      p.lines.geometry.dispose(); p.lines.geometry = this.lines.geometry;
      p.lines.userData.segments = this.lines.userData.segments;
      p.lines.layers.set(LAYER.line);
      p.echo = new Mesh(p.lines.geometry, p.lines.material.clone());
      for (const key of Object.keys(this.fig.lineUniforms)) p.echo.material.uniforms[key] = this.fig.lineUniforms[key];
      p.echo.material.uniforms.uPass = { value: 1 };
      p.echo.frustumCulled = false; p.echo.layers.set(LAYER.line); p.echo.visible = false;
      p.body.add(p.lines, p.echo);
    }
    p.localPoints = this.localPoints; p.stats = { ...this.stats }; p.zRange = this.zRange; p.rimStart = this.rimStart;
    p.pos = [...this.pos]; p.rotation = [...this.rotation]; p.scl = [...this.scl]; p.piv = [...this.piv];
    p.fillMode = this.fillMode; p.toneForce = this.toneForce; p.dashes = this.dashes; p.widthScale = this.widthScale;
    p.patternOpt = this.patternOpt; p.occlude = this.occlude; p.accented = this.accented; p.fadeRadius = this.fadeRadius;
    return p.sync();
  }

  // ------------------------------------------------------------ frame-time (use inside update)

  resetFrame() { this._d = { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1, alpha: 1, draw: 1, fill: 1 }; }
  /** Move by (dx, dy, dz) for this frame. */
  offset(dx = 0, dy = 0, dz = 0) { const d = this._d; d.x += this.fnum(dx, 'offset'); d.y += this.fnum(dy, 'offset'); d.z += this.fnum(dz, 'offset'); return this; }
  /** Rotate by degrees for this frame, around the pivot. */
  turn(rx = 0, ry = 0, rz = 0) { const d = this._d; d.rx += this.fnum(rx, 'turn'); d.ry += this.fnum(ry, 'turn'); d.rz += this.fnum(rz, 'turn'); return this; }
  /** Scale for this frame, around the pivot. */
  grow(sx = 1, sy = sx, sz = sx) { const d = this._d; d.sx *= this.fnum(sx, 'grow'); d.sy *= this.fnum(sy, 'grow'); d.sz *= this.fnum(sz, 'grow'); return this; }
  /** Opacity 0..1 for this frame: lines fade, faces go towards the plate colour. 0 removes the part, so it hides nothing. */
  alpha(a) { this._d.alpha *= Math.min(1, Math.max(0, this.fnum(a, 'alpha'))); return this; }
  /** Draw-on progress 0..1 for this frame: strokes draw along their length, solids wipe across. */
  draw(p) { this._d.draw *= Math.min(1, Math.max(0, this.fnum(p, 'draw'))); return this; }
  /** A number for a frame-time call, or an error that names the call and the part: NaN here would silently blank the part. */
  fnum(v, call) {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`rasm: ${call}() on ${this.id ? `part "${this.id}"` : 'a part'} was given ${typeof v === 'number' ? v : JSON.stringify(v)}; it needs finite numbers. Check the values in update(f): an unknown state reads 0, a division by 0 gives Infinity or NaN.`);
    return v;
  }

  // ------------------------------------------------------------ internals

  sync() {
    this.node.position.set(this.pos[0] + this._d.x, this.pos[1] + this._d.y, this.pos[2] + this._d.z);
    this.turnNode.position.set(this.piv[0], this.piv[1], this.piv[2]);
    this.turnNode.rotation.set(MathUtils.degToRad(this.rotation[0] + this._d.rx), MathUtils.degToRad(this.rotation[1] + this._d.ry), MathUtils.degToRad(this.rotation[2] + this._d.rz));
    this.turnNode.scale.set(this.scl[0] * this._d.sx, this.scl[1] * this._d.sy, this.scl[2] * this._d.sz);
    this.body.position.set(-this.piv[0], -this.piv[1], -this.piv[2]);
    return this;
  }

  /** World-space bounding box of this part and its children at the current pose. */
  bounds() {
    this.fig.root.node.updateWorldMatrix(true, true);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    this.eachPoint((x, y, z) => {
      if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x;
      if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y;
      if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z;
    });
    if (min[0] === Infinity) return { min: [...this.pos], max: [...this.pos], empty: true };
    return { min, max };
  }

  /** Call fn(x, y, z) with every vertex of this part and its children, in world space. */
  eachPoint(fn, { skipGuides = false } = {}) {
    if (skipGuides && this.isGuide) return;
    if (this.localPoints) {
      const m = this.body.matrixWorld;
      const P = this.localPoints;
      for (let i = 0; i < P.length; i += 3) { v3.set(P[i], P[i + 1], P[i + 2]).applyMatrix4(m); fn(v3.x, v3.y, v3.z); }
    }
    for (const c of this.children) c.eachPoint(fn, { skipGuides });
  }

  get top() { return this.bounds().max[2]; }
  get center() { const b = this.bounds(); return [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2]; }
  get size() { const b = this.bounds(); return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]; }
}

function concat(chunks) {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Float32Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

function num(v, what) {
  if (!Number.isFinite(v)) throw new Error(`rasm: ${what} must be a finite number, got ${v}.`);
  return v;
}

export { PATTERN_ID };

/**
 * The object passed to `build(k)`.
 */
export function createKit(fig) {
  const solid = (geo, opts) => new Part(fig, geo, opts);
  const axisMap = (geo, axis) => {
    if (!axis || axis === 'z') return geo;
    // 'y': the shape is a front view (shape x = world x, shape y = world z). The extrusion's top faces the front (-y).
    // 'x': the shape is a right-side view (shape x = world y, shape y = world z). The extrusion's top faces right (+x).
    // Both are pure rotations, so faces keep pointing outward.
    if (axis === 'y') return S3.mapGeo(geo, (x, y, z) => [x, -z, y]);
    if (axis === 'x') return S3.mapGeo(geo, (x, y, z) => [z, x, y]);
    throw new Error(`rasm: axis must be 'x', 'y' or 'z', got "${axis}".`);
  };
  // axis 'x' or 'y' lays a solid that was built standing up on its side, centred on its origin along that axis
  const lay = (geo, axis) => {
    if (!axis || axis === 'z') return geo;
    const b = S3.geoBounds(geo), mid = (b.min[2] + b.max[2]) / 2;
    return axisMap(S3.mapGeo(geo, (x, y, z) => [x, y, z - mid]), axis);
  };

  // Options every solid takes, on top of its own; the solid makers check that nothing else was passed.
  const COMMON = ['crease', 'tone', 'dash'];
  const PRISM = ['round', 'roundBottom', 'taper', 'seg', 'rim'];
  /** [all the options, the ones the geometry builder reads]; throws on an unknown name or a bad crease. */
  const check = (opts, name, own) => {
    const o = S2.options(opts, `k.${name}`, [...own, ...COMMON]);
    if (o.crease !== undefined && !(typeof o.crease === 'number' && o.crease >= 0 && o.crease <= 180)) throw new Error(`rasm: k.${name} crease must be an angle in degrees from 0 to 180 (default 32), got ${typeof o.crease === 'string' ? JSON.stringify(o.crease) : o.crease}.`);
    const { crease, tone, dash, axis, ...rest } = o;
    return [o, rest];
  };
  // A round part with fewer than 12 sides turns more than 30 degrees from one side to the next, so at the default
  // crease every side would be drawn as a line. Unless the author chose a crease, keep such a part round.
  // A cylinder or cone with 3 to 8 sides is the exception (`from` 9): there the count names a shape, a hexagonal
  // bolt head or an octagonal post, and its edges are the point.
  const roundCrease = (o, seg, from = 3) => (o.crease === undefined && typeof seg === 'number' && seg >= from && seg < 12 ? { ...o, crease: 360 / seg + 2 } : o);

  const k = {
    // ---- 2D shapes
    rect: S2.rect, rrect: S2.rrect, circle: S2.circle, ellipse: S2.ellipse, ngon: S2.ngon, star: S2.star, pill: S2.pill,
    ring: S2.ring, sector: S2.sector, gear: S2.gear, poly: S2.poly, path: S2.path,
    /** A smooth closed outline through points. */
    spline: S2.spline,
    /** Every separate outline of SVG path data as its own shape (path() keeps only the largest). */
    paths: S2.paths,
    shape: (outer, holes) => new S2.Shape2(outer, holes),

    // ---- 3D paths: plain lists of [x, y, z] for tube, sweep, stroke
    arc: S3.arc, helix: S3.helix, bezier: S3.bezier, polyline: S3.polyline, hang: S3.hang,
    /** The outline of a 2D shape as a closed loop of 3D points. opts: { plane, at, hole }. */
    loop: S3.loopPath,
    /** A smooth curve through 3D points. opts: { closed, steps }. */
    smooth: S3.smoothPath,

    // ---- solids (stand on z = 0, centred in x and y)
    /**
     * Extrude a shape. opts: { round, roundBottom, taper, rim, axis }.
     * axis 'z' (default) extrudes up from the ground. axis 'y' reads the shape as a front view and gives it depth;
     * axis 'x' reads it as a right-side view and gives it width. For 'x' and 'y' the part's origin is the shape's
     * origin at mid-depth, `round` rounds the edge that faces the viewer (front or right), and `.sit()` grounds it.
     */
    prism(shape, height, opts) { const [o, rest] = check(opts, 'prism', [...PRISM, 'axis']); return solid(lay(S3.extrude(shape, height, rest), o.axis), o); },
    /** Box w (x) by d (y) by h (z). opts: { r: corner radius in plan, round: top edge fillet, roundBottom }. */
    box(w, d, h, opts) {
      const [o, { r, ...rest }] = check(opts, 'box', ['r', ...PRISM]);
      return solid(S3.extrude(r ? S2.rrect(w, d, r) : S2.rect(w, d), h, rest), o);
    },
    /** Box with every edge and corner rounded with radius r. opts: { seg, rims: 'all' | 'top' | false }. */
    rbox(w, d, h, r, opts) { const [o, rest] = check(opts, 'rbox', ['seg', 'rims']); return solid(S3.rbox(w, d, h, r, rest), o); },
    // The round solids take axis: 'x' or 'y' to lie on their side, centred on their origin (like prism).
    cylinder(r, h, opts) {
      const [o, { seg = 48, roundSeg, ...rest }] = check(opts, 'cylinder', ['seg', 'roundSeg', 'round', 'roundBottom', 'taper', 'rim', 'axis']);
      return solid(lay(S3.extrude(S2.circle(r, seg), h, { ...rest, seg: roundSeg }), o.axis), roundCrease(o, seg, 9));
    },
    cone(r, h, opts) { const [o, rest] = check(opts, 'cone', ['r2', 'seg', 'axis']); return solid(lay(S3.cone(r, h, rest), o.axis), roundCrease(o, rest.seg ?? 48, 9)); },
    pyramid(sides, r, h, opts) { const [o, rest] = check(opts, 'pyramid', ['r2', 'axis']); return solid(lay(S3.cone(r, h, { ...rest, sides }), o.axis), o); },
    sphere(r, opts) { const [o, rest] = check(opts, 'sphere', ['seg']); return solid(S3.sphere(r, rest), roundCrease(o, rest.seg ?? 48)); },
    dome(r, opts) { const [o, rest] = check(opts, 'dome', ['seg', 'axis']); return solid(lay(S3.dome(r, rest), o.axis), roundCrease(o, rest.seg ?? 48)); },
    capsule(r, h, opts) { const [o, rest] = check(opts, 'capsule', ['seg', 'axis']); return solid(lay(S3.capsule(r, h, rest), o.axis), roundCrease(o, rest.seg ?? 40)); },
    torus(R, r, opts) { const [o, rest] = check(opts, 'torus', ['seg', 'tube', 'axis']); return solid(lay(S3.torus(R, r, rest), o.axis), roundCrease(o, Math.min(rest.seg ?? 64, rest.tube ?? 20))); },
    wedge(w, d, h, opts) { const [o] = check(opts, 'wedge', []); return solid(S3.wedge(w, d, h), o); },
    /** Revolve [[radius, z], ...] around the vertical axis. opts: { seg, cap, closed, angle, axis }. */
    lathe(profile, opts) { const [o, rest] = check(opts, 'lathe', ['seg', 'cap', 'closed', 'angle', 'axis']); return solid(lay(S3.lathe(profile, rest), o.axis), roundCrease(o, rest.seg ?? 48)); },
    /** Blend through cross-sections [{ shape, z, scale, rotate, at }, ...]. opts: { smooth, steps, cap, axis }. */
    loft(sections, opts) { const [o, rest] = check(opts, 'loft', ['smooth', 'steps', 'cap', 'axis']); return solid(lay(S3.loft(sections, rest), o.axis), o); },
    /** Round tube through 3D points (absolute coordinates). opts: { seg, closed, smooth, steps, scale, twist, cap }. */
    tube(points, r, opts) { const [o, rest] = check(opts, 'tube', ['seg', 'closed', 'smooth', 'steps', 'scale', 'twist', 'cap']); return solid(S3.tube(points, r, rest), roundCrease(o, rest.seg ?? 16)); },
    /** Sweep any 2D shape along 3D points; the shape's y axis points up. opts as tube, plus up. */
    sweep(shape, points, opts) { const [o, rest] = check(opts, 'sweep', ['closed', 'smooth', 'steps', 'scale', 'twist', 'cap', 'up']); return solid(S3.sweep(shape, points, rest), o); },
    /** A surface from fn(u, v) => [x, y, z], u and v from 0 to 1. opts: { closedU, closedV, thickness, base, flip }. */
    surface(fn, nu, nv, opts) {
      // the options may come in place of nu or nv: surface(fn, { thickness })
      if (nu && typeof nu === 'object') { opts = nu; nu = undefined; nv = undefined; } else if (nv && typeof nv === 'object') { opts = nv; nv = undefined; }
      const [o, rest] = check(opts, 'surface', ['closedU', 'closedV', 'thickness', 'base', 'flip']);
      return solid(S3.surface(fn, nu ?? 24, nv ?? nu ?? 24, rest), o);
    },
    // Faceted solids draw every edge between two faces that meet at more than 8 degrees (crease: 8), not 32.
    /** Any polyhedron: corner points and faces as lists of corner numbers (any number of corners per face). */
    polyhedron(vertices, faces, opts) { const [o] = check(opts, 'polyhedron', []); return solid(S3.polyhedron(vertices, faces), { crease: 8, ...o }); },
    /** The convex solid round a set of points [[x, y, z], ...]: gems, rocks, dice. The faces are worked out for you. */
    hull(points, opts) { const [o] = check(opts, 'hull', []); return solid(S3.hull(points), { crease: 8, ...o }); },
    /** Any triangle mesh: a THREE.BufferGeometry, or { positions, indices }. opts: { crease } in degrees. */
    mesh(geometry, opts) { const [o] = check(opts, 'mesh', []); return solid(S3.fromGeometry(geometry), o); },
    /** Several geos or parts' raw geometry fused into one part (no boolean; faces are simply combined). */
    geo: S3,

    // ---- flat things
    /**
     * A flat filled shape with an outline, lying in a plane: 'xy' (on the ground, facing up),
     * 'xz' (upright, facing the front, -y) or 'yz' (upright, facing right, +x). Wins against the face it lies on.
     */
    face(shape, opts = {}) {
      const plane = opts.plane || 'xy';
      if (!['xy', 'xz', 'yz'].includes(plane)) throw new Error(`rasm: face() plane must be 'xy' (lying flat, facing up), 'xz' (upright, facing the front) or 'yz' (upright, facing right), got ${JSON.stringify(plane)}.`);
      // A face is a very thin slab. Its thickness follows its size: a fixed thickness is welded shut on a large
      // face (stray lines across it) and shows as a double outline on a tiny one.
      const b = shape.bounds();
      const geo = S3.extrude(shape, 1e-4 * Math.max(Math.hypot(b.w, b.h), 1e-9), { rim: false });
      const mapped = plane === 'xy' ? geo : S3.mapGeo(geo, plane === 'xz' ? (x, y, z) => [x, -z, y] : (x, y, z) => [z, x, y]);
      return solid(mapped, { ...opts, decal: true });
    },
    /** Lines only: a polyline through 3D points. opts: { closed, tone, dash }. */
    stroke(points, opts = {}) {
      if (!Array.isArray(points) || points.length < 2) throw new Error('rasm: stroke() needs at least 2 points [x, y, z].');
      return new Part(fig, { strokes: [{ points: points.map((p) => [p[0], p[1], p[2] ?? 0]), closed: !!opts.closed }] }, { ...opts, stroke: true });
    },
    /** Lines only: the outline of a 2D shape (and its holes) in a plane ('xy', 'xz' or 'yz'). */
    outline(shape, opts = {}) {
      const plane = opts.plane || 'xy';
      const to3 = plane === 'xy' ? ([x, y]) => [x, y, 0] : plane === 'xz' ? ([x, y]) => [x, 0, y] : ([x, y]) => [0, x, y];
      return new Part(fig, { strokes: shape.loops.map((l) => ({ points: l.map(to3), closed: true })) }, { ...opts, stroke: true });
    },
    /** Several strokes as one part: [{ points, closed }, ...] or [[p, p, ...], ...]. */
    strokes(list, opts = {}) {
      const strokes = list.map((s) => (Array.isArray(s) ? { points: s, closed: false } : s)).map((s) => ({ points: s.points.map((p) => [p[0], p[1], p[2] ?? 0]), closed: !!s.closed }));
      return new Part(fig, { strokes }, { ...opts, stroke: true });
    },

    // ---- structure
    group(...kids) { const g = new Part(fig, null); if (kids.length) g.add(...kids); return g; },
    /** Call make(i, j, x, y) for an nx by ny grid spaced dx, dy and centred on the origin. Each returned part is moved to its cell. */
    grid(nx, ny, dx, dy, make) {
      const g = new Part(fig, null);
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const x = (i - (nx - 1) / 2) * dx, y = (j - (ny - 1) / 2) * dy;
        const p = make(i, j, x, y);
        if (p instanceof Part) { p.move(x, y, 0); g.add(p); }
      }
      return g;
    },
    /** `count` copies of what make(i, angleDeg) returns, turned around the vertical axis. */
    ringOf(count, make) {
      const g = new Part(fig, null);
      for (let i = 0; i < count; i++) { const p = make(i, (i / count) * 360); if (p instanceof Part) g.add(p); }
      return g;
    },
  };
  return k;
}
