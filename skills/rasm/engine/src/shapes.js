// 2D outlines ("footprints" and "profiles"). A Shape2 is one outer loop plus holes, as plain [x, y] points.
// Everything here is pure maths with no three.js, so Node can test it.
//
// Conventions: the outer loop runs counter-clockwise, holes clockwise. Shapes are centred on the origin unless
// the maker says otherwise. Shape2 is immutable: every method returns a new shape.

import { combine, insideLoop, MESH_WELD } from './boolean2d.js';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

// ---------------------------------------------------------------- argument checks (every message says what to pass)

const show = (v) => {
  if (typeof v === 'string') return JSON.stringify(v.length > 40 ? `${v.slice(0, 40)}...` : v);
  if (Array.isArray(v)) return `[${v.length > 6 ? `${v.slice(0, 6).join(', ')}, ...` : v.join(', ')}]`;
  if (v && typeof v === 'object') return 'an object';
  return String(v);
};
export const finite = (v, what) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`rasm: ${what} must be a finite number, got ${show(v)}.`);
  return v;
};
export const positive = (v, what) => {
  if (!(finite(v, what) > 0)) throw new Error(`rasm: ${what} must be greater than 0, got ${v}.`);
  return v;
};
export const notNegative = (v, what) => {
  if (finite(v, what) < 0) throw new Error(`rasm: ${what} must not be negative, got ${v}.`);
  return v;
};
/** A whole number of at least `min` (used for segment counts). */
export const whole = (v, what, min) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.round(v) < min) throw new Error(`rasm: ${what} must be a whole number of at least ${min}, got ${show(v)}.`);
  return Math.round(v);
};

/**
 * Check an options argument: missing is {}, anything else must be a plain object whose keys are all in `allowed`.
 * A number or a string where the options go (a slip such as sphere(1, 8)) and a misspelt name both throw, naming
 * what is accepted. `who` is how the maker is called in the message ("k.box", "sphere").
 */
export function options(o, who, allowed) {
  if (o === undefined || o === null) return {};
  const list = allowed.length ? ` Options: ${allowed.join(', ')}.` : ' It takes no options.';
  if (typeof o !== 'object' || Array.isArray(o) || Object.getPrototypeOf(o) !== Object.prototype && Object.getPrototypeOf(o) !== null) {
    const eg = allowed.length ? ` such as { ${allowed[0]}: ${typeof o === 'number' ? o : '...'} }` : '';
    throw new Error(`rasm: ${who} takes its options as an object${eg}, got ${show(o)}.${list}`);
  }
  for (const key of Object.keys(o)) if (!allowed.includes(key)) throw new Error(`rasm: ${who} has no option \`${key}\`.${list}`);
  return o;
}

export function signedArea(pts) {
  let a = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** Copy a loop, dropping repeated points (including a closing point equal to the first). Checks every point. */
export function cleanLoop(pts, eps = 1e-9) {
  if (!Array.isArray(pts)) throw new Error(`rasm: a shape needs a list of points [[x, y], ...], got ${show(pts)}.`);
  const out = [];
  for (const p of pts) {
    if (!Array.isArray(p) || p.length < 2) throw new Error(`rasm: a shape point must be [x, y], got ${show(p)}.`);
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) throw new Error(`rasm: a shape point must be two finite numbers [x, y], got [${p.slice(0, 2).map((v) => (typeof v === 'string' ? JSON.stringify(v) : String(v))).join(', ')}].`);
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > eps) out.push([p[0], p[1]]);
  }
  while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= eps) out.pop();
  return out;
}

const ccw = (pts) => (signedArea(pts) < 0 ? pts.slice().reverse() : pts);
const cw = (pts) => (signedArea(pts) > 0 ? pts.slice().reverse() : pts);

export class Shape2 {
  /** @param {number[][]} outer  @param {number[][][]} holes */
  constructor(outer, holes = []) {
    const o = cleanLoop(outer);
    if (o.length < 3) throw new Error(`rasm: a shape needs at least 3 distinct points, got ${o.length}.`);
    if (Math.abs(signedArea(o)) < 1e-12) throw new Error('rasm: a shape has zero area: all its points are on one line, or its outline crosses itself like a figure 8.');
    if (!Array.isArray(holes)) throw new Error(`rasm: the holes of a shape must be a list of point lists, got ${show(holes)}.`);
    this.outer = ccw(o);
    this.holes = holes.map((h) => cw(cleanLoop(h))).filter((h) => h.length >= 3 && Math.abs(signedArea(h)) >= 1e-12);
    Object.freeze(this);
  }

  /** Cut `shape` out of this one, with its origin moved to (x, y). */
  hole(shape, x = 0, y = 0) {
    if (!(shape instanceof Shape2)) throw new Error('rasm: hole() needs a shape to cut out, for example plate.hole(k.circle(0.5), 1, 0).');
    finite(x, 'hole x'); finite(y, 'hole y');
    const h = shape.outer.map(([px, py]) => [px + x, py + y]);
    return new Shape2(this.outer, [...this.holes, h]);
  }

  /**
   * Add `shape` to this one, with its origin moved to (x, y): one outline round both. They must overlap or share an
   * edge (a shape is one piece). A circle on a bar is a keyhole; two rectangles are an L.
   */
  join(shape, x = 0, y = 0) { return clean(joinShapes(this, placed(shape, x, y, 'join')), 'join'); }

  /**
   * Cut `shape` out of this one, with its origin moved to (x, y). Inside the outline it becomes a hole; across the
   * edge it becomes a notch; where it meets a hole, the hole grows. The cutter is a shape without holes.
   */
  cut(shape, x = 0, y = 0) {
    const b = placed(shape, x, y, 'cut');
    if (b.holes.length) throw new Error('rasm: cut() needs a cutter without holes of its own. Cut with a plain outline (k.circle, k.rect, k.poly ...), more than once if need be.');
    return clean(cutLoop(this, b.outer, 'cut'), 'cut');
  }

  /** Keep only the part of this shape that lies inside `shape` (moved to x, y): a circle clipped by a rectangle is a D. */
  clip(shape, x = 0, y = 0) {
    const b = placed(shape, x, y, 'clip');
    if (b.holes.length) throw new Error('rasm: clip() needs a plain outline to clip with (k.circle, k.rect, k.poly ...), not a shape with holes.');
    return clean(clipShape(this, b.outer), 'clip');
  }

  map(fn) { return new Shape2(this.outer.map(fn), this.holes.map((h) => h.map(fn))); }
  translate(x = 0, y = 0) { finite(x, 'translate x'); finite(y, 'translate y'); return this.map(([px, py]) => [px + x, py + y]); }
  /** Turn counter-clockwise by `deg` degrees about the origin. */
  rotate(deg) { finite(deg, 'rotate angle'); const c = Math.cos(deg * DEG), s = Math.sin(deg * DEG); return this.map(([x, y]) => [x * c - y * s, x * s + y * c]); }
  scale(sx, sy = sx) {
    if (!(finite(sx, 'scale x') !== 0) || !(finite(sy, 'scale y') !== 0)) throw new Error('rasm: a shape cannot be scaled by 0 (it would have no area).');
    return this.map(([x, y]) => [x * sx, y * sy]);
  }
  /** Flip left to right. */
  mirror() { return this.map(([x, y]) => [-x, y]); }

