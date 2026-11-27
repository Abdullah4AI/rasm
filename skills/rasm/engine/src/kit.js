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

// What to use in update(f) in place of a call that sets the rest pose (see Part.made).
const BUILD_ONLY = {
  at: 'move a part with .offset(dx, dy, dz), counted from the rest position it was given in build(k)',
  move: 'move a part with .offset(dx, dy, dz), counted from the rest position it was given in build(k)',
  on: 'move a part with .offset(dx, dy, dz), counted from the rest position it was given in build(k)',
  sit: 'move a part with .offset(dx, dy, dz), counted from the rest position it was given in build(k)',
  rot: 'turn a part with .turn(rx, ry, rz), which adds to the rest rotation it was given in build(k)',
  scale: 'scale a part with .grow(s), which multiplies the rest scale it was given in build(k)',
  pivot: 'leave the pivot alone: set it in build(k), and .turn() and .grow() use it',
  hide: 'fade a part with .alpha(0..1); .hide() belongs in build(k), and .alpha() is what shows the part again',
};
// What to use in build(k) in place of a call that poses one frame (see Part.posed).
const FRAME_ONLY = {
  offset: 'To place the part use .at(x, y, z) or .move(dx, dy, dz).',
  turn: 'To give the part a rest rotation use .rot(rx, ry, rz).',
  grow: 'To give the part a rest scale use .scale(s).',
  alpha: 'To start a part invisible use .hide(), and show it from update(f) with .alpha(a).',
  draw: 'A part is fully drawn at rest; for a drawn entrance use .intro(\'trace\').',
};