  /** Grow (d > 0) or shrink (d < 0) the outline. Holes move the opposite way. Meant for small d on tidy shapes. */
  offset(d) {
    finite(d, 'offset distance');
    const loops = this.loops;
    const move = (loop, li) => {
      const what = li === 0 ? 'the outline' : 'a hole';
      const { points, limit } = insetLoopMerging(loop, -d);
      if (limit !== null) throw new Error(`rasm: offset(${d}) is more than ${what} can take: it closes up at about ${Math.round(Math.abs(limit) * 1000) / 1000}. Use a smaller offset.`);
      // a neck, a wall or a gap narrower than twice the offset folds the new outline over itself
      if (!insetKeepsClear(loops, li, points, -d)) throw new Error(`rasm: offset(${d}) is more than this shape can take: somewhere ${d < 0 ? 'it is' : 'a gap in it is'} narrower than ${Math.round(Math.abs(2 * d) * 1000) / 1000}, so ${what} would fold over itself or run into another edge. Use a smaller offset.`);
      return points;
    };
    const moved = loops.map(move);
    if (findCrossing(moved)) throw new Error(`rasm: offset(${d}) is more than this shape can take: the moved outline and holes would cross. Use a smaller offset.`);
    return new Shape2(moved[0], moved.slice(1));
  }

  /** Fillet every corner of the outline and of the holes with radius r (clamped where an edge is too short). */
  round(r, seg = 6) {
    notNegative(r, 'round radius');
    if (r === 0) return this;
    return new Shape2(roundCorners(this.outer, r, seg), this.holes.map((h) => roundCorners(h, r, seg)));
  }

  bounds() {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of this.outer) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
  }

  /** Move the shape so its bounding box is centred on the origin. */
  center() { const b = this.bounds(); return this.translate(-b.cx, -b.cy); }

  get area() { return signedArea(this.outer) + this.holes.reduce((a, h) => a + signedArea(h), 0); }
  get perimeter() { return loopLength(this.outer); }
  get loops() { return [this.outer, ...this.holes]; }
}

// ---------------------------------------------------------------- join, cut, clip (the outline maths is in boolean2d.js)

const placed = (shape, x, y, who) => {
  if (!(shape instanceof Shape2)) throw new Error(`rasm: ${who}() needs a shape, for example plate.${who}(k.circle(0.5), 1, 0).`);
  finite(x, `${who} x`); finite(y, `${who} y`);
  return x || y ? shape.translate(x, y) : shape;
};
const undecided = (who) => new Error(`rasm: ${who}() cannot tell how the two outlines meet: somewhere they touch without crossing, in a way that stays ambiguous. Move or resize one of them a little so that they clearly overlap (or clearly do not).`);
const both = (a, b, op, who) => { const r = combine(a, b, op); if (!r) throw undecided(who); return r; };

/** The result must be an outline the solids can build. If it is not, the operands met in some way the method could not resolve. */
function clean(shape, who) {
  // "touching" is judged at the distance the mesher welds at: closer than that, two corners would become one
  const b = shape.bounds();
  const hit = findCrossing(shape.loops) || findTouch(shape.loops, Math.max(touchTol(shape.loops), MESH_WELD * Math.hypot(b.w, b.h)));
  if (hit) throw new Error(`rasm: ${who}() did not give a clean outline near [${hit.at.map((v) => Math.round(v * 1000) / 1000).join(', ')}]: the two shapes touch there without really overlapping. Move or resize one of them a little.`);
  return shape;
}

function joinShapes(A, B) {
  const who = 'join';
  const r = both(A.outer, B.outer, 'union', who);
  let outer, holes = [];
  if (r.none) {
    if (r.bInA) outer = A.outer; else if (r.aInB) outer = B.outer;
    else throw new Error('rasm: join() needs two shapes that overlap or share an edge. These are apart, and a shape is one piece: move one onto the other, or keep them as two parts.');
  } else {
    if (r.outer.length !== 1) throw undecided(who);
    outer = r.outer[0]; holes = r.holes;                    // gaps closed in between the two outlines
  }
  // a hole of one shape stays a hole where the other shape has no material: outside its outline, or inside one of its holes
  const left = (own, other) => {
    for (const h of own) {
      const q = both(h, other.outer, 'diff', who);
      if (q.none) {
        if (q.bInA) throw new Error('rasm: join(): one shape lies inside a hole of the other, so they do not touch. A shape is one piece: keep them as two parts.');
        if (!q.aInB) holes.push(h);                         // apart from the other outline: untouched
      } else holes.push(...q.outer);
    }
  };
  left(A.holes, B); left(B.holes, A);
  for (const ha of A.holes) for (const hb of B.holes) {
    const q = both(ha, hb, 'inter', who);
    if (q.none) { if (q.aInB) holes.push(ha); else if (q.bInA) holes.push(hb); } else holes.push(...q.outer);
  }
  return new Shape2(outer, holes);
}

/** `shape` minus the area inside the plain outline `cutter`. `soft`: a cutter that does not reach the shape changes nothing instead of being an error. */
function cutLoop(shape, cutter, who, soft = false) {
  // the cutter swallows every hole it reaches: together they are one opening
  const holes = shape.holes.slice();
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < holes.length; i++) {
      const r = both(cutter, holes[i], 'union', who);
      if (r.none) {
        if (r.aInB) { if (soft) return shape; throw new Error(`rasm: ${who}(): the cutter lies inside a hole of the shape, where there is nothing to cut.`); }
        if (!r.bInA) continue;                              // apart: this hole stays as it is
      } else {
        if (r.outer.length !== 1) throw undecided(who);
        if (r.holes.length) throw new Error(`rasm: ${who}() would leave a loose piece of the shape between the cutter and one of its holes. Make the cutter larger, or cut the piece away with a second cut.`);
        cutter = r.outer[0];
      }
      holes.splice(i, 1); i--; again = true;                // inside the cutter, or merged into it
    }
  }
  const r = both(shape.outer, cutter, 'diff', who);
  if (r.none) {
    if (r.bInA) return new Shape2(shape.outer, [...holes, cutter]);
    if (r.aInB) throw new Error(`rasm: ${who}() would remove the whole shape: the cutter covers it.`);
    if (soft) return shape;
    throw new Error(`rasm: ${who}(): the cutter does not reach the shape, so nothing would change. Check the x and y passed to ${who}().`);
  }
  if (!r.outer.length) throw new Error(`rasm: ${who}() would remove the whole shape: the cutter covers it.`);
  if (r.outer.length > 1) throw new Error(`rasm: ${who}() would split the shape into ${r.outer.length} pieces, and a shape is one piece. Make the pieces separate shapes, or make the cut shorter.`);
  return new Shape2(r.outer[0], holes.filter((h) => insideLoop(h[0], r.outer[0])));
}

function clipShape(A, loop) {
  const who = 'clip';
  const r = both(A.outer, loop, 'inter', who);
  let outer;
  if (r.none) {
    if (r.aInB) return A;                                   // wholly inside the clip: nothing to remove
    if (!r.bInA) throw new Error('rasm: clip(): the two shapes do not overlap, so nothing would be left. Check the x and y passed to clip().');
    outer = loop;
  } else {
    if (!r.outer.length) throw new Error('rasm: clip(): the two shapes do not overlap, so nothing would be left.');
    if (r.outer.length > 1) throw new Error(`rasm: clip() would leave ${r.outer.length} separate pieces, and a shape is one piece. Clip with a smaller outline, or make the pieces separate shapes.`);
    outer = r.outer[0];
  }
  // the holes of the shape, as far as they reach into what is left
  let out = new Shape2(outer);
  for (const h of A.holes) out = cutLoop(out, h.slice().reverse(), who, true);
  return out;
}

export function loopLength(pts) {
  let l = 0;
  for (let i = 0, n = pts.length; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; l += Math.hypot(q[0] - p[0], q[1] - p[1]); }
  return l;
}

/** Centre of area of a closed loop. */
export function loopCentroid(pts) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    const w = p[0] * q[1] - q[0] * p[1];
    a += w; cx += (p[0] + q[0]) * w; cy += (p[1] + q[1]) * w;
  }
  if (Math.abs(a) < 1e-300) return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
  return [cx / (3 * a), cy / (3 * a)];
}

const MITRE_LIMIT = 4;    // how far (in units of d) a mitre may shoot out of a sharp corner before it is blunted
const MITRE_MAX = 64;     // the same for a mitre that moves into the corner, where the true mitre is the right answer

/**
 * Move every vertex of a closed loop into the material by `d` (mitre offset). Works for outer loops (CCW) and
 * holes (CW) alike, because "into the material" is always to the left of the direction of travel.
 * Edges stay parallel to themselves. The one exception: where the offset pushes a corner sharper than about
 * 29 degrees outward (growing a spike, or insetting a slit), the vertex stops MITRE_LIMIT * d along the bisector.
 */
export function insetLoop(pts, d) {
  if (d === 0) return pts.map((p) => [p[0], p[1]]);
  const n = pts.length;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const p = pts[(i + n - 1) % n], c = pts[i], q = pts[(i + 1) % n];
    let ax = c[0] - p[0], ay = c[1] - p[1], bx = q[0] - c[0], by = q[1] - c[1];
    const la = Math.hypot(ax, ay) || 1, lb = Math.hypot(bx, by) || 1;
    ax /= la; ay /= la; bx /= lb; by /= lb;
    // left normals
    const n1x = -ay, n1y = ax, n2x = -by, n2y = bx;
    let mx = n1x + n2x, my = n1y + n2y;
    const denom = 1 + n1x * n2x + n1y * n2y;           // 2 cos^2(turn / 2); the mitre is (n1 + n2) / denom
    const inward = (ax * by - ay * bx) * d > 0;         // the vertex moves into its own corner
    const limit = inward ? MITRE_MAX : MITRE_LIMIT;
    if (denom * limit * limit < 2) {
      const l = Math.hypot(mx, my);
      if (l > 1e-9) { mx *= limit / l; my *= limit / l; }
      else { mx = -ax * limit; my = -ay * limit; }      // the outline doubles back: retreat along it
    } else { mx /= denom; my /= denom; }
    out[i] = [c[0] + mx * d, c[1] + my * d];
  }
  return out;
}

/**
 * Like insetLoop, but an edge that shrinks to nothing lets its two ends merge and travel on together, so the
 * offset can pass the outline's own corner radius (the arc of a rounded corner closes up into a sharp corner).
 * @returns {{ points: number[][], limit: number|null }} the same number of points as the input (merged points
 *   coincide), and the offset at which the whole loop closed up if `d` is too much for it (the points then show
 *   the loop at that moment), otherwise null.
 */
export function insetLoopMerging(pts, d) {
  const n = pts.length;
  if (d === 0 || n < 3) return { points: pts.map((p) => [p[0], p[1]]), limit: null };
  const sgn = d < 0 ? -1 : 1, D = Math.abs(d);
  const ex = new Float64Array(n), ey = new Float64Array(n);        // unit direction of edge k: point k -> point k + 1
  for (let k = 0; k < n; k++) {
    const p = pts[k], q = pts[(k + 1) % n];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    ex[k] = (q[0] - p[0]) / l; ey[k] = (q[1] - p[1]) / l;
  }
  // how a vertex between edges `ein` and `eout` moves per unit of offset (the mitre, with insetLoop's limits)
  const mitre = (ein, eout) => {
    const ax = ex[ein], ay = ey[ein], bx = ex[eout], by = ey[eout];
    let mx = -ay - by, my = ax + bx;
    const denom = 1 + ax * bx + ay * by;
    const limit = (ax * by - ay * bx) * sgn > 0 ? MITRE_MAX : MITRE_LIMIT;
    if (denom * limit * limit < 2) {
      const l = Math.hypot(mx, my);
      if (l > 1e-9) { mx *= limit / l; my *= limit / l; } else { mx = -ax * limit; my = -ay * limit; }
    } else { mx /= denom; my /= denom; }
    return [mx * sgn, my * sgn];
  };
  let act = pts.map((p, i) => ({ x: p[0], y: p[1], ein: (i + n - 1) % n, eout: i, m: mitre((i + n - 1) % n, i), members: [i] }));
  let done = 0, limit = null;
  for (;;) {
    const m = act.length;
    let best = Infinity, at = -1;
    for (let i = 0; i < m; i++) {
      const u = act[i], w = act[(i + 1) % m], e = u.eout;
      const shrink = -((w.m[0] - u.m[0]) * ex[e] + (w.m[1] - u.m[1]) * ey[e]);     // length lost per unit of offset
      if (shrink <= 1e-12) continue;
      const t = Math.max(0, ((w.x - u.x) * ex[e] + (w.y - u.y) * ey[e]) / shrink);
      if (t < best) { best = t; at = i; }
    }
    if (at < 0 || done + best >= D) break;
    for (const v of act) { v.x += v.m[0] * best; v.y += v.m[1] * best; }
    done += best;
    const u = act[at], w = act[(at + 1) % m];
    // three points left, or the neighbours of the vanished edge now face each other: the loop has closed up
    if (m <= 3 || ex[u.ein] * ex[w.eout] + ey[u.ein] * ey[w.eout] < -1 + 1e-9) { limit = done * sgn; break; }
    const merged = { x: (u.x + w.x) / 2, y: (u.y + w.y) / 2, ein: u.ein, eout: w.eout, m: mitre(u.ein, w.eout), members: u.members.concat(w.members) };
    if (at === m - 1) { act[at] = merged; act.shift(); } else act.splice(at, 2, merged);
  }
  if (limit === null) for (const v of act) { v.x += v.m[0] * (D - done); v.y += v.m[1] * (D - done); }
  const points = new Array(n);
  for (const v of act) for (const i of v.members) points[i] = [v.x, v.y];
  return { points, limit };
}

/**
 * Segments put into a square grid, so the ones within `reach` of a point are found without testing them all.
 * `segs` is a list of [a, b]; near(p) returns the indices of the segments whose box, grown by reach, holds p.
 */
function segmentGrid(segs, reach) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [a, b] of segs) for (const p of [a, b]) { if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0]; if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; }
  const w = maxX - minX, h = maxY - minY;
  // about one segment per cell, never cells smaller than the reach (a segment then covers few of them)
  const cell = Math.max(reach, Math.sqrt((w * h) / Math.max(1, segs.length)), 1e-6 * Math.hypot(w, h), 1e-300);
  const nx = Math.floor((w + 2 * reach) / cell) + 1, ny = Math.floor((h + 2 * reach) / cell) + 1;
  const ox = minX - reach, oy = minY - reach;
  const cells = new Map();
  segs.forEach(([a, b], s) => {
    const x0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - reach - ox) / cell)), x1 = Math.min(nx - 1, Math.floor((Math.max(a[0], b[0]) + reach - ox) / cell));
    const y0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - reach - oy) / cell)), y1 = Math.min(ny - 1, Math.floor((Math.max(a[1], b[1]) + reach - oy) / cell));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const k = y * nx + x, list = cells.get(k);
      if (list) list.push(s); else cells.set(k, [s]);
    }
  });
  const none = [];
  return (p) => {
    const x = Math.floor((p[0] - ox) / cell), y = Math.floor((p[1] - oy) / cell);
    if (x < 0 || y < 0 || x >= nx || y >= ny) return none;
    return cells.get(y * nx + x) || none;
  };
}