export class Part {
  constructor(fig, geo = null, opts = {}) {
    if (fig.phase && fig.phase !== 'build') throw new Error(`rasm: a part cannot be made inside ${fig.phase === 'update' ? 'update(f)' : `an event handler (${fig.phase})`}: it runs again and again, and every call would add another part. Make every part once, in build(k); to have one appear later, .hide() it there and show it in update(f) with .alpha(a).`);
    this.fig = fig;
    this.id = null;
    this.kind = geo ? (opts.stroke ? 'stroke' : 'solid') : 'group';
    this.parent = null;
    this.children = [];
    this.pos = [0, 0, 0]; this.rotation = [0, 0, 0]; this.scl = [1, 1, 1]; this.piv = [0, 0, 0];
    this.stood = false;            // true once on() or sit() has stood the part somewhere in the world (see add())
    this.heroId = null; this.accented = false;
    this.heroOwn = false;          // hero() was called on this very part (it is in fig.heroes)
    this.heroCarried = false;      // the hero id and the accent come from a hero group this part is in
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

  // Every number of these calls is checked. A value that was written but is undefined (a misspelt property, as in
  // .at(0, 0, body.height)) is refused: taking it for 0 would put the part somewhere else without a word.

  /** Rest position of the part's origin, in its parent's space. Solids stand on their origin. */
  at(...xyz) { this.made('at'); this.pos = numbers(xyz, '.at()', ['x', 'y', 'z'], [0, 0, 0]); this.stood = false; return this.sync(); }
  /** Shift the rest position from where it is. */
  move(...d) { this.made('move'); const [dx, dy, dz] = numbers(d, '.move()', ['dx', 'dy', 'dz'], [0, 0, 0]); this.pos = [this.pos[0] + dx, this.pos[1] + dy, this.pos[2] + dz]; return this.sync(); }
  /**
   * Rest rotation in degrees, around the pivot. With more than one angle the order matters, and it is fixed: the
   * part is turned about z first, then about y, then about x, each about the parent's axes (see references/api.md).
   */
  rot(...r) { this.made('rot'); this.rotation = numbers(r, '.rot()', ['rx', 'ry', 'rz'], [0, 0, 0]); return this.sync(); }
  /** Rest scale, around the pivot: scale(s), or scale(sx, sy, sz). A negative number mirrors; 0 is refused. */
  scale(...sc) {
    this.made('scale');
    const [sx] = numbers(sc.slice(0, 1), '.scale()', ['s'], [1]);
    const scl = numbers(sc, '.scale()', ['sx', 'sy', 'sz'], [sx, sx, sx]);
    if (scl.includes(0)) throw new Error(`rasm: .scale() cannot be 0 (got ${scl.join(', ')}): a part scaled to nothing has no place to stand and nothing to draw. To make a part invisible use .hide() in build(k), or .alpha(0) in update(f).`);
    this.scl = scl; return this.sync();
  }
  /** The point (in the part's own space) that rotation and scale happen around. Default: the origin. */
  pivot(...xyz) { this.made('pivot'); this.piv = numbers(xyz, '.pivot()', ['x', 'y', 'z'], [0, 0, 0]); return this.sync(); }

  /** Lift or lower the part so its lowest point rests at world height z. */
  sit(...height) {
    this.made('sit');
    const [z] = numbers(height, '.sit()', ['z'], [0]);
    const b = this.bounds();
    this.stood = true;
    return this.shiftWorld(0, 0, z - b.min[2]);
  }

  /**
   * Stand this part on top of `other`: its lowest point on the top of `other`'s box, centred on it, then shifted by
   * (dx, dy). `other` is measured by its own shape, not by what it carries: a second knob on a lid lands on the lid,
   * not at the height of the first, and a child can be stood on the parent it already belongs to. A group has no
   * shape of its own, so it is measured by everything in it (except this part).
   * The top of the box is the highest point of `other`: exact on a flat top, too high off the middle of a dome.
   */
  on(other, ...shift) {
    this.made('on');
    if (!(other instanceof Part)) throw new Error(`rasm: .on() needs the part to stand on, as in knob.on(lid), got ${say(other)}.`);
    const [dx, dy] = numbers(shift, '.on()', ['dx', 'dy'], [0, 0]);
    if (other === this) throw new Error(`rasm: .on() cannot stand ${this.label()} on itself. Pass the part it should stand on.`);
    if (this.holds(other)) throw new Error(`rasm: .on() cannot stand ${this.label()} on ${other.label()}, which is inside it: a parent carries its children along, so it can never come to rest on one. Stand the child on the parent instead: child.on(parent).`);
    const o = other.bounds({ without: this, own: other.kind !== 'group' });
    const me = this.bounds();
    this.stood = true;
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
    this.made('name');
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]*$/i.test(id)) throw new Error(`rasm: a part name must start with a letter and then use only letters, digits and dashes (for example "lid" or "key-2"), got ${say(id)}.`);
    if (this.fig.named.has(id) && this.fig.named.get(id) !== this) throw new Error(`rasm: two parts are both named "${id}". Names must be unique.`);
    if (this.id) this.fig.named.delete(this.id);
    this.id = id; this.fig.named.set(id, this);
    return this;
  }

  /**
   * Make this the hero: it takes the accent look and answers hover and click. Parts sharing a hero id act as one.
   * On a group, every part in the group becomes the hero, whether it was added before or after this call.
   * The pointer hits faces, so the hero itself must be a solid that has them: a stroke or a ghost is refused. Lines
   * and glass become part of a hero by being in a hero group together with a solid.
   * @param {string} [id] defaults to the part's name
   */
  hero(id) {
    this.made('hero');
    const hid = id || this.id;
    if (!hid) throw new Error('rasm: hero() needs an id, or name the part first: .name("lid").hero().');
    if (this.kind === 'stroke') throw new Error(`rasm: ${this.label()} is a stroke (lines only), so it cannot be the hero: the pointer hits faces, and a stroke has none. Make it a solid (k.face(shape) is a flat one, with the same outline), or put it in a group with a solid and call .hero() on the group.`);
    if (this.kind === 'solid' && this.fillMode === 'none') throw new Error(`rasm: ${this.label()} has no faces (ghost() or fillWith('none')), so it cannot be the hero: the pointer hits faces. Keep its faces, or put it in a group with a solid and call .hero() on the group.`);
    this.heroId = hid; this.accented = true; this.heroOwn = true; this.heroCarried = false;
    if (!this.fig.heroes.has(hid)) this.fig.heroes.set(hid, []);
    if (!this.fig.heroes.get(hid).includes(this)) this.fig.heroes.get(hid).push(this);
    if (this.kind === 'group') for (const c of this.children) c.carryHero(hid);
    return this;
  }

  /** Take the hero id and the accent look of the hero group this part is in (or give them back: id null). */
  carryHero(id) {
    if (this.heroOwn) return;                        // a hero of its own, with everything in it, stays what it is
    if (!id && !this.heroCarried) return;
    this.heroId = id; this.heroCarried = !!id;
    if (!this.accentOff) this.accented = !!id;
    for (const c of this.children) c.carryHero(id);
  }

  /** Give the part the accent look without making it interactive (a cursor block, a status light). */
  accent(on = true) { this.made('accent'); this.accented = !!on; this.accentOff = !on; return this; }

  /**
   * What the faces are painted with: 'auto' (the style decides), 'plate', 'none' (see-through, hides nothing),
   * 'ink' (solid dark), 'accent', or a '#rrggbb' colour.
   */
  fillWith(mode) { this.made('fillWith'); if (mode === 'none') this.noFaces('fillWith(\'none\')'); this.fillMode = mode; if (mode === 'none') this.occlude = false; return this; }
  /** Lines only: no faces, so the part hides nothing behind it. */
  ghost() { this.made('ghost'); this.noFaces('ghost()'); this.fillMode = 'none'; this.occlude = false; return this; }
  /** A hero keeps its faces: they are what the pointer hits. */
  noFaces(call) {
    if (this.heroOwn && this.kind === 'solid') throw new Error(`rasm: ${this.label()} is the hero, so ${call} is refused: it would take away the faces, and the pointer hits faces. Keep its faces, or make a group of this part and a solid and call .hero() on the group.`);
  }
  /** Force every line of the part to one tone: contour, crease, detail, guide, accent or ink. */
  tone(name) {
    this.made('tone');
    if (!TONES.includes(name)) throw new Error(`rasm: there is no tone "${name}". Tones: ${TONES.join(', ')}.`);
    this.toneForce = name; return this;
  }
  /** Dashed lines: dash and gap lengths in CSS px. dash(0) makes them solid again. */
  dash(d = 6, gap = d * 0.8) { this.made('dash'); this.dashes = d > 0 ? [d, gap] : null; return this; }
  /** Line width multiplier for this part. */
  weight(s) { this.made('weight'); this.widthScale = s; return this; }
  /**
   * Wall print or hatching, for styles that have one. false switches it off for this part.
   * bits: { band: [z0, z1], cell, density, cells, edge, type: 'bits' | 'digits' | 'cells' | 'dots' }.
   * sketch: { spacing, angle, width, jitter }. See references/styles.md.
   */
  pattern(opt) { this.made('pattern'); this.patternOpt = opt; return this; }
  /** How this part enters: { type, delay, dur, from: [x, y, z], dist }. type 'none' shows it from the first frame. */
  intro(opt) {
    this.made('intro');
    if (typeof opt !== 'string' && (!opt || typeof opt !== 'object' || Array.isArray(opt))) throw new Error(`rasm: .intro() takes a type such as 'pop', or settings { type, delay, dur, from, dist }, got ${JSON.stringify(opt)}.`);
    this.introOpt = { ...(this.introOpt || {}), ...(typeof opt === 'string' ? { type: opt } : opt) };
    return this;
  }
  /**
   * Not there at rest: the part (with its children) is invisible, hides nothing and cannot be hit, until update()
   * calls .alpha(a) on it. In a frame where update() does not call alpha() on it, it stays hidden.
   */
  hide(h = true) { this.made('hide'); this.hidden = !!h; return this; }
  /** Lines fade out with distance from the part's origin (used by floor grids). */
  fade(radius) { this.made('fade'); this.fadeRadius = radius; return this; }

  // ------------------------------------------------------------ tree

  /**
   * Make parts children of this one: they move, turn and fade with it.
   * A child's coordinates are in its parent's space, so what a child was given with .at() is read from the parent's
   * origin (that is how a group is built in its own coordinates). A child that was stood somewhere with .on() or
   * .sit() is a different matter: it has a place in the world, and it keeps it. So both orders work:
   *   knob.on(lid); lid.add(knob);      and      lid.add(knob); knob.on(lid);
   */
  add(...kids) {
    this.made('add');
    for (const k of kids.flat()) {
      if (!(k instanceof Part)) throw new Error(`rasm: add() takes parts, got ${say(k)}.`);
      if (k === this || k.holds(this)) throw new Error(`rasm: add() cannot put ${k.label()} inside ${k === this ? 'itself' : `${this.label()}, which is one of its own children`}.`);
      if (k.parent === this) continue;
      const place = k.stood ? k.worldMatrix() : null;
      if (k.parent) { k.parent.children.splice(k.parent.children.indexOf(k), 1); k.node.removeFromParent(); }
      k.parent = this; this.children.push(k); this.body.add(k.node);
      if (place) k.setWorldMatrix(place);
      // a part that joins a hero group becomes the hero with it; one that leaves gives the look back
      k.carryHero(this.heroCarried || (this.heroOwn && this.kind === 'group') ? this.heroId : null);
    }
    return this;
  }

  /** Is `other` this part's child, grandchild ...? */
  holds(other) {
    for (let p = other.parent; p; p = p.parent) if (p === this) return true;
    return false;
  }

  /** How the part is named in a message. */
  label() { return this.id ? `"${this.id}"` : this.kind === 'group' ? 'a group' : 'a part'; }

  /** Where the part's own space sits in the world, at the rest pose. */
  worldMatrix() {
    this.fig.root.node.updateWorldMatrix(true, true);
    return this.body.matrixWorld.clone();
  }

  /**
   * Give the part the rest position, rotation and scale (in its parent's space) that put its own space at `world`.
   * Used when a part that stands somewhere gets a new parent: it must not move.
   */
  setWorldMatrix(world) {
    this.fig.root.node.updateWorldMatrix(true, true);
    const m = new Matrix4().copy(this.node.parent.matrixWorld).invert().multiply(world).elements;
    const col = [[m[0], m[1], m[2]], [m[4], m[5], m[6]], [m[8], m[9], m[10]]];
    const len = col.map((c) => Math.hypot(c[0], c[1], c[2]));
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const skew = Math.max(Math.abs(dot(col[0], col[1])) / (len[0] * len[1]), Math.abs(dot(col[1], col[2])) / (len[1] * len[2]), Math.abs(dot(col[0], col[2])) / (len[0] * len[2]));
    if (!(Math.min(...len) > 0) || !(skew < 1e-6)) throw new Error(`rasm: add() cannot keep ${this.label()} where it stands inside ${this.parent.label()}: that parent is stretched unevenly (scale(sx, sy, sz)) and the part is turned against its axes, so staying put would skew it. Add the part before you scale the parent, or place it with .at() in the parent's own space.`);
    // a mirror (one negative scale) stays on the axis that already had it, otherwise on x
    const det = dot(col[0], [col[1][1] * col[2][2] - col[1][2] * col[2][1], col[1][2] * col[2][0] - col[1][0] * col[2][2], col[1][0] * col[2][1] - col[1][1] * col[2][0]]);
    const sign = this.scl.map((v) => (v < 0 ? -1 : 1));
    if (sign[0] * sign[1] * sign[2] * det < 0) sign[0] = -sign[0];
    const scl = len.map((l, i) => l * sign[i]);
    const r = col.map((c, i) => c.map((v) => v / scl[i]));             // the rotation: r[column][row]
    // the same angles three.js would give for order XYZ
    const deg = MathUtils.radToDeg;
    const ry = Math.asin(Math.max(-1, Math.min(1, r[2][0])));
    const rot = Math.abs(r[2][0]) < 0.9999999 ? [deg(Math.atan2(-r[2][1], r[2][2])), deg(ry), deg(Math.atan2(-r[1][0], r[0][0]))] : [deg(Math.atan2(r[1][2], r[1][1])), deg(ry), 0];
    const near = (v, was) => (Math.abs(v - was) < 1e-9 ? was : v);     // no rounding dust on a part that was not turned
    this.rotation = rot.map((v, i) => near(v, this.rotation[i]));
    this.scl = scl.map((v, i) => near(v, this.scl[i]));
    const p = this.piv;
    this.pos = [0, 1, 2].map((i) => m[12 + i] - p[i] + col[0][i] * p[0] + col[1][i] * p[1] + col[2][i] * p[2]);
    return this.sync();
  }

  /**
   * A copy with the same shape and look (not the children). It starts where the original is, in the same parent, and
   * is free to move from there. A copy of a hero is a hero too, with the same id: the copies act as one hero.
   */
  clone() {
    this.made('clone');
    const p = new Part(this.fig, null);
    if (this.parent && this.parent !== this.fig.root) this.parent.add(p);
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
    p.pos = [...this.pos]; p.rotation = [...this.rotation]; p.scl = [...this.scl]; p.piv = [...this.piv]; p.stood = this.stood;
    p.fillMode = this.fillMode; p.toneForce = this.toneForce; p.dashes = this.dashes; p.widthScale = this.widthScale;
    p.patternOpt = this.patternOpt; p.occlude = this.occlude; p.accented = this.accented; p.accentOff = this.accentOff; p.fadeRadius = this.fadeRadius;
    p.introOpt = this.introOpt ? { ...this.introOpt } : null; p.hidden = this.hidden;
    // the copy of a hero joins its family (a copy that sits in the same hero group already carries the id)
    if (this.heroId && !p.heroCarried && p.fill && p.fillMode !== 'none') p.hero(this.heroId);
    return p.sync();
  }

  // ------------------------------------------------------------ frame-time (use inside update)

  resetFrame() { this._d = { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1, alpha: 1, draw: 1, fill: 1, shown: false }; }
  /** Move by (dx, dy, dz) for this frame. */
  offset(...v) { this.posed('offset'); const d = this._d, [dx, dy, dz] = this.fnums(v, 'offset', [0, 0, 0]); d.x += dx; d.y += dy; d.z += dz; return this; }
  /** Rotate by degrees for this frame, around the pivot. The angles add to the rest rotation, so they follow its order (see rot). */
  turn(...v) { this.posed('turn'); const d = this._d, [rx, ry, rz] = this.fnums(v, 'turn', [0, 0, 0]); d.rx += rx; d.ry += ry; d.rz += rz; return this; }
  /** Scale for this frame, around the pivot: grow(s), or grow(sx, sy, sz). */
  grow(...v) { this.posed('grow'); const d = this._d, [s1] = this.fnums(v.slice(0, 1), 'grow', [1]), [sx, sy, sz] = this.fnums(v, 'grow', [s1, s1, s1]); d.sx *= sx; d.sy *= sy; d.sz *= sz; return this; }
  /**
   * Opacity 0..1 for this frame: lines fade, faces go towards the plate colour. 0 removes the part, so it hides nothing.
   * This is also what shows a part that was hidden with .hide() in build.
   */
  alpha(a) { this.posed('alpha'); this._d.alpha *= Math.min(1, Math.max(0, this.fnum(a, 'alpha'))); this._d.shown = true; return this; }
  /** Draw-on progress 0..1 for this frame: strokes draw along their length, solids wipe across. */
  draw(p) { this.posed('draw'); this._d.draw *= Math.min(1, Math.max(0, this.fnum(p, 'draw'))); return this; }
  /** A number for a frame-time call, or an error that names the call and the part: NaN here would silently blank the part. */
  fnum(v, call) {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`rasm: ${call}() on ${this.id ? `part "${this.id}"` : 'a part'} was given ${say(v)}; it needs finite numbers. ${v === undefined ? numberHint(v).trim() : 'Check the values in update(f): an unknown state reads 0, a division by 0 gives Infinity or NaN.'}`);
    return v;
  }
  /** The numbers of a frame-time call: the ones that were written, checked, then the defaults. */
  fnums(given, call, defaults) {
    if (given.length > defaults.length) throw new Error(`rasm: ${call}() on ${this.id ? `part "${this.id}"` : 'a part'} takes at most ${defaults.length} numbers, got ${given.length}.`);
    return defaults.map((d, i) => (i < given.length ? this.fnum(given[i], call) : d));
  }

  // ------------------------------------------------------------ internals

  /**
   * Guard of every build-time call. The figure says which of the author's functions is running (fig.phase: 'build',
   * 'update' or the name of an event handler). A build-time call inside update() or a handler would change the rest
   * pose or the look for good: the frame would no longer be a function of the clock, and the camera, which is
   * fitted to the rest pose, would jump at the next resize.
   */
  made(call) {
    const phase = this.fig.phase;
    if (!phase || phase === 'build') return;
    const how = BUILD_ONLY[call];
    const where = phase === 'update' ? 'update(f)' : `an event handler (${phase})`;
    throw new Error(`rasm: .${call}() cannot be used inside ${where}: it changes ${how ? 'the rest pose' : 'the figure'} for good, and every frame must start from the same rest pose. `
      + (phase === 'update' ? (how ? `In update(f), ${how}.` : 'The parts, their look and the tree are made once, in build(k). In update(f) a part only takes .offset(), .turn(), .grow(), .alpha() and .draw().')
        : 'A handler only changes states (s.set, s.toggle, s.add ...); update(f) reads them and poses the parts with .offset(), .turn(), .grow(), .alpha() and .draw().'));
  }

  /** Guard of every frame-time call: outside update() it would be forgotten at the next frame, without a word. */
  posed(call) {
    const phase = this.fig.phase;
    if (!phase || phase === 'update') return;
    throw new Error(phase === 'build'
      ? `rasm: .${call}() has no lasting effect in build(k): every frame starts again from the rest pose. ${FRAME_ONLY[call]} Call .${call}() in update(f), where it applies to one frame.`
      : `rasm: .${call}() cannot be used inside an event handler (${phase}): it would be forgotten at the next frame. A handler only changes states (s.set, s.toggle, s.add ...); read the state in update(f) and call .${call}() there.`);
  }

  sync() {
    this.node.position.set(this.pos[0] + this._d.x, this.pos[1] + this._d.y, this.pos[2] + this._d.z);
    this.turnNode.position.set(this.piv[0], this.piv[1], this.piv[2]);
    this.turnNode.rotation.set(MathUtils.degToRad(this.rotation[0] + this._d.rx), MathUtils.degToRad(this.rotation[1] + this._d.ry), MathUtils.degToRad(this.rotation[2] + this._d.rz));
    this.turnNode.scale.set(this.scl[0] * this._d.sx, this.scl[1] * this._d.sy, this.scl[2] * this._d.sz);
    this.body.position.set(-this.piv[0], -this.piv[1], -this.piv[2]);
    return this;
  }

  /**
   * World-space bounding box of this part and its children at the current pose.
   * `without`: a part (with its children) to leave out. `own`: this part's own shape only, without its children.
   * An empty group answers with the place of its origin.
   */
  bounds({ without = null, own = false } = {}) {
    this.fig.root.node.updateWorldMatrix(true, true);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    this.eachPoint((x, y, z) => {
      if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x;
      if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y;
      if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z;
    }, { without, own });
    if (min[0] === Infinity) { v3.set(0, 0, 0).applyMatrix4(this.body.matrixWorld); return { min: [v3.x, v3.y, v3.z], max: [v3.x, v3.y, v3.z], empty: true }; }
    return { min, max };
  }

  /** Call fn(x, y, z) with every vertex of this part and its children, in world space. */
  eachPoint(fn, { skipGuides = false, without = null, own = false } = {}) {
    if ((skipGuides && this.isGuide) || this === without) return;
    if (this.localPoints) {
      const m = this.body.matrixWorld;
      const P = this.localPoints;
      for (let i = 0; i < P.length; i += 3) { v3.set(P[i], P[i + 1], P[i + 2]).applyMatrix4(m); fn(v3.x, v3.y, v3.z); }
    }
    if (!own) for (const c of this.children) c.eachPoint(fn, { skipGuides, without });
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

/** A value as an author should read it in an error message: its kind first, so the string "90" cannot pass for 90. */
function say(v) {
  const short = (o) => { let s; try { s = JSON.stringify(o); } catch { s = String(o); } return s && s.length > 60 ? s.slice(0, 57) + '...' : s; };
  if (typeof v === 'string') return `the string ${JSON.stringify(v)}`;
  if (Array.isArray(v)) return `the list ${short(v)}`;
  if (v instanceof Part) return v.id ? `the part "${v.id}"` : 'a part';
  if (typeof v === 'function') return 'a function';
  if (v && typeof v === 'object') return `the object ${short(v)}`;
  return String(v);
}

/** What usually went wrong when a number was expected and `v` arrived instead. */
function numberHint(v) {
  if (v === undefined) return ' A property that does not exist reads undefined: a part has .top, .center and .size (lists [x, y, z], so the x of the centre is part.center[0]) and .bounds(); it has no .height, .width or .center.x.';
  if (typeof v === 'string') return ' Write the number without quotes.';
  if (Array.isArray(v)) return ' Pass the numbers one by one; a list can be spread: .at(...body.center).';
  if (typeof v === 'number') return ' NaN and Infinity come from arithmetic on undefined or a division by 0.';
  return '';
}

function num(v, what) {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`rasm: ${what} must be a finite number, got ${say(v)}.${numberHint(v)}`);
  return v;
}