/**
 * Is `points` a sound inset of loop `li` of `loops` by d (as insetLoopMerging returns it, one point per point of
 * the loop)? A true offset keeps its distance: every point of it stays more than |d| from every edge of the
 * outline and the holes, apart from the edges it came from. Where the material is too narrow for d (a neck, a
 * wall, a gap between holes) the inset folds over itself, often along edges that only touch, and this says no.
 * Two segments that do not cross are closest at an end of one of them, so ring points are tested against the
 * original edges and original points against the ring's edges; crossings are left to findCrossing.
 * `margin` (default 0) asks for that much more room.
 */
export function insetKeepsClear(loops, li, points, d, margin = 0) {
  const loop = loops[li], m = points.length;
  if (m !== loop.length || d === 0) return true;
  // strictly more than |d|: at exactly |d| two parts of the ring touch. `margin` keeps them that much further
  // apart, for a mesh that welds points closer than that.
  const need = Math.abs(d) * (1 + 1e-7) + margin;
  const tiny = 1e-9 * (1 + loopLength(loop));
  const at = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tiny;
  // points that merged on the way in sit together as a run: back[i] steps before point i and fwd[i] after it
  const back = new Int32Array(m), fwd = new Int32Array(m);
  for (let i = 0; i < m; i++) {
    let b = 0, f = 0;
    while (b < m - 1 && at(points[(i - b - 1 + m) % m], points[i])) b++;
    while (f < m - 1 - b && at(points[(i + f + 1) % m], points[i])) f++;
    back[i] = b; fwd[i] = f;
  }
  // is edge j of this loop one that point i came from (its own two, or those of the points merged with it)?
  const own = (i, j) => { const k = (((j - i) % m) + m) % m; return k <= fwd[i] || k >= m - 1 - back[i]; };
  const orig = [];                              // every edge of every loop: [a, b, loop, index]
  loops.forEach((l, L) => l.forEach((p, j) => orig.push([p, l[(j + 1) % l.length], L, j])));
  const nearOrig = segmentGrid(orig, need);
  for (let i = 0; i < m; i++) {
    for (const s of nearOrig(points[i])) {
      const [a, b, L, j] = orig[s];
      if (L === li && own(i, j)) continue;
      if (pointSegment(points[i], a, b) < need) return false;
    }
  }
  const ring = points.map((p, j) => [p, points[(j + 1) % m]]);
  const nearRing = segmentGrid(ring, need);
  for (let L = 0; L < loops.length; L++) {
    for (let i = 0; i < loops[L].length; i++) {
      const p = loops[L][i];
      for (const j of nearRing(p)) {
        if (L === li && own(i, j)) continue;
        if (pointSegment(p, ring[j][0], ring[j][1]) < need) return false;
      }
    }
  }
  // and the ring must still lie in the material: inside the outline (or outside a hole) for an inward move
  const pts = points.filter((p, i) => i === 0 || !at(p, points[i - 1]));
  if (pts.length < 3) return false;
  // a loop that shrinks evenly (a star, a needle) can pass through a point and come out turned inside out
  if (!(signedArea(pts) * signedArea(loop) > 0)) return false;
  const inside = pointInLoop(pts[0], loop);
  return li === 0 ? inside === d > 0 : inside === d < 0;
}

const cross2 = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/**
 * Look for two edges that cross, in one loop or between loops. Returns null when the loops are sound, or
 * { loopA, loopB, at: [x, y] } for the first crossing found. Edges that only touch at a shared corner do not count.
 * `open` reads the loops as open lines: no edge from the last point back to the first.
 */
export function findCrossing(loops, open = false) {
  const edges = [];
  loops.forEach((loop, li) => {
    const n = loop.length;
    for (let i = 0; i < (open ? n - 1 : n); i++) {
      const a = loop[i], b = loop[(i + 1) % n];
      edges.push({ a, b, li, i, n, minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]), minY: Math.min(a[1], b[1]), maxY: Math.max(a[1], b[1]) });
    }
  });
  edges.sort((p, q) => p.minX - q.minX);
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    for (let j = i + 1; j < edges.length && edges[j].minX <= e.maxX; j++) {
      const f = edges[j];
      if (f.minY > e.maxY || f.maxY < e.minY) continue;
      if (e.li === f.li && (e.i === f.i || (e.i + 1) % e.n === f.i || (f.i + 1) % f.n === e.i)) continue;   // neighbours share a corner
      const o1 = cross2(e.a, e.b, f.a), o2 = cross2(e.a, e.b, f.b), o3 = cross2(f.a, f.b, e.a), o4 = cross2(f.a, f.b, e.b);
      if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) {
        const t = o1 / (o1 - o2);
        return { loopA: e.li, loopB: f.li, at: [f.a[0] + (f.b[0] - f.a[0]) * t, f.a[1] + (f.b[1] - f.a[1]) * t] };
      }
    }
  }
  return null;
}

/** Distance from the point p to the segment a-b. */
export function pointSegment(p, a, b) {
  const vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - vx * t, p[1] - a[1] - vy * t);
}

/**
 * How close two points of these loops must be to count as one place: a billionth of the size of the loops,
 * and never less than the rounding of their coordinates (which matters for a shape far from the origin).
 */
export function touchTol(loops) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, far = 0;
  for (const l of loops) for (const [x, y] of l) {
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    far = Math.max(far, Math.abs(x), Math.abs(y));
  }
  if (minX === Infinity) return 0;
  return 1e-9 * Math.hypot(maxX - minX, maxY - minY) + 2e-15 * far;
}

/** A loop without the points that lie within eps of the one kept before them (or of the first, at the end). */
function thinned(loop, eps) {
  const out = [];
  for (const p of loop) { const last = out[out.length - 1]; if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > eps) out.push(p); }
  while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= eps) out.pop();
  return out;
}

/**
 * Look for a place where loops touch without crossing: a corner that lies on an edge it is not an end of.
 * That covers a corner on another corner, two edges that run along each other, and an outline that doubles back
 * along itself. `eps` is how near counts as touching. Returns null, or { loopA, loopB, at: [x, y] } for the first
 * touch found (the corner of loop B that lies on loop A). findCrossing() finds the edges that cross.
 * `open` reads the loops as open lines; `skip(point)` true lets a touch at that point pass.
 */
export function findTouch(loops, eps = touchTol(loops), { open = false, skip = null } = {}) {
  const edges = [];
  loops.forEach((raw, li) => {
    // points nearer than eps are one point here, so a run of very short edges is not taken for a fold
    const loop = open ? raw.filter((p, i) => i === 0 || Math.hypot(p[0] - raw[i - 1][0], p[1] - raw[i - 1][1]) > eps) : thinned(raw, eps), n = loop.length;
    if (n < (open ? 2 : 3)) return;
    for (let i = 0; i < (open ? n - 1 : n); i++) {
      const j = (i + 1) % n, a = loop[i], b = loop[j];
      edges.push({ a, b, li, i, j, minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]), minY: Math.min(a[1], b[1]), maxY: Math.max(a[1], b[1]) });
    }
  });
  edges.sort((p, q) => p.minX - q.minX);
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    for (let j = i + 1; j < edges.length && edges[j].minX <= e.maxX + eps; j++) {
      const f = edges[j];
      if (f.minY > e.maxY + eps || f.maxY < e.minY - eps) continue;
      const same = e.li === f.li;
      // each end of one edge against the other edge, except an end the two edges share
      for (const [p, pi, g, h] of [[f.a, f.i, e, f], [f.b, f.j, e, f], [e.a, e.i, f, e], [e.b, e.j, f, e]]) {
        if (same && (pi === g.i || pi === g.j)) continue;
        if (pointSegment(p, g.a, g.b) <= eps && !(skip && skip(p))) return { loopA: g.li, loopB: h.li, at: [p[0], p[1]] };
      }
    }
  }
  return null;
}

const checked = new WeakSet();

/**
 * Throw a helpful error if a shape cannot be filled: its outline crosses or touches itself, a hole crosses or
 * touches the outline or another hole, or a hole lies outside the outline. Solids call this once per shape.
 */
export function checkShape(shape, who = 'this solid') {
  if (checked.has(shape)) return shape;
  const hit = findCrossing(shape.loops);
  const at = (p) => `[${p.map((v) => Math.round(v * 1000) / 1000).join(', ')}]`;
  if (hit) {
    if (hit.loopA === 0 && hit.loopB === 0) throw new Error(`rasm: ${who} cannot be built because the outline of its shape crosses itself near ${at(hit.at)}. List the points in order around the outline.`);
    if (hit.loopA === 0 || hit.loopB === 0) throw new Error(`rasm: ${who} cannot be built because a hole crosses the outline of its shape near ${at(hit.at)}. Move the hole inside the outline or make it smaller.`);
    if (hit.loopA === hit.loopB) throw new Error(`rasm: ${who} cannot be built because the outline of a hole crosses itself near ${at(hit.at)}.`);
    throw new Error(`rasm: ${who} cannot be built because two holes of its shape overlap near ${at(hit.at)}. Move them apart or join them into one hole.`);
  }
  // Loops that only touch (a hole flush with the edge, two holes that kiss, a corner resting on another edge) leave
  // no material between them there: the walls would share an edge or a corner and the solid would not close.
  const touch = findTouch(shape.loops);
  if (touch) {
    const { loopA, loopB } = touch;
    if (loopA === 0 && loopB === 0) throw new Error(`rasm: ${who} cannot be built because the outline of its shape touches itself near ${at(touch.at)}: a corner lies on another edge, or the outline runs back along itself. Move that corner clear of the edge, or build the two sides as separate shapes.`);
    if (loopA === 0 || loopB === 0) throw new Error(`rasm: ${who} cannot be built because a hole touches the outline of its shape near ${at(touch.at)}. A hole needs material all round it: move it inside, or, to cut a notch out of the edge, use plate.cut(shape, x, y) instead of hole().`);
    if (loopA === loopB) throw new Error(`rasm: ${who} cannot be built because the outline of a hole touches itself near ${at(touch.at)}: a corner lies on another edge, or the hole runs back along itself.`);
    throw new Error(`rasm: ${who} cannot be built because two holes of its shape touch near ${at(touch.at)} (or the same hole is there twice). Move them apart, or make them one hole.`);
  }
  shape.holes.forEach((h, i) => {
    if (!pointInLoop(h[0], shape.outer)) throw new Error(`rasm: ${who} cannot be built because a hole of its shape lies outside the outline (near ${at(h[0])}). Check the x and y passed to hole().`);
    shape.holes.forEach((g, j) => {
      if (i !== j && pointInLoop(h[0], g)) throw new Error(`rasm: ${who} cannot be built because one hole of its shape lies inside another (near ${at(h[0])}). Keep only the larger hole.`);
    });
  });
  checked.add(shape);
  return shape;
}

// ---------------------------------------------------------------- makers

export function rect(w, h) {
  positive(w, 'rect width'); positive(h, 'rect height');
  return new Shape2([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]);
}

/** Rounded rectangle. `r` is one radius or four: [bottom-left, bottom-right, top-right, top-left]. */
export function rrect(w, h, r = 0, seg = 8) {
  positive(w, 'rrect width'); positive(h, 'rrect height'); seg = whole(seg, 'rrect seg', 1);
  if (Array.isArray(r) && r.length !== 4) throw new Error(`rasm: rrect radius must be one number or four [bottom-left, bottom-right, top-right, top-left], got ${show(r)}.`);
  const max = Math.min(w, h) / 2;
  const rs = (Array.isArray(r) ? r : [r, r, r, r]).map((v) => Math.min(notNegative(v, 'rrect radius'), max));
  const corners = [
    [-w / 2 + rs[0], -h / 2 + rs[0], rs[0], 180],
    [w / 2 - rs[1], -h / 2 + rs[1], rs[1], 270],
    [w / 2 - rs[2], h / 2 - rs[2], rs[2], 0],
    [-w / 2 + rs[3], h / 2 - rs[3], rs[3], 90],
  ];
  const pts = [];
  for (const [cx, cy, rad, a0] of corners) {
    if (rad <= 1e-9) { pts.push([cx, cy]); continue; }
    for (let i = 0; i <= seg; i++) {
      const a = (a0 + (90 * i) / seg) * DEG;
      pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]);
    }
  }
  return new Shape2(pts);
}

export function circle(r, seg = 48) {
  positive(r, 'circle radius');
  return ellipse(r, r, seg);
}

export function ellipse(rx, ry, seg = 48) {
  positive(rx, 'ellipse radius x'); positive(ry, 'ellipse radius y'); seg = whole(seg, 'circle or ellipse seg', 3);
  const pts = [];
  for (let i = 0; i < seg; i++) { const a = (i / seg) * TAU; pts.push([Math.cos(a) * rx, Math.sin(a) * ry]); }
  return new Shape2(pts);
}

/** Regular polygon with `n` sides inscribed in radius `r`; `rot` in degrees (0 puts a vertex on +x). */
export function ngon(n, r, rot = 0) {
  n = whole(n, 'ngon sides', 3); positive(r, 'ngon radius'); finite(rot, 'ngon rotation');
  const pts = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * TAU + rot * DEG; pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
  return new Shape2(pts);
}

/** Star with `n` points: tips at radius r1, notches at r2; `rot` in degrees (90 puts a tip on +y). */
export function star(n, r1, r2, rot = 90) {
  n = whole(n, 'star points', 2); positive(r1, 'star outer radius'); positive(r2, 'star inner radius'); finite(rot, 'star rotation');
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const a = (i / (n * 2)) * TAU + rot * DEG, r = i % 2 ? r2 : r1;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return new Shape2(pts);
}

/** A stadium: a rectangle with fully round ends. */
export function pill(w, h, seg = 12) { return rrect(w, h, Math.min(w, h) / 2, seg); }