/**
 * The numbers of a build-time call: the ones that were written, checked, then the defaults for the rest.
 * `call` is how the call reads ('.at()'), `names` what each number is.
 */
function numbers(given, call, names, defaults) {
  if (given.length > names.length) throw new Error(`rasm: ${call} takes ${names.length === 1 ? 'one number' : `at most ${names.length} numbers`} (${names.join(', ')}), got ${given.length}.${Array.isArray(given[0]) ? ' A list can be spread: ' + call.replace('()', '(...list)') + '.' : ''}`);
  return names.map((name, i) => (i < given.length ? num(given[i], `${call} ${name}`) : defaults[i]));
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
    prism(shape, height, opts = {}) { return solid(lay(S3.extrude(shape, height, opts), opts.axis), opts); },
    /** Box w (x) by d (y) by h (z). opts: { r: corner radius in plan, round: top edge fillet, roundBottom }. */
    box(w, d, h, opts = {}) { return solid(S3.extrude(opts.r ? S2.rrect(w, d, opts.r) : S2.rect(w, d), h, opts), opts); },
    /** Box with every edge and corner rounded with radius r. opts: { seg, rims: 'all' | 'top' | false }. */
    rbox(w, d, h, r, opts = {}) { return solid(S3.rbox(w, d, h, r, opts), opts); },
    // The round solids take axis: 'x' or 'y' to lie on their side, centred on their origin (like prism).
    cylinder(r, h, opts = {}) { return solid(lay(S3.extrude(S2.circle(r, opts.seg ?? 48), h, { ...opts, seg: opts.roundSeg }), opts.axis), opts); },
    cone(r, h, opts = {}) { return solid(lay(S3.cone(r, h, opts), opts.axis), opts); },
    pyramid(sides, r, h, opts = {}) { return solid(lay(S3.cone(r, h, { ...opts, sides }), opts.axis), opts); },
    sphere(r, opts = {}) { return solid(S3.sphere(r, opts.seg ?? 48), opts); },
    dome(r, opts = {}) { return solid(lay(S3.dome(r, opts.seg ?? 48), opts.axis), opts); },
    capsule(r, h, opts = {}) { return solid(lay(S3.capsule(r, h, opts.seg ?? 40), opts.axis), opts); },
    torus(R, r, opts = {}) { return solid(lay(S3.torus(R, r, opts), opts.axis), opts); },
    wedge(w, d, h, opts = {}) { return solid(S3.wedge(w, d, h), opts); },
    /** Revolve [[radius, z], ...] around the vertical axis. opts: { seg, cap, closed, angle, axis }. */
    lathe(profile, opts = {}) { return solid(lay(S3.lathe(profile, opts), opts.axis), opts); },
    /** Blend through cross-sections [{ shape, z, scale, rotate, at }, ...]. opts: { smooth, steps, cap, axis }. */
    loft(sections, opts = {}) { return solid(lay(S3.loft(sections, opts), opts.axis), opts); },
    /** Round tube through 3D points (absolute coordinates). opts: { seg, closed, smooth, steps, scale, twist }. */
    tube(points, r, opts = {}) { return solid(S3.tube(points, r, opts), opts); },
    /** Sweep any 2D shape along 3D points; the shape's y axis points up. opts as tube, plus up. */
    sweep(shape, points, opts = {}) { return solid(S3.sweep(shape, points, opts), opts); },
    /** A surface from fn(u, v) => [x, y, z], u and v from 0 to 1. opts: { closedU, closedV, thickness, base, flip }. */
    surface(fn, nu, nv, opts) { const o = [nu, nv, opts].find((v) => v && typeof v === 'object') || {}; return solid(S3.surface(fn, nu, nv, opts), o); },
    // Faceted solids draw every edge between two faces that meet at more than 8 degrees (crease: 8), not 32.
    /** Any polyhedron: corner points and faces as lists of corner numbers (any number of corners per face). */
    polyhedron(vertices, faces, opts = {}) { return solid(S3.polyhedron(vertices, faces), { crease: 8, ...opts }); },
    /** The convex solid round a set of points [[x, y, z], ...]: gems, rocks, dice. The faces are worked out for you. */
    hull(points, opts = {}) { return solid(S3.hull(points), { crease: 8, ...opts }); },
    /** Any triangle mesh: a THREE.BufferGeometry, or { positions, indices }. opts: { crease } in degrees. */
    mesh(geometry, opts = {}) { return solid(S3.fromGeometry(geometry), opts); },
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