/** A flat ring: a circle with a round hole. The two radii can come in either order. */
export function ring(r1, r2, seg = 48) {
  positive(r1, 'ring radius'); positive(r2, 'ring radius');
  if (r1 === r2) throw new Error(`rasm: the two radii of a ring must differ, got ${r1} twice.`);
  return circle(Math.max(r1, r2), seg).hole(circle(Math.min(r1, r2), seg));
}

/**
 * Pie slice or annular sector from angle a0 to a1 (degrees, counter-clockwise). r0 = 0 gives a pie slice.
 * A whole turn or more gives a disc (or a ring when r0 > 0).
 */
export function sector(r, a0, a1, r0 = 0, seg = 32) {
  positive(r, 'sector radius'); finite(a0, 'sector start angle'); finite(a1, 'sector end angle'); notNegative(r0, 'sector inner radius');
  seg = whole(seg, 'sector seg', 3);
  if (a0 === a1) throw new Error(`rasm: a sector needs two different angles, got ${a0} twice. For a whole disc use circle(r).`);
  if (r0 === r) throw new Error(`rasm: the inner and outer radius of a sector must differ, got ${r} twice.`);
  if (Math.abs(a1 - a0) >= 360) return (r0 > 0 ? ring(r, r0, seg) : circle(r, seg)).rotate(a0);
  const n = Math.max(2, Math.ceil((seg * Math.abs(a1 - a0)) / 360));
  const pts = [];
  for (let i = 0; i <= n; i++) { const a = (a0 + ((a1 - a0) * i) / n) * DEG; pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
  if (r0 > 0) for (let i = n; i >= 0; i--) { const a = (a0 + ((a1 - a0) * i) / n) * DEG; pts.push([Math.cos(a) * r0, Math.sin(a) * r0]); }
  else pts.push([0, 0]);
  return new Shape2(pts);
}

/** Gear outline: `teeth` teeth, outer radius `r`, tooth depth `depth`. */
export function gear(teeth, r, depth = r * 0.18) {
  teeth = whole(teeth, 'gear teeth', 3); positive(r, 'gear radius'); positive(depth, 'gear tooth depth');
  if (depth >= r) throw new Error(`rasm: gear tooth depth (${depth}) must be smaller than the gear radius (${r}).`);
  const pts = [];
  const step = TAU / teeth;
  for (let i = 0; i < teeth; i++) {
    const a = i * step;
    const marks = [[0.0, r - depth], [0.18, r - depth], [0.3, r], [0.7, r], [0.82, r - depth]];
    for (const [f, rad] of marks) pts.push([Math.cos(a + f * step) * rad, Math.sin(a + f * step) * rad]);
  }
  return new Shape2(pts);
}

/**
 * Any polygon from points. `round` fillets every corner with that radius, or pass an array with one radius per
 * point (in the order the points are given).
 */
export function poly(points, o) {
  const { round = 0, seg = 6 } = options(o, 'poly', ['round', 'seg']);
  if (!Array.isArray(points)) throw new Error(`rasm: poly() needs a list of points [[x, y], ...], got ${show(points)}.`);
  if (!round || (Array.isArray(round) && round.every((r) => !r))) return new Shape2(points);
  return new Shape2(roundCorners(points, round, seg));
}

/**
 * Replace each corner of a closed polygon with an arc of radius r (clamped to fit the two edges).
 * `round` is one radius or one per input point. Repeated points are dropped, taking their radius with them.
 */
export function roundCorners(points, round, seg = 6) {
  if (!Array.isArray(points)) throw new Error(`rasm: rounding corners needs a list of points [[x, y], ...], got ${show(points)}.`);
  seg = whole(seg, 'round seg', 1);
  if (Array.isArray(round) && round.length !== points.length) throw new Error(`rasm: round must be one number, or one radius per point (${points.length} points, ${round.length} radii).`);
  // carry each radius with its point through the clean-up
  const pts = [], radii = [];
  points.forEach((p, i) => {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) throw new Error(`rasm: a shape point must be [x, y] finite numbers, got ${show(p)}.`);
    const r = notNegative(Array.isArray(round) ? round[i] ?? 0 : round, 'round radius');
    const last = pts[pts.length - 1];
    if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) <= 1e-9) return;
    pts.push([p[0], p[1]]); radii.push(r);
  });
  while (pts.length > 1 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= 1e-9) { pts.pop(); radii.pop(); }
  const n = pts.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = pts[(i + n - 1) % n], c = pts[i], q = pts[(i + 1) % n];
    let r = radii[i];
    const ax = p[0] - c[0], ay = p[1] - c[1], bx = q[0] - c[0], by = q[1] - c[1];
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    const cos = (ax * bx + ay * by) / (la * lb);
    const ang = Math.acos(Math.max(-1, Math.min(1, cos)));
    if (r <= 1e-9 || !(ang >= 1e-3) || Math.PI - ang < 1e-3) { out.push([c[0], c[1]]); continue; }   // nothing to round, or a straight run, or a hairpin
    const t = Math.tan(ang / 2);
    let dist = r / t;                                   // distance from the corner to each tangent point
    const lim = Math.min(la, lb) * 0.5;
    if (dist > lim) { dist = lim; r = dist * t; }
    const ux = ax / la, uy = ay / la, vx = bx / lb, vy = by / lb;
    const t1 = [c[0] + ux * dist, c[1] + uy * dist], t2 = [c[0] + vx * dist, c[1] + vy * dist];
    const bis = [ux + vx, uy + vy];
    const bl = Math.hypot(bis[0], bis[1]) || 1;
    const centre = [c[0] + (bis[0] / bl) * (r / Math.sin(ang / 2)), c[1] + (bis[1] / bl) * (r / Math.sin(ang / 2))];
    const a1 = Math.atan2(t1[1] - centre[1], t1[0] - centre[0]);
    const a2 = Math.atan2(t2[1] - centre[1], t2[0] - centre[0]);
    let da = a2 - a1;
    while (da > Math.PI) da -= TAU;
    while (da < -Math.PI) da += TAU;
    const steps = Math.max(1, Math.round((seg * Math.abs(da)) / (Math.PI / 2)));
    out.push(t1);                                       // the exact tangent points, so the arc meets its edges cleanly
    for (let k = 1; k < steps; k++) { const a = a1 + (da * k) / steps; out.push([centre[0] + Math.cos(a) * r, centre[1] + Math.sin(a) * r]); }
    out.push(t2);
  }
  return cleanLoop(out);
}

/**
 * A smooth closed outline through points (a centripetal Catmull-Rom spline): guitar bodies, leaves, pebbles.
 * `seg` is the number of pieces between two points.
 */
export function spline(points, o) {
  let { seg = 8 } = options(o, 'spline', ['seg']);
  seg = whole(seg, 'spline seg', 1);
  const P = cleanLoop(points);
  const n = P.length;
  if (n < 3) throw new Error(`rasm: spline() needs at least 3 different points [[x, y], ...], got ${n}.`);
  const out = [];
  const knot = (a, b) => Math.sqrt(Math.hypot(a[0] - b[0], a[1] - b[1])) || 1e-9;
  for (let i = 0; i < n; i++) {
    const p0 = P[(i + n - 1) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
    const t1 = knot(p0, p1), t2 = t1 + knot(p1, p2), t3 = t2 + knot(p2, p3);
    for (let s = 0; s < seg; s++) {
      const t = t1 + ((t2 - t1) * s) / seg;
      const pt = [0, 0];
      for (let c = 0; c < 2; c++) {
        const A1 = ((t1 - t) / t1) * p0[c] + (t / t1) * p1[c];
        const A2 = ((t2 - t) / (t2 - t1)) * p1[c] + ((t - t1) / (t2 - t1)) * p2[c];
        const A3 = ((t3 - t) / (t3 - t2)) * p2[c] + ((t - t2) / (t3 - t2)) * p3[c];
        const B1 = ((t2 - t) / t2) * A1 + (t / t2) * A2;
        const B2 = ((t3 - t) / (t3 - t1)) * A2 + ((t - t1) / (t3 - t1)) * A3;
        pt[c] = ((t2 - t) / (t2 - t1)) * B1 + ((t - t1) / (t2 - t1)) * B2;
      }
      out.push(pt);
    }
  }
  return new Shape2(out);
}

// ---------------------------------------------------------------- resampling (for lofts)

/**
 * Re-start a closed loop at the point where a ray from its centre of area, at `angle` degrees, leaves the outline.
 * The point is added to the loop when it falls inside an edge.
 */
export function startAtAngle(loop, angle = 0) {
  const [cx, cy] = loopCentroid(loop);
  const dx = Math.cos(angle * DEG), dy = Math.sin(angle * DEG);
  const n = loop.length;
  let best = -Infinity, at = -1, hit = null;
  for (let i = 0; i < n; i++) {
    const a = loop[i], b = loop[(i + 1) % n];
    const ex = b[0] - a[0], ey = b[1] - a[1];
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-14) continue;
    const t = ((a[0] - cx) * ey - (a[1] - cy) * ex) / den;       // distance along the ray
    const u = ((a[0] - cx) * dy - (a[1] - cy) * dx) / den;       // position along the edge, 0..1
    if (u < -1e-9 || u > 1 + 1e-9 || t <= best) continue;
    best = t; at = i; hit = [cx + dx * t, cy + dy * t];
  }
  if (at < 0) return loop.map((p) => [p[0], p[1]]);
  const a = loop[at], b = loop[(at + 1) % n];
  const eps = 1e-9 * (1 + Math.abs(hit[0]) + Math.abs(hit[1]));
  const rot = (k) => Array.from({ length: n }, (_, i) => [loop[(k + i) % n][0], loop[(k + i) % n][1]]);
  if (Math.hypot(hit[0] - a[0], hit[1] - a[1]) <= eps) return rot(at);
  if (Math.hypot(hit[0] - b[0], hit[1] - b[1]) <= eps) return rot((at + 1) % n);
  return [hit, ...rot((at + 1) % n)];
}

/** Fraction of the way round (0..1) at which each vertex of a closed loop lies, by arc length. */
export function loopParams(loop) {
  const n = loop.length, out = new Array(n);
  let l = 0;
  for (let i = 0; i < n; i++) { out[i] = l; const p = loop[i], q = loop[(i + 1) % n]; l += Math.hypot(q[0] - p[0], q[1] - p[1]); }
  for (let i = 0; i < n; i++) out[i] /= l;
  return out;
}

/**
 * The points of a closed loop at the given fractions of the way round (ascending, 0..1). A fraction within
 * `snap` of a vertex returns that vertex itself, so corners stay sharp.
 */
export function sampleLoop(loop, fractions, snap = 1e-9) {
  const params = loopParams(loop);
  const n = loop.length;
  let k = 0;
  return fractions.map((f) => {
    while (k + 1 < n && params[k + 1] <= f + snap) k++;
    const t0 = params[k], t1 = k + 1 < n ? params[k + 1] : 1;
    if (f - t0 <= snap) return [loop[k][0], loop[k][1]];
    const q = loop[(k + 1) % n];
    if (t1 - f <= snap) return [q[0], q[1]];
    const u = (f - t0) / (t1 - t0);
    return [loop[k][0] + (q[0] - loop[k][0]) * u, loop[k][1] + (q[1] - loop[k][1]) * u];
  });
}

// ---------------------------------------------------------------- SVG path data

const COMMANDS = 'MLHVCSQTAZ';
const ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;

/**
 * Parse SVG path data into lists of points. Supports M L H V C S Q T A Z, absolute and relative, including the
 * compact spellings minifiers write ("M.5.5l1-1", arc flags run together).
 * @returns {number[][][]} one array of [x, y] per subpath; each array has a `closed` property (true after Z).
 */
export function parsePath(d, o) {
  let { curveSeg = 14 } = options(o, 'parsePath', ['curveSeg']);
  if (typeof d !== 'string') throw new Error(`rasm: SVG path data must be a string such as "M0 0 L10 0 L10 10 Z", got ${show(d)}.`);
  curveSeg = whole(curveSeg, 'curveSeg', 1);
  const n = d.length;
  let i = 0;
  const near = () => JSON.stringify(d.slice(Math.max(0, i - 12), i + 8).trim());
  const skip = () => { while (i < n && (d[i] === ',' || d.charCodeAt(i) <= 32)) i++; };
  const number = () => {
    skip();
    NUMBER.lastIndex = i;
    const m = NUMBER.exec(d);
    if (!m) return null;
    i = NUMBER.lastIndex;
    const v = Number(m[0]);
    if (!Number.isFinite(v)) throw new Error(`rasm: bad SVG path: the number ${m[0]} is too large (near ${near()}).`);
    return v;
  };
  const flag = () => {
    skip();
    const c = d[i];
    if (c !== '0' && c !== '1') throw new Error(`rasm: bad SVG path: an arc flag must be 0 or 1, got ${c === undefined ? 'the end of the data' : JSON.stringify(c)} (near ${near()}).`);
    i++;
    return c === '1';
  };

  const loops = [];
  let cur = null, x = 0, y = 0, sx = 0, sy = 0, cmd = '', lcx = 0, lcy = 0, lastCmd = '';
  const start = (px, py) => { cur = [[px, py]]; cur.closed = false; loops.push(cur); sx = px; sy = py; };
  const lineTo = (px, py) => { if (!cur) start(sx, sy); cur.push([px, py]); };
  for (;;) {
    skip();
    if (i >= n) break;
    const ch = d[i];
    if (/[a-zA-Z]/.test(ch)) {
      if (!COMMANDS.includes(ch.toUpperCase())) throw new Error(`rasm: SVG path command "${ch}" is not supported (near ${near()}). Supported commands: M L H V C S Q T A Z.`);
      if (!cmd && ch.toUpperCase() !== 'M') throw new Error(`rasm: SVG path data must start with M or m (a move to the first point), got "${ch}".`);
      cmd = ch; i++;
      if (cmd.toUpperCase() === 'Z') { if (cur) cur.closed = true; x = sx; y = sy; cur = null; lastCmd = 'Z'; }
      continue;
    }
    if (!cmd) throw new Error(`rasm: SVG path data must start with M or m (a move to the first point), got ${near()}.`);
    if (!/[-+.\d]/.test(ch)) throw new Error(`rasm: bad SVG path: unexpected ${JSON.stringify(ch)} at character ${i + 1} (near ${near()}).`);
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    if (C === 'Z') throw new Error(`rasm: bad SVG path: a number follows Z (near ${near()}). After closing a subpath, start the next one with M.`);
    const ox = rel ? x : 0, oy = rel ? y : 0;
    let got = 0;
    const num = () => {
      const v = number();
      if (v === null) throw new Error(`rasm: bad SVG path: "${cmd}" needs ${ARGS[C]} numbers each time, but only ${got} came before ${i >= n ? 'the end of the data' : near()}.`);
      got++;
      return v;
    };
    if (C === 'M') { x = num() + ox; y = num() + oy; start(x, y); cmd = rel ? 'l' : 'L'; }
    else if (C === 'L') { x = num() + ox; y = num() + oy; lineTo(x, y); }
    else if (C === 'H') { x = num() + ox; lineTo(x, y); }
    else if (C === 'V') { y = num() + oy; lineTo(x, y); }
    else if (C === 'C' || C === 'S') {
      let x1, y1;
      if (C === 'C') { x1 = num() + ox; y1 = num() + oy; }
      else if (lastCmd === 'C' || lastCmd === 'S') { x1 = 2 * x - lcx; y1 = 2 * y - lcy; } else { x1 = x; y1 = y; }
      const x2 = num() + ox, y2 = num() + oy, ex = num() + ox, ey = num() + oy;
      for (let k = 1; k <= curveSeg; k++) {
        const t = k / curveSeg, m = 1 - t;
        lineTo(m * m * m * x + 3 * m * m * t * x1 + 3 * m * t * t * x2 + t * t * t * ex,
          m * m * m * y + 3 * m * m * t * y1 + 3 * m * t * t * y2 + t * t * t * ey);
      }
      lcx = x2; lcy = y2; x = ex; y = ey;
    } else if (C === 'Q' || C === 'T') {
      let x1, y1;
      if (C === 'Q') { x1 = num() + ox; y1 = num() + oy; }
      else if (lastCmd === 'Q' || lastCmd === 'T') { x1 = 2 * x - lcx; y1 = 2 * y - lcy; } else { x1 = x; y1 = y; }
      const ex = num() + ox, ey = num() + oy;
      for (let k = 1; k <= curveSeg; k++) {
        const t = k / curveSeg, m = 1 - t;
        lineTo(m * m * x + 2 * m * t * x1 + t * t * ex, m * m * y + 2 * m * t * y1 + t * t * ey);
      }
      lcx = x1; lcy = y1; x = ex; y = ey;
    } else {   // A
      const rx0 = Math.abs(num()), ry0 = Math.abs(num()), phi = num() * DEG;
      got = 3; const large = flag(); got = 4; const sweep = flag(); got = 5;
      const ex = num() + ox, ey = num() + oy;
      for (const [px, py] of arcTo(x, y, rx0, ry0, phi, large, sweep, ex, ey, curveSeg)) lineTo(px, py);
      x = ex; y = ey;
    }
    lastCmd = C;
  }
  return loops;
}

function arcTo(x0, y0, rx, ry, phi, large, sweep, x1, y1, seg) {
  if (x0 === x1 && y0 === y1) return [];              // SVG: an arc that ends where it starts is not drawn
  if (rx === 0 || ry === 0) return [[x1, y1]];
  const c = Math.cos(phi), s = Math.sin(phi);
  const dx = (x0 - x1) / 2, dy = (y0 - y1) / 2;
  const xp = c * dx + s * dy, yp = -s * dx + c * dy;
  const lam = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lam > 1) { const k = Math.sqrt(lam); rx *= k; ry *= k; }
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
  const den = rx * rx * yp * yp + ry * ry * xp * xp;
  let co = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) co = -co;
  const cxp = (co * rx * yp) / ry, cyp = (-co * ry * xp) / rx;
  const cx = c * cxp - s * cyp + (x0 + x1) / 2, cy = s * cxp + c * cyp + (y0 + y1) / 2;
  const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const a0 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let da = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!sweep && da > 0) da -= TAU; else if (sweep && da < 0) da += TAU;
  const n = Math.max(2, Math.ceil((seg * 2 * Math.abs(da)) / Math.PI));
  const out = [];
  for (let k = 1; k < n; k++) {
    const a = a0 + (da * k) / n;
    out.push([cx + rx * Math.cos(a) * c - ry * Math.sin(a) * s, cy + rx * Math.cos(a) * s + ry * Math.sin(a) * c]);
  }
  out.push([x1, y1]);                                  // land exactly on the end point
  return out;
}

/** Outlines with their holes from path data, largest first, in the path's own coordinates (y flipped if asked). */
function nestedShapes(d, curveSeg, flipY) {
  const raw = parsePath(d, { curveSeg }).map((l) => cleanLoop(l)).filter((l) => l.length >= 3);
  let loops = raw.filter((l) => Math.abs(signedArea(l)) >= 1e-12);
  if (!loops.length) {
    if (raw.length) throw new Error('rasm: the SVG path has zero area: its outline crosses itself like a figure 8, or all its points are on one line.');
    throw new Error('rasm: the SVG path has no closed area to build a shape from. It needs at least three points, for example "M0 0 L10 0 L10 10 Z".');
  }
  if (flipY) loops = loops.map((l) => l.map(([x, y]) => [x, -y]));
  loops.sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)));
  // the parent of a loop is the smallest loop that contains it; loops at an even depth are outlines, odd are holes
  const parent = loops.map((l, i) => { for (let j = i - 1; j >= 0; j--) if (pointInLoop(l[0], loops[j])) return j; return -1; });
  const depth = loops.map(() => 0);
  loops.forEach((_, i) => { depth[i] = parent[i] < 0 ? 0 : depth[parent[i]] + 1; });
  const out = [];
  loops.forEach((l, i) => {
    if (depth[i] % 2 === 0) out.push(new Shape2(l, loops.filter((_, j) => parent[j] === i)));
  });
  return out;
}

/**
 * A shape from SVG path data: the largest outline and the holes directly inside it. Other outlines in the data
 * are ignored (use paths() to get them all). SVG's y axis points down, so the result is flipped upright unless
 * `flipY: false`. `size` scales the shape so its larger side is that long; `center` (default true) centres it.
 */
const PATH_OPTIONS = ['size', 'curveSeg', 'flipY', 'center'];
const pathSize = (size, who) => (size === undefined || size === 0 ? 0 : positive(size, `${who} size`));

export function path(d, o) {
  const { curveSeg = 14, flipY = true, center = true } = options(o, 'path', PATH_OPTIONS);
  const size = pathSize(o?.size, 'path');
  let shape = nestedShapes(d, curveSeg, flipY)[0];
  if (center) shape = shape.center();
  if (size > 0) { const b = shape.bounds(); shape = shape.scale(size / Math.max(b.w, b.h)); }
  return shape;
}

/**
 * Every separate outline in SVG path data as its own shape (the dot and the stem of an "i", the rings of a
 * target), largest first. They are centred and scaled together, so they keep their places relative to each other.
 */
export function paths(d, o) {
  const { curveSeg = 14, flipY = true, center = true } = options(o, 'paths', PATH_OPTIONS);
  const size = pathSize(o?.size, 'paths');
  let shapes = nestedShapes(d, curveSeg, flipY);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of shapes) { const b = s.bounds(); minX = Math.min(minX, b.minX); minY = Math.min(minY, b.minY); maxX = Math.max(maxX, b.maxX); maxY = Math.max(maxY, b.maxY); }
  if (center) shapes = shapes.map((s) => s.translate(-(minX + maxX) / 2, -(minY + maxY) / 2));
  if (size > 0) { const k = size / Math.max(maxX - minX, maxY - minY); shapes = shapes.map((s) => s.scale(k)); }
  return shapes;
}

export function pointInLoop(p, loop) {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i], b = loop[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
