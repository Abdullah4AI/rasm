// Solid builders. Each returns a plain "geo": { positions, indices, rims }.
//   positions  Float32Array xyz           indices  Uint32Array triangles
//   rims       closed loops of [x, y, z] the kit draws as crease strokes (the line where a rounded edge meets a flat face)
//
// World convention: z is up, the ground is the xy plane. Unless a builder says otherwise the solid stands on z = 0,
// centred on the origin in x and y. Faces wind counter-clockwise seen from outside. Only
// `ShapeUtils.triangulateShape` (earcut) comes from three.js.
//
// Also here: 3D path helpers (arc, helix, bezier, polyline, hang, loopPath, smoothPath) that return point lists
// for tube(), sweep() and strokes.

import { ShapeUtils, Vector2 } from '../three.js';
import {
  Shape2, insetLoopMerging, findCrossing, findTouch, touchTol, checkShape, circle, rrect, rect, signedArea, loopLength,
  startAtAngle, loopParams, sampleLoop, pointInLoop, finite, positive, notNegative, whole, insetKeepsClear, options,
} from './shapes.js';
import { weld, boundsOf, defaultWeld } from './edges.js';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

const show = (v) => {
  if (typeof v === 'function') return 'a function';
  if (Array.isArray(v)) return `[${v.length > 6 ? `${v.slice(0, 6).join(', ')}, ...` : v.join(', ')}]`;
  if (v && typeof v === 'object') return 'an object';
  return typeof v === 'string' ? JSON.stringify(v) : String(v);
};
/** Diagonal of the bounding box of a flat xyz list: the size analyze() will measure this solid by. */
const spanOf = (pos) => boundsOf(pos).diag;
const geoOf = (pos, idx, rims = []) => ({ positions: Float32Array.from(pos), indices: Uint32Array.from(idx), rims });

// ---------------------------------------------------------------- vectors

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/** Rotate v about the unit axis k by the angle whose cosine and sine are c and s. */
const spin = (v, k, c, s) => {
  const kv = cross(k, v), kd = dot(k, v) * (1 - c);
  return [v[0] * c + kv[0] * s + k[0] * kd, v[1] * c + kv[1] * s + k[1] * kd, v[2] * c + kv[2] * s + k[2] * kd];
};

// ---------------------------------------------------------------- triangulation

/**
 * Triangulate one outline with holes. Returns counter-clockwise triangles as index triples into `loops.flat()`.
 * Every point of every loop ends up as a triangle corner: earcut leaves out points that sit in the middle of a
 * straight run, which would open a crack against the wall that shares that edge, so they are put back here.
 */
function triangulate(loops, size = 0) {
  const flat = loops.flat();
  // a triangle thinner than this (twice its area) is one analyze() would throw away, so it counts as flat here too
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of flat) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  const thin = 4 * defaultWeld(Math.max(size, Math.hypot(maxX - minX, maxY - minY))) ** 2;
  const outer = loops[0].map(([x, y]) => new Vector2(x, y));
  const holes = loops.slice(1).map((l) => l.map(([x, y]) => new Vector2(x, y)));
  const area = (a, b, c) => (flat[b][0] - flat[a][0]) * (flat[c][1] - flat[a][1]) - (flat[c][0] - flat[a][0]) * (flat[b][1] - flat[a][1]);
  let faces = [];
  for (const [a, b, c] of ShapeUtils.triangulateShape(outer, holes)) {
    const s = area(a, b, c);
    if (s > thin) faces.push([a, b, c]); else if (s < -thin) faces.push([a, c, b]);   // flat triangles are dropped; the pass below closes the gap
  }
  const N = flat.length;
  const border = new Set();
  let base = 0;
  for (const l of loops) {                               // outline edges, both ways round, so the winding of a loop does not matter
    for (let i = 0; i < l.length; i++) { const a = base + i, b = base + ((i + 1) % l.length); border.add(a * N + b); border.add(b * N + a); }
    base += l.length;
  }
  for (let pass = 0; pass < 8; pass++) {
    const have = new Set();
    for (const [a, b, c] of faces) { have.add(a * N + b); have.add(b * N + c); have.add(c * N + a); }
    // an edge with nothing on its other side that is not a piece of the outline: some point lies in the middle of it
    const loose = [];
    faces.forEach(([a, b, c], t) => {
      for (const [p, q, r] of [[a, b, c], [b, c, a], [c, a, b]]) if (!border.has(p * N + q) && !have.has(q * N + p)) loose.push([t, p, q, r]);
    });
    if (!loose.length) break;
    // the points that could be sitting on such an edge: ends of outline edges with no triangle, and ends of loose edges
    const pool = new Set();
    for (const k of border) { const a = Math.floor(k / N), b = k % N; if (!have.has(k) && !have.has(b * N + a)) { pool.add(a); pool.add(b); } }
    for (const [, p, q] of loose) { pool.add(p); pool.add(q); }
    const cut = new Map();
    let changed = false;
    for (const [t, p, q, r] of loose) {
      if (cut.has(t)) continue;                             // one split per triangle per pass
      const ex = flat[q][0] - flat[p][0], ey = flat[q][1] - flat[p][1], l2 = ex * ex + ey * ey;
      const on = [];
      for (const v of pool) {
        if (v === p || v === q || v === r) continue;
        const dx = flat[v][0] - flat[p][0], dy = flat[v][1] - flat[p][1];
        const along = dx * ex + dy * ey;
        if (along > 1e-12 * l2 && along < (1 - 1e-12) * l2 && Math.abs(dx * ey - dy * ex) <= thin) on.push([along, v]);
      }
      if (!on.length) continue;
      on.sort((a, b) => a[0] - b[0]);
      const chain = [p, ...on.map((o) => o[1]), q];
      cut.set(t, chain.slice(0, -1).map((v, i) => [v, chain[i + 1], r]));
      changed = true;
    }
    if (!changed) break;
    faces = faces.flatMap((f, t) => cut.get(t) || [f]);
  }
  return faces;
}

/**
 * Add the quad a, b, c, d (in order round it) as two triangles. It is split from a to c, like its neighbours,
 * unless the other diagonal is clearly shorter (a sheared quad): mixing the two at random would ripple the shading.
 */
function quad(pos, idx, a, b, c, d) {
  const d2 = (p, q) => (pos[3 * p] - pos[3 * q]) ** 2 + (pos[3 * p + 1] - pos[3 * q + 1]) ** 2 + (pos[3 * p + 2] - pos[3 * q + 2]) ** 2;
  if (d2(b, d) < 0.8 * d2(a, c)) idx.push(a, b, d, b, c, d); else idx.push(a, b, c, a, c, d);
}

/** Drop repeated neighbours from a ring. Returns the distinct points and, for each, its index in the ring. */
function distinct(ring, eps) {
  const pts = [], from = [];
  ring.forEach((p, i) => {
    const last = pts[pts.length - 1];
    if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) <= eps) return;
    pts.push(p); from.push(i);
  });
  while (pts.length > 1 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= eps) { pts.pop(); from.pop(); }
  return { pts, from };
}

/**
 * Triangles that fill a set of rings (the first is the outline, the rest are holes), as index triples into
 * `rings.flat()`. Rings may contain merged (coincident) points; a ring that has closed up is left out.
 */
function capFaces(rings, size = 0) {
  const eps = 1e-9 * (1 + loopLength(rings[0]));
  const loops = [], lookup = [];
  let base = 0;
  rings.forEach((ring, r) => {
    const { pts, from } = distinct(ring, eps);
    const start = base;
    base += ring.length;
    if (pts.length < 3 || Math.abs(signedArea(pts)) <= 1e-12 * loopLength(pts) ** 2) { if (r === 0) loops.length = 0; return; }
    if (r > 0 && !loops.length) return;                    // the outline itself has closed up: nothing to fill
    loops.push(pts);
    for (const i of from) lookup.push(start + i);
  });
  if (!loops.length) return [];
  return triangulate(loops, size).map(([a, b, c]) => [lookup[a], lookup[b], lookup[c]]);
}

// ---------------------------------------------------------------- cleaning

/**
 * Weld coincident vertices and drop the triangles that collapse, exactly as analyze() would, so the result has
 * no degenerate triangle left. Used by builders whose rings can close up into a point.
 */
export function cleanGeo(geo) {
  const box = boundsOf(geo.positions);
  const tol = defaultWeld(box.diag);
  const { map, P } = weld(geo.positions, tol, box);
  const src = geo.indices || Uint32Array.from({ length: geo.positions.length / 3 }, (_, i) => i);
  const slot = new Int32Array(P.length / 3).fill(-1);
  const pos = [], idx = [];
  const use = (v) => { if (slot[v] < 0) { slot[v] = pos.length / 3; pos.push(P[3 * v], P[3 * v + 1], P[3 * v + 2]); } return slot[v]; };
  for (let t = 0; t + 2 < src.length; t += 3) {
    const a = map[src[t]], b = map[src[t + 1]], c = map[src[t + 2]];
    if (a === 0xffffffff || b === 0xffffffff || c === 0xffffffff || a === b || b === c || a === c) continue;
    const n = cross([P[3 * b] - P[3 * a], P[3 * b + 1] - P[3 * a + 1], P[3 * b + 2] - P[3 * a + 2]], [P[3 * c] - P[3 * a], P[3 * c + 1] - P[3 * a + 1], P[3 * c + 2] - P[3 * a + 2]]);
    if (len(n) < tol * tol) continue;
    idx.push(use(a), use(b), use(c));
  }
  return geoOf(pos, idx, geo.rims || []);
}

/** Signed volume enclosed by a geo (positive when its faces point outward). */
export function geoVolume(geo) {
  const P = geo.positions, I = geo.indices;
  let v = 0;
  for (let t = 0; t < (I ? I.length : P.length / 3); t += 3) {
    const a = 3 * (I ? I[t] : t), b = 3 * (I ? I[t + 1] : t + 1), c = 3 * (I ? I[t + 2] : t + 2);
    v += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return v / 6;
}

const flipped = (indices) => { const out = Uint32Array.from(indices); for (let t = 0; t + 2 < out.length; t += 3) { const b = out[t + 1]; out[t + 1] = out[t + 2]; out[t + 2] = b; } return out; };

// ---------------------------------------------------------------- extrude

/** The side profile of an extrusion: [inset into the material, z] from the bottom face up to the top face. */
function sideProfile(height, rt, rb, taper, seg) {
  const prof = [];
  if (rb > 0) for (let i = 0; i <= seg; i++) { const a = (i / seg) * (Math.PI / 2); prof.push([rb * (1 - Math.sin(a)), rb * (1 - Math.cos(a))]); }
  else prof.push([0, 0]);
  if (rt > 0) for (let i = 0; i <= seg; i++) { const a = (i / seg) * (Math.PI / 2); prof.push([rt * (1 - Math.cos(a)), i === seg ? height : height - rt + rt * Math.sin(a)]); }
  else prof.push([0, height]);
  // top and bottom fillets that meet share a ring; then the draft moves every ring in by its share of `taper`
  return prof.filter((p, i) => i === 0 || Math.abs(p[1] - prof[i - 1][1]) > 1e-12 * height || Math.abs(p[0] - prof[i - 1][0]) > 1e-12)
    .map(([inset, z]) => [inset + (taper * z) / height, z]);
}

/** Can every loop be inset by each of these amounts without closing up, folding or running into another loop? */
function insetsFit(loops, amounts, size) {
  // two sides of a ring nearer than a few weld tolerances of the solid (`size` across) would be welded into one
  const margin = 4 * defaultWeld(size);
  for (const d of amounts) {
    if (d === 0) continue;
    const rings = [];
    for (const loop of loops) {
      const { points, limit } = insetLoopMerging(loop, d);
      if (limit !== null) return false;
      const { pts } = distinct(points, 1e-9 * (1 + loopLength(loop)));
      if (pts.length < 3) return false;
      // where a neck or a wall is too narrow the ring folds over itself, often along edges that only touch,
      // which findCrossing cannot see: a sound inset keeps more than |d| from every other edge
      if (!insetKeepsClear(loops, rings.length, points, d, margin)) return false;
      rings.push(pts);
    }
    if (findCrossing(rings) || findCrossing([...rings, ...loops])) return false;
    // no edges cross, so one point tells whether a hole is still inside the outline and clear of the other holes
    for (let h = 1; h < rings.length; h++) {
      if (!pointInLoop(rings[h][0], rings[0])) return false;
      for (let g = 1; g < rings.length; g++) if (g !== h && pointInLoop(rings[h][0], rings[g])) return false;
    }
  }
  return true;
}

/** Largest share (0..1) of a size for which `fits(share)` holds, found by halving. */
function largestShare(fits) {
  let lo = 0, hi = 1;
  for (let i = 0; i < 14; i++) { const mid = (lo + hi) / 2; if (fits(mid)) lo = mid; else hi = mid; }
  return lo;
}

/**
 * Extrude a 2D shape straight up from z = 0 to z = height.
 * @param {Shape2} shape
 * @param {number} height
 * @param {{ round?: number, roundBottom?: number, taper?: number, seg?: number, rim?: boolean }} o
 *   round        radius of the fillet on the top edge          roundBottom  the same for the bottom edge
 *   taper        how far the outline has moved inward by the top (a draft; negative flares outward)
 *   seg          steps in each fillet (1 = a flat bevel)        rim          draw the line where the top fillet meets the top face
 * Fillets and drafts that are too big for the outline or the height are reduced until they fit.
 */
export function extrude(shape, height, o) {
  o = options(o, 'prism', ['round', 'roundBottom', 'taper', 'seg', 'rim']);
  if (!(shape instanceof Shape2)) throw new Error(`rasm: prism() needs a shape made with k.rect, k.rrect, k.circle, k.poly, k.path ..., got ${show(shape)}.`);
  positive(height, 'prism height');
  checkShape(shape, 'this prism');
  const seg = whole(o.seg ?? 4, 'prism seg (steps in a fillet)', 1);
  let rt = Math.min(notNegative(o.round ?? 0, 'prism round'), height / 2);
  let rb = Math.min(notNegative(o.roundBottom ?? 0, 'prism roundBottom'), height / 2);
  let taper = finite(o.taper ?? 0, 'prism taper');
  const loops = shape.loops;

  // shrink a draft, then the fillets, until every ring is a sound outline
  const range = (prof) => [Math.min(...prof.map((p) => p[0])), Math.max(...prof.map((p) => p[0]))];
  const extent = Math.hypot(shape.bounds().w, shape.bounds().h, height);
  const fit = (amounts) => insetsFit(loops, amounts, extent);
  if (taper !== 0 && !fit([taper])) taper *= 0.9 * largestShare((s) => fit([taper * s]));
  if ((rt > 0 || rb > 0) && !fit(range(sideProfile(height, rt, rb, taper, seg)))) {
    const s = 0.96 * largestShare((k) => fit(range(sideProfile(height, rt * k, rb * k, taper, seg))));
    rt *= s; rb *= s;
  }
  const prof = sideProfile(height, rt, rb, taper, seg);
  const plain = prof.every((p) => p[0] === 0);

  const pos = [], idx = [], rims = [];
  const topRings = [], botRings = [], bases = [];
  const size = Math.hypot(shape.bounds().w, shape.bounds().h, height);
  for (const loop of loops) {
    const n = loop.length;
    const base = pos.length / 3;
    bases.push(base);
    prof.forEach(([inset, z], j) => {
      const ring = inset === 0 ? loop : insetLoopMerging(loop, inset).points;
      for (let i = 0; i < n; i++) pos.push(ring[i][0], ring[i][1], z);
      if (j === 0) botRings.push(ring);
      if (j === prof.length - 1) {
        topRings.push(ring);
        if (rt > 0 && seg >= 2 && o.rim !== false) {
          const { pts } = distinct(ring, defaultWeld(size));     // points the mesh will weld are one point of the rim too
          // a top face that has shrunk to a dot (a fillet as big as the outline allows) gets no rim
          if (pts.length >= 3 && loopLength(pts) > 0.08 * loopLength(loop)) rims.push(pts.map(([x, y]) => [x, y, z]));
        }
      }
    });
    for (let j = 0; j + 1 < prof.length; j++) {
      for (let i = 0; i < n; i++) {
        const a = base + j * n + i, b = base + j * n + ((i + 1) % n), c = base + (j + 1) * n + ((i + 1) % n), d = base + (j + 1) * n + i;
        idx.push(a, b, c, a, c, d);
      }
    }
  }
  // caps reuse the vertices of the first and last ring
  const at = (flatIndex, j) => {
    let l = 0, i = flatIndex;
    while (i >= loops[l].length) { i -= loops[l].length; l++; }
    return bases[l] + j * loops[l].length + i;
  };
  const span = spanOf(pos);
  const top = capFaces(topRings, span);
  const bottom = plain ? top : capFaces(botRings, span);
  for (const [a, b, c] of top) idx.push(at(a, prof.length - 1), at(b, prof.length - 1), at(c, prof.length - 1));
  for (const [a, b, c] of bottom) idx.push(at(a, 0), at(c, 0), at(b, 0));
  const geo = geoOf(pos, idx, rims);
  return plain ? geo : cleanGeo(geo);
}

// ---------------------------------------------------------------- lathe and the round solids

/**
 * Revolve a profile around the z axis.
 * @param {number[][]} profile  [[radius, z], ...] in order along the outline, either way round.
 *   Ends that do not touch the axis are capped flat.
 * @param {{ seg?: number, cap?: boolean, closed?: boolean, angle?: number }} o
 *   closed  the profile is a loop that never touches the axis (a ring section)
 *   cap     false leaves open ends open (a shell)
 *   angle   degrees to turn through, starting on the +x axis and going counter-clockwise (negative: clockwise).
 *           Less than a full turn gives a slice with two flat cut faces.
 */
export function lathe(profile, o) {
  o = options(o, 'lathe', ['seg', 'cap', 'closed', 'angle']);
  if (!Array.isArray(profile) || profile.length < 2) throw new Error(`rasm: lathe() needs at least 2 profile points [radius, z], got ${show(profile)}.`);
  const seg = whole(o.seg ?? 48, 'lathe seg', 3);
  const angle = o.angle ?? 360;
  if (typeof angle !== 'number' || !Number.isFinite(angle) || angle === 0) throw new Error(`rasm: lathe angle must be a number of degrees other than 0 (360 is a full turn), got ${show(angle)}.`);
  const full = Math.abs(angle) >= 360;
  const closed = !!o.closed;
  let scale = 0;
  let pts = profile.map((p, i) => {
    if (!Array.isArray(p) || p.length < 2) throw new Error(`rasm: lathe profile point ${i} must be [radius, z], got ${show(p)}.`);
    scale = Math.max(scale, Math.abs(notNegative(p[0], 'lathe radius')), Math.abs(finite(p[1], 'lathe z')));
    return [p[0], p[1]];
  });
  const eps = 1e-9 * (scale || 1);
  pts = pts.map(([r, z]) => [r <= eps ? 0 : r, z]);
  const where = (p) => `[${p.map((v) => Math.round(v * 1000) / 1000).join(', ')}]`;
  {
    const a = pts[0], b = pts[pts.length - 1];
    if (!closed && pts.length > 2 && a[0] > 0 && Math.hypot(a[0] - b[0], a[1] - b[1]) <= eps) throw new Error(`rasm: the lathe profile ends where it starts (${where(a)}), so it is a closed loop: pass { closed: true } and leave out the repeated point.`);
  }
  const capped = closed || o.cap !== false;
  if (!closed && capped) {
    if (pts[0][0] > 0) pts.unshift([0, pts[0][1]]);
    if (pts[pts.length - 1][0] > 0) pts.push([0, pts[pts.length - 1][1]]);
  }
  // drop repeated points; of a run of points on the axis keep only the ones next to a point off it
  pts = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > eps);
  if (closed && pts.length > 1 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= eps) pts.pop();
  const m0 = pts.length;
  pts = pts.filter((p, i) => p[0] > 0 || (closed ? pts[(i + m0 - 1) % m0][0] > 0 || pts[(i + 1) % m0][0] > 0 : (i > 0 && pts[i - 1][0] > 0) || (i + 1 < m0 && pts[i + 1][0] > 0)));
  if (pts.length < 2 || pts.every((p) => p[0] === 0)) throw new Error('rasm: lathe() got a profile that lies on the axis, so there is nothing to revolve. Give at least one point a radius greater than 0.');
  if (closed && pts.length < 3) throw new Error(`rasm: a closed lathe profile (a ring section) needs at least 3 different points [radius, z], got ${pts.length}.`);
  // The profile (closed through the axis when it is capped) is the section of the solid: it must not cross or
  // touch itself. Touching on the axis is allowed: two solids that meet in a point there.
  const shell = !closed && !capped;
  const hit = findCrossing([pts], shell);
  if (hit) throw new Error(`rasm: the lathe profile crosses itself near [radius, z] = ${where(hit.at)}. List the points in order along the outline, and keep an inner wall clear of the outer one.`);
  if (!shell && Math.abs(signedArea(pts)) <= 1e-9 * scale * scale) throw new Error('rasm: the lathe profile has no thickness: closed through the axis it encloses no area (all its points are at one height, or on one line). Give it some height, or pass { cap: false } for a thin shell.');
  const touch = findTouch([pts], touchTol([pts]), { open: shell, skip: (p) => p[0] === 0 });
  if (touch) {
    // an end that is off the axis is capped by a flat disc to the axis, which may run over the rest of the profile
    const capHint = !closed && capped ? ' Ends off the axis are capped flat to the axis; if the profile is a ring section that should not reach the axis, list it as a loop and pass { closed: true }.' : '';
    throw new Error(`rasm: the lathe profile touches itself near [radius, z] = ${where(touch.at)}: a point lies on another part of the outline, or it runs back along itself. Keep the walls apart.${capHint}`);
  }

  // faces point outward when the profile, closed through the axis, runs counter-clockwise in the (radius, z) plane
  let turn = signedArea(pts);
  if (Math.abs(turn) < 1e-12 * scale * scale) turn = pts[pts.length - 1][1] - pts[0][1] || 1;
  const steps = full ? seg : Math.max(1, Math.ceil((seg * Math.abs(angle)) / 360));
  const cols = full ? seg : steps + 1;
  const sweep = (full ? TAU : Math.abs(angle) * DEG) * (angle < 0 ? -1 : 1);
  const outward = turn > 0 === angle > 0;

  const pos = [], idx = [], first = [];
  for (const [r, z] of pts) {
    first.push(pos.length / 3);
    if (r === 0) { pos.push(0, 0, z); continue; }
    for (let i = 0; i < cols; i++) { const a = (i / steps) * sweep; pos.push(Math.cos(a) * r, Math.sin(a) * r, z); }
  }
  const vid = (k, i) => (pts[k][0] === 0 ? first[k] : first[k] + (full ? i % seg : i));
  const tri = (a, b, c) => (outward ? idx.push(a, b, c) : idx.push(a, c, b));
  const spans = closed ? pts.length : pts.length - 1;
  for (let k = 0; k < spans; k++) {
    const k2 = (k + 1) % pts.length;
    const low = pts[k][0] === 0, high = pts[k2][0] === 0;
    if (low && high) continue;
    for (let i = 0; i < steps; i++) {
      const a = vid(k, i), b = vid(k, i + 1), c = vid(k2, i + 1), d = vid(k2, i);
      if (low) tri(a, c, d); else if (high) tri(a, b, c); else { tri(a, b, c); tri(a, c, d); }
    }
  }
  if (!full && capped) {
    // the two cut faces: the profile polygon itself, at the first and the last angle
    for (const [a, b, c] of triangulate([pts], spanOf(pos))) {
      const ccwFacesBack = angle > 0;                    // counter-clockwise in (radius, z) faces against the turn
      if (ccwFacesBack) { idx.push(vid(a, 0), vid(b, 0), vid(c, 0)); idx.push(vid(a, steps), vid(c, steps), vid(b, steps)); }
      else { idx.push(vid(a, 0), vid(c, 0), vid(b, 0)); idx.push(vid(a, steps), vid(b, steps), vid(c, steps)); }
    }
  }
  return geoOf(pos, idx);
}

export function sphere(r, o) {
  let seg = typeof o === 'number' ? o : options(o, 'sphere', ['seg']).seg ?? 48;
  positive(r, 'sphere radius'); seg = whole(seg, 'sphere seg', 3);
  const n = Math.max(8, Math.round(seg / 2));
  const prof = [];
  for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI; prof.push([i === 0 || i === n ? 0 : r * Math.sin(a), r - r * Math.cos(a)]); }
  return lathe(prof, { seg, cap: false });
}

/** Half a sphere, flat side down. */
export function dome(r, o) {
  let seg = typeof o === 'number' ? o : options(o, 'dome', ['seg']).seg ?? 48;
  positive(r, 'dome radius'); seg = whole(seg, 'dome seg', 3);
  const n = Math.max(6, Math.round(seg / 4));
  const prof = [];
  for (let i = 0; i <= n; i++) { const a = (i / n) * (Math.PI / 2); prof.push([i === n ? 0 : r * Math.cos(a), r * Math.sin(a)]); }
  return lathe(prof, { seg });
}

/** A cone, or a cut cone when r2 > 0. `sides` makes a pyramid with that many flat faces. */
export function cone(r, height, o) {
  let { r2 = 0, seg = 48, sides = 0 } = options(o, 'cone', ['r2', 'seg', 'sides']);
  positive(height, 'cone height');
  notNegative(r, 'cone radius'); notNegative(r2, 'cone radius r2');
  if (!(r > 0 || r2 > 0)) throw new Error('rasm: a cone needs a radius greater than 0.');
  if (sides) sides = whole(sides, 'pyramid sides', 3);
  return lathe([[r, 0], [r2, height]], { seg: sides || seg });
}

/** A ring lying flat on the ground. R: centre of the tube from the axis; r: tube radius. */
export function torus(R, r, o) {
  let { seg = 64, tube = 20 } = options(o, 'torus', ['seg', 'tube']);
  positive(R, 'torus radius'); positive(r, 'torus tube radius'); tube = whole(tube, 'torus tube segments', 3);
  if (r >= R) throw new Error(`rasm: torus tube radius (${r}) must be smaller than the ring radius (${R}), or the ring has no hole. For a ball use sphere().`);
  const prof = [];
  for (let i = 0; i < tube; i++) { const a = (i / tube) * TAU; prof.push([R + r * Math.cos(a), r + r * Math.sin(a)]); }
  return lathe(prof, { seg, closed: true });
}

/** A cylinder with round ends, standing up. `height` is the full height including both ends (at least 2 r). */
export function capsule(r, height, o) {
  let seg = typeof o === 'number' ? o : options(o, 'capsule', ['seg']).seg ?? 40;
  positive(r, 'capsule radius'); positive(height, 'capsule height'); seg = whole(seg, 'capsule seg', 3);
  const h = Math.max(height, 2 * r);
  const n = Math.max(5, Math.round(seg / 4));
  const prof = [];
  for (let i = 0; i <= n; i++) { const a = (i / n) * (Math.PI / 2); prof.push([i === 0 ? 0 : r * Math.sin(a), r - r * Math.cos(a)]); }
  for (let i = 0; i <= n; i++) { const a = (i / n) * (Math.PI / 2); prof.push([i === n ? 0 : r * Math.cos(a), h - r + r * Math.sin(a)]); }
  return lathe(prof, { seg, cap: false });
}

/** A ramp: w along x, d along y, rising from 0 at the front (-y) to `height` at the back (+y). */
export function wedge(w, d, height) {
  positive(w, 'wedge width'); positive(d, 'wedge depth'); positive(height, 'wedge height');
  const x = w / 2, y = d / 2;
  const pos = [-x, -y, 0, x, -y, 0, x, y, 0, -x, y, 0, x, y, height, -x, y, height];
  const idx = [0, 2, 1, 0, 3, 2, 0, 1, 4, 0, 4, 5, 3, 5, 4, 3, 4, 2, 0, 5, 3, 1, 2, 4];
  return geoOf(pos, idx);
}

/**
 * A box with every edge and corner rounded with radius r (a true 3D fillet). w along x, d along y, h along z.
 * r is clamped to half the smallest side; when it reaches that, the box becomes a capsule or a ball.
 * @param {{ seg?: number, rims?: 'all' | 'top' | false }} o  seg: steps in a quarter round;
 *   rims: which flat faces get their outline drawn (the line where the rounding starts). Default 'all'.
 */
export function rbox(w, d, h, r, o) {
  o = options(o, 'rbox', ['seg', 'rims']);
  positive(w, 'rbox width'); positive(d, 'rbox depth'); positive(h, 'rbox height'); positive(r, 'rbox radius');
  const seg = whole(o.seg ?? 6, 'rbox seg', 1);
  r = Math.min(r, w / 2, d / 2, h / 2);
  const hx = w / 2 - r, hy = d / 2 - r;
  const per = 4 * (seg + 1);
  const pos = [], idx = [];
  const levels = [];                                       // [radius of the corner arc, z]
  for (let j = 0; j <= seg; j++) { const a = ((j / seg) - 1) * (Math.PI / 2); levels.push([j === 0 ? 0 : r * Math.cos(a), r + r * Math.sin(a)]); }
  for (let j = 0; j <= seg; j++) { const a = (j / seg) * (Math.PI / 2); levels.push([j === seg ? 0 : r * Math.cos(a), h - r + r * Math.sin(a)]); }
  for (const [rho, z] of levels) {
    for (let q = 0; q < 4; q++) {
      const cx = q === 0 || q === 3 ? hx : -hx, cy = q < 2 ? hy : -hy;
      for (let i = 0; i <= seg; i++) { const a = (q + i / seg) * (Math.PI / 2); pos.push(cx + rho * Math.cos(a), cy + rho * Math.sin(a), z); }
    }
  }
  for (let j = 0; j + 1 < levels.length; j++) {
    for (let i = 0; i < per; i++) {
      const a = j * per + i, b = j * per + ((i + 1) % per), c = (j + 1) * per + ((i + 1) % per), e = (j + 1) * per + i;
      idx.push(a, b, c, a, c, e);
    }
  }
  const corner = (j, q) => j * per + q * (seg + 1);
  const topJ = levels.length - 1;
  idx.push(corner(topJ, 0), corner(topJ, 1), corner(topJ, 2), corner(topJ, 0), corner(topJ, 2), corner(topJ, 3));
  idx.push(corner(0, 0), corner(0, 2), corner(0, 1), corner(0, 0), corner(0, 3), corner(0, 2));
  const rims = [];
  const want = o.rims ?? 'all';
  if (want !== false && want !== 'none') {
    const hz0 = r, hz1 = h - r, flatX = hx > 1e-9, flatY = hy > 1e-9, flatZ = hz1 - hz0 > 1e-9;
    if (flatX && flatY) rims.push([[hx, hy, h], [-hx, hy, h], [-hx, -hy, h], [hx, -hy, h]]);
    if (want === 'all') {
      if (flatX && flatY) rims.push([[hx, hy, 0], [hx, -hy, 0], [-hx, -hy, 0], [-hx, hy, 0]]);
      if (flatX && flatZ) for (const y of [-d / 2, d / 2]) rims.push([[-hx, y, hz0], [hx, y, hz0], [hx, y, hz1], [-hx, y, hz1]]);
      if (flatY && flatZ) for (const x of [-w / 2, w / 2]) rims.push([[x, -hy, hz0], [x, hy, hz0], [x, hy, hz1], [x, -hy, hz1]]);
    }
  }
  return cleanGeo(geoOf(pos, idx, rims));
}

// ---------------------------------------------------------------- 3D paths

/** Check a list of 3D points and copy it, dropping points that repeat the one before. [x, y] means z = 0. */
function cleanPath(points, closed, who) {
  if (!Array.isArray(points) || points.length < 2) throw new Error(`rasm: ${who} needs a path of at least 2 points [x, y, z], got ${show(points)}.`);
  const out = [];
  let size = 0;
  points.forEach((p, i) => {
    if (!Array.isArray(p) || p.length < 2) throw new Error(`rasm: path point ${i} must be [x, y, z], got ${show(p)}.`);
    const q = [finite(p[0], 'path coordinate'), finite(p[1], 'path coordinate'), finite(p[2] ?? 0, 'path coordinate')];
    size = Math.max(size, Math.abs(q[0]), Math.abs(q[1]), Math.abs(q[2]));
    out.push(q);
  });
  const eps = 1e-9 * (size || 1);
  const kept = out.filter((p, i) => i === 0 || len(sub(p, out[i - 1])) > eps);
  if (closed && kept.length > 1 && len(sub(kept[0], kept[kept.length - 1])) <= eps) kept.pop();
  if (kept.length < 2) throw new Error(`rasm: every point of the path is in the same place; ${who} needs at least 2 different points.`);
  if (closed && kept.length < 3) throw new Error(`rasm: a closed path needs at least 3 different points, got ${kept.length}.`);
  return kept;
}

// smoothPath adds samples until the path turns less than this at each one: the same turn as one side of a
// 48-sided circle, so a bent tube is as round along its length as a cylinder is around
const TURN_LIMIT = 7.6 * DEG;

/**
 * A smooth curve through 3D points (centripetal Catmull-Rom). Samples are added only where the curve bends:
 * straight runs and finely sampled curves come back unchanged, and a sharp corner gets more samples the
 * closer to the corner they are. `steps` caps the pieces between two of the given points.
 */
export function smoothPath(points, o) {
  let { closed = false, steps = 10 } = options(o, 'smooth', ['closed', 'steps']);
  const P = cleanPath(points, closed, 'a smooth path');
  steps = whole(steps, 'steps', 1);
  const n = P.length;
  if (n < 3) return P;
  const get = (i) => (closed ? P[((i % n) + n) % n] : P[Math.max(0, Math.min(n - 1, i))]);
  const knot = (a, b) => Math.sqrt(len(sub(a, b))) || 1e-6;
  const spans = closed ? n : n - 1;
  // the curve on span i (from point i to point i + 1) at s = 0..1
  const at = (i, s) => {
    const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
    const t0 = 0, t1 = t0 + knot(p0, p1), t2 = t1 + knot(p1, p2), t3 = t2 + knot(p2, p3);
    const t = t1 + (t2 - t1) * s;
    const pt = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      const A1 = ((t1 - t) / (t1 - t0)) * p0[c] + ((t - t0) / (t1 - t0)) * p1[c];
      const A2 = ((t2 - t) / (t2 - t1)) * p1[c] + ((t - t1) / (t2 - t1)) * p2[c];
      const A3 = ((t3 - t) / (t3 - t2)) * p2[c] + ((t - t2) / (t3 - t2)) * p3[c];
      const B1 = ((t2 - t) / (t2 - t0)) * A1 + ((t - t0) / (t2 - t0)) * A2;
      const B2 = ((t3 - t) / (t3 - t1)) * A2 + ((t - t1) / (t3 - t1)) * A3;
      pt[c] = ((t2 - t) / (t2 - t1)) * B1 + ((t - t1) / (t2 - t1)) * B2;
    }
    return pt;
  };
  // each span starts as one piece; a piece is halved while the path still turns too much at either of its ends
  let cuts = Array.from({ length: spans }, () => [0]);       // where the pieces of each span start (s values)
  for (let pass = 0; pass < 8; pass++) {
    const list = [];
    cuts.forEach((ss, i) => ss.forEach((sv, k) => list.push({ i, k, p: sv === 0 ? P[i] : at(i, sv) })));
    if (!closed) list.push({ i: -1, k: 0, p: P[n - 1] });
    const m = list.length;
    const split = cuts.map(() => new Set());
    let any = false;
    for (let j = 0; j < m; j++) {
      if (!closed && (j === 0 || j === m - 1)) continue;
      const a = list[(j + m - 1) % m], b = list[j], c = list[(j + 1) % m];
      const u = sub(b.p, a.p), v = sub(c.p, b.p);
      if (Math.atan2(len(cross(u, v)), dot(u, v)) <= TURN_LIMIT) continue;
      for (const piece of [a, b]) if (cuts[piece.i].length < steps) { split[piece.i].add(piece.k); any = true; }
    }
    if (!any) break;
    cuts = cuts.map((ss, i) => {
      const out = [];
      ss.forEach((sv, k) => {
        out.push(sv);
        if (split[i].has(k) && out.length + (ss.length - k - 1) < steps) out.push((sv + (k + 1 < ss.length ? ss[k + 1] : 1)) / 2);
      });
      return out;
    });
  }
  const out = [];
  cuts.forEach((ss, i) => ss.forEach((sv) => out.push(sv === 0 ? [...P[i]] : at(i, sv))));
  if (!closed) out.push([...P[n - 1]]);
  return out;
}

const PLANES = {
  xy: (a, b) => [a, b, 0],
  xz: (a, b) => [a, 0, b],
  yz: (a, b) => [0, a, b],
};
const planeOf = (plane, who) => {
  const f = PLANES[plane ?? 'xy'];
  if (!f) throw new Error(`rasm: ${who} plane must be 'xy' (flat on the ground), 'xz' (upright, facing front) or 'yz' (upright, facing right), got ${show(plane)}.`);
  return f;
};
const origin = (at, who) => {
  if (at === undefined) return [0, 0, 0];
  if (!Array.isArray(at) || at.length < 2) throw new Error(`rasm: ${who} \`at\` must be a point [x, y, z], got ${show(at)}.`);
  return [finite(at[0], `${who} at x`), finite(at[1], `${who} at y`), finite(at[2] ?? 0, `${who} at z`)];
};

/**
 * Points along a circular arc of radius r from angle a0 to a1 (degrees, counter-clockwise in its plane).
 * r may be [rx, ry] for an elliptical arc.
 * @param {{ plane?: 'xy'|'xz'|'yz', at?: number[], seg?: number }} o  at: centre; seg: steps in a full turn
 */
export function arc(r, a0, a1, o) {
  o = options(o, 'arc', ['plane', 'at', 'seg']);
  const [rx, ry] = Array.isArray(r) ? r : [r, r];
  positive(rx, 'arc radius'); positive(ry, 'arc radius'); finite(a0, 'arc start angle'); finite(a1, 'arc end angle');
  if (a0 === a1) throw new Error(`rasm: an arc needs two different angles, got ${a0} twice. For a whole circle use arc(r, 0, 360).`);
  const seg = whole(o.seg ?? 48, 'arc seg', 3);
  const to3 = planeOf(o.plane, 'arc'), c = origin(o.at, 'arc');
  const n = Math.max(1, Math.ceil((seg * Math.abs(a1 - a0)) / 360));
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = (a0 + ((a1 - a0) * i) / n) * DEG;
    const p = to3(Math.cos(a) * rx, Math.sin(a) * ry);
    return [p[0] + c[0], p[1] + c[1], p[2] + c[2]];
  });
}

/**
 * Points along a helix around the vertical axis: radius r, rising `pitch` per turn, for `turns` turns
 * (negative turns wind clockwise). It starts at [r, 0, 0] unless `start` (degrees) or `at` say otherwise.
 * @param {{ r2?: number, seg?: number, start?: number, at?: number[] }} o
 *   r2: radius at the end (a cone-shaped spring; with pitch 0, a flat spiral); seg: steps per turn
 */
export function helix(r, pitch, turns, o) {
  o = options(o, 'helix', ['r2', 'seg', 'start', 'at']);
  notNegative(r, 'helix radius'); finite(pitch, 'helix pitch'); finite(turns, 'helix turns');
  const r2 = notNegative(o.r2 ?? r, 'helix end radius r2');
  if (turns === 0) throw new Error('rasm: a helix needs a number of turns other than 0.');
  if (!(r > 0 || r2 > 0)) throw new Error('rasm: a helix needs a radius greater than 0.');
  if (pitch === 0 && r2 === r) throw new Error('rasm: a helix with pitch 0 and one radius is a circle drawn over itself. Give it a pitch, or an end radius r2 for a flat spiral.');
  const seg = whole(o.seg ?? 48, 'helix seg', 3), start = finite(o.start ?? 0, 'helix start angle') * DEG, c = origin(o.at, 'helix');
  const n = Math.max(1, Math.ceil(seg * Math.abs(turns)));
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n, a = start + t * turns * TAU, rad = r + (r2 - r) * t;
    return [c[0] + Math.cos(a) * rad, c[1] + Math.sin(a) * rad, c[2] + pitch * Math.abs(turns) * t];
  });
}

/**
 * Points along one Bezier curve. 3 control points make a quadratic (a parabola), 4 a cubic, and so on.
 * The curve starts at the first control point, ends at the last, and is pulled toward the ones between.
 */
export function bezier(controls, o) {
  o = options(o, 'bezier', ['seg']);
  const C = cleanPath(controls, false, 'bezier()');
  const seg = whole(o.seg ?? 24, 'bezier seg', 1);
  return Array.from({ length: seg + 1 }, (_, i) => {
    const t = i / seg;
    let pts = C;
    while (pts.length > 1) pts = pts.slice(0, -1).map((p, k) => [p[0] + (pts[k + 1][0] - p[0]) * t, p[1] + (pts[k + 1][1] - p[1]) * t, p[2] + (pts[k + 1][2] - p[2]) * t]);
    return i === 0 ? [...C[0]] : i === seg ? [...C[C.length - 1]] : pts[0];
  });
}

/**
 * A polyline through 3D points with its corners rounded: straight runs joined by arcs of radius `round`
 * (clamped where a run is too short). For bent pipes, handles, wire frames.
 * @param {{ round?: number, seg?: number, closed?: boolean }} o  seg: steps in a quarter turn
 */
export function polyline(points, o) {
  o = options(o, 'polyline', ['round', 'seg', 'closed']);
  const closed = !!o.closed;
  const P = cleanPath(points, closed, 'polyline()');
  const r0 = notNegative(o.round ?? 0, 'polyline round'), seg = whole(o.seg ?? 6, 'polyline seg', 1);
  const n = P.length;
  if (r0 === 0 || n < 3) return P;
  const out = [];
  for (let i = 0; i < n; i++) {
    const c = P[i];
    if (!closed && (i === 0 || i === n - 1)) { out.push([...c]); continue; }
    const iu = (i + n - 1) % n, iv = (i + 1) % n;
    const u = sub(P[iu], c), v = sub(P[iv], c), lu = len(u), lv = len(v);
    const ang = Math.acos(Math.max(-1, Math.min(1, dot(u, v) / (lu * lv))));
    if (!(ang >= 1e-3) || Math.PI - ang < 1e-3) { out.push([...c]); continue; }          // a straight run or a hairpin
    // each run is shared with the corner at its other end, unless that end is a free end of an open path
    const room = Math.min(lu * (!closed && iu === 0 ? 1 : 0.5), lv * (!closed && iv === n - 1 ? 1 : 0.5));
    const t = Math.tan(ang / 2);
    let dist = r0 / t, r = r0;
    if (dist > room) { dist = room; r = dist * t; }
    const un = [u[0] / lu, u[1] / lu, u[2] / lu], vn = [v[0] / lv, v[1] / lv, v[2] / lv];
    const bis = norm([un[0] + vn[0], un[1] + vn[1], un[2] + vn[2]]);
    const centre = [c[0] + bis[0] * (r / Math.sin(ang / 2)), c[1] + bis[1] * (r / Math.sin(ang / 2)), c[2] + bis[2] * (r / Math.sin(ang / 2))];
    const t1 = [c[0] + un[0] * dist, c[1] + un[1] * dist, c[2] + un[2] * dist], t2 = [c[0] + vn[0] * dist, c[1] + vn[1] * dist, c[2] + vn[2] * dist];
    const e1 = norm(sub(t1, centre));
    const e2 = norm(sub(sub(t2, centre), [e1[0] * dot(sub(t2, centre), e1), e1[1] * dot(sub(t2, centre), e1), e1[2] * dot(sub(t2, centre), e1)]));
    const sweep = Math.PI - ang;
    const steps = Math.max(1, Math.round((seg * sweep) / (Math.PI / 2)));
    out.push(t1);
    for (let k = 1; k < steps; k++) {
      const a = (sweep * k) / steps;
      out.push([centre[0] + r * (Math.cos(a) * e1[0] + Math.sin(a) * e2[0]), centre[1] + r * (Math.cos(a) * e1[1] + Math.sin(a) * e2[1]), centre[2] + r * (Math.cos(a) * e1[2] + Math.sin(a) * e2[2])]);
    }
    out.push(t2);
  }
  return cleanPath(out, closed, 'polyline()');
}

/**
 * Points along a cable hanging between a and b: a parabola that dips `sag` below the straight line at its middle
 * (a negative sag arches upward).
 */
export function hang(a, b, sag, o) {
  o = options(o, 'hang', ['seg']);
  const [A, B] = cleanPath([a, b], false, 'hang()');
  finite(sag, 'hang sag');
  const seg = whole(o.seg ?? 24, 'hang seg', 1);
  return Array.from({ length: seg + 1 }, (_, i) => {
    const t = i / seg;
    return [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t - 4 * sag * t * (1 - t)];
  });
}

/**
 * The outline of a 2D shape as a closed loop of 3D points in a plane ('xy' flat, 'xz' upright facing front,
 * 'yz' upright facing right), for tube(..., { closed: true }) and strokes: frames, rails, belts, chains.
 * @param {{ plane?: string, at?: number[], hole?: number }} o  hole: trace that hole (0 is the first) instead of the outline
 */
export function loopPath(shape, o) {
  o = options(o, 'loop', ['plane', 'at', 'hole']);
  if (!(shape instanceof Shape2)) throw new Error(`rasm: loopPath() needs a shape made with k.rect, k.circle, k.poly ..., got ${show(shape)}.`);
  const to3 = planeOf(o.plane, 'loopPath'), c = origin(o.at, 'loopPath');
  let loop = shape.outer;
  if (o.hole !== undefined) {
    loop = shape.holes[o.hole];
    if (!loop) throw new Error(`rasm: loopPath() was asked for hole ${show(o.hole)}, but the shape has ${shape.holes.length} hole${shape.holes.length === 1 ? '' : 's'} (the first is 0).`);
  }
  return loop.map(([x, y]) => { const p = to3(x, y); return [p[0] + c[0], p[1] + c[1], p[2] + c[2]]; });
}

// ---------------------------------------------------------------- sweeps

const SWEEP_OPTIONS = ['closed', 'smooth', 'steps', 'scale', 'twist', 'cap', 'up', 'seg'];   // seg: steps of a round cap

/** Turn `scale` or `twist` (a number, a [start, end] pair or a function of 0..1) into a function of 0..1. */
function along(value, fallback, what) {
  if (value === undefined || value === null) return () => fallback;
  if (typeof value === 'function') return value;
  if (Array.isArray(value) && value.length === 2 && value.every((v) => typeof v === 'number')) return (t) => value[0] + (value[1] - value[0]) * t;
  if (typeof value === 'number') return what === 'twist' ? (t) => value * t : () => value;
  throw new Error(`rasm: ${what} must be a number, a [start, end] pair or a function of the fraction along the path (0..1), got ${show(value)}.`);
}

/**
 * Sweep a 2D shape along a 3D path (absolute coordinates: the result is NOT moved to stand on the ground).
 * The shape is the cross-section seen from the end of the path looking back: its y axis points up (or along
 * `up`), so sweeping along +z gives the same solid as extruding, and a level path matches prism({ axis }).
 * Corners of an unsmoothed path are mitred, so the section keeps its size through a bend.
 * @param {Shape2} shape   the cross-section, centred on the path
 * @param {number[][]} points  [[x, y, z], ...]
 * @param {{ closed?: boolean, smooth?: boolean, steps?: number, up?: number[], cap?: boolean,
 *           scale?: number|number[]|Function, twist?: number|number[]|Function }} o
 *   smooth  false keeps the path as straight runs (default: a smooth curve through the points)
 *   scale   size of the section along the path: a number, [start, end], or (t) => number or [sx, sy], t = 0..1
 *   twist   degrees the section has turned by the end, [start, end], or (t) => degrees
 */
export function sweep(shape, points, o) {
  o = options(o, 'sweep', SWEEP_OPTIONS);
  if (!(shape instanceof Shape2)) throw new Error(`rasm: sweep() needs a shape made with k.rect, k.circle, k.poly ... as its cross-section, got ${show(shape)}.`);
  checkShape(shape, 'this sweep');
  const closed = !!o.closed;
  let path = o.smooth === false ? cleanPath(points, closed, 'a sweep or tube') : smoothPath(cleanPath(points, closed, 'a sweep or tube'), { closed, steps: o.steps ?? 10 });
  const scaleAt = along(o.scale, 1, 'scale'), twistAt = along(o.twist, 0, 'twist');
  let loops = shape.loops;
  if (o.twist !== undefined || typeof o.scale === 'function') {
    // A twist or a changing size needs rings along straight runs too, and a twist warps flat sides, which then
    // need points along them. Both are added so that no piece of the wall turns more than about 12 degrees.
    const lens = path.map((p, i) => (i + 1 < path.length || closed ? len(sub(path[(i + 1) % path.length], p)) : 0));
    const whole_ = lens.reduce((a, b) => a + b, 0);
    let turned = 0, bends = false;
    for (let k = 0; k < 64; k++) {
      const a = twistAt(k / 64), b = twistAt((k + 1) / 64), c = twistAt((k + 0.5) / 64);
      if (Number.isFinite(a) && Number.isFinite(b)) turned += Math.abs(b - a) * DEG;
      if (Number.isFinite(c) && Math.abs(c - (a + b) / 2) > 1e-9) bends = true;
    }
    if (typeof o.scale === 'function') {
      // a size that is not a straight line from start to end needs rings along straight runs. Test against that
      // line, not piece by piece: a kink that falls on a sample (at a half, a quarter ...) has straight pieces
      // either side of it and would pass unseen.
      const flat = (v) => (Array.isArray(v) ? v : [v, v]);
      const s0 = flat(scaleAt(0)), s1 = flat(scaleAt(1));
      for (let k = 1; k < 256 && !bends; k++) {
        for (const t of [k / 256, (k - 0.382) / 256]) {
          const st = flat(scaleAt(t));
          if ([0, 1].some((q) => Math.abs(st[q] - (s0[q] + (s1[q] - s0[q]) * t)) > 1e-9 * (1 + Math.abs(s0[q]) + Math.abs(s1[q])))) bends = true;
        }
      }
    }
    const pieces = Math.max(Math.ceil(turned / (12 * DEG) - 1e-9), bends ? 24 : 1);
    if (pieces > 2000) throw new Error(`rasm: a twist that turns ${Math.round(turned / DEG)} degrees in all needs ${pieces} rings along the path (one per 12 degrees), more than the 2,000 a sweep may have. Use a smaller twist; a drill bit needs only a few turns.`);
    const longest = whole_ / pieces;
    path = path.flatMap((p, i) => {
      const n = Math.max(1, Math.ceil(lens[i] / longest - 1e-9)), q = path[(i + 1) % path.length];
      return Array.from({ length: n }, (_, k) => [p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n, p[2] + ((q[2] - p[2]) * k) / n]);
    });
    if (turned > 0) {
      const widest = (12 * DEG * whole_) / turned;        // a side this long tilts 12 degrees from end to end
      loops = loops.map((loop) => loop.flatMap((p, i) => {
        const q = loop[(i + 1) % loop.length];
        const n = Math.max(1, Math.min(32, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / widest - 1e-9)));
        return Array.from({ length: n }, (_, k) => [p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
      }));
    }
  }
  // cap: 'round' ends the sweep in a half dome: rings past each end, shrinking as a quarter circle
  if (o.cap !== undefined && o.cap !== true && o.cap !== false && o.cap !== 'round' && o.cap !== 'flat') throw new Error(`rasm: sweep cap must be true (flat), false (open) or 'round', got ${show(o.cap)}.`);
  const roundEnds = o.cap === 'round';
  let lead = 0, core = path.length;
  const mul = [];
  if (roundEnds) {
    if (closed) throw new Error("rasm: cap: 'round' is for the two ends of a path, and a closed path has none. Leave cap out.");
    if (loops.length > 1) throw new Error("rasm: cap: 'round' needs a section without holes (a hollow pipe cannot end in a dome). Use cap: true or false.");
    const reach = (t) => { const v = scaleAt(t), sc = Array.isArray(v) ? v : [v, v]; return Math.max(...loops[0].map(([x, y]) => Math.hypot(x * sc[0], y * sc[1]))); };
    const r0 = reach(0), r1 = reach(1);
    const q = Math.max(3, Math.round((o.seg ?? 16) / 4));
    const d0 = norm(sub(path[0], path[1])), d1 = norm(sub(path[path.length - 1], path[path.length - 2]));
    const before = [], after = [];
    for (let k = q; k >= 1; k--) { const a = (k / q) * (Math.PI / 2); before.push([path[0][0] + d0[0] * r0 * Math.sin(a), path[0][1] + d0[1] * r0 * Math.sin(a), path[0][2] + d0[2] * r0 * Math.sin(a)]); mul.push(Math.cos(a)); }
    for (let i = 0; i < core; i++) mul.push(1);
    for (let k = 1; k <= q; k++) { const a = (k / q) * (Math.PI / 2), e = path[path.length - 1]; after.push([e[0] + d1[0] * r1 * Math.sin(a), e[1] + d1[1] * r1 * Math.sin(a), e[2] + d1[2] * r1 * Math.sin(a)]); mul.push(Math.cos(a)); }
    lead = q;
    path = [...before, ...path, ...after];
  }
  const m = path.length;
  const nseg = closed ? m : m - 1;
  const dirs = [];
  for (let j = 0; j < nseg; j++) dirs.push(norm(sub(path[(j + 1) % m], path[j])));

  // one frame per run, carried from run to run by the smallest rotation that turns one direction into the next
  const carry = (N, a, b) => {
    const axis = cross(a, b), s = len(axis);
    if (s < 1e-12) return N;
    const moved = spin(N, [axis[0] / s, axis[1] / s, axis[2] / s], dot(a, b), s);
    const off = dot(moved, b);
    return norm([moved[0] - b[0] * off, moved[1] - b[1] * off, moved[2] - b[2] * off]);
  };
  let seed = o.up;
  if (seed !== undefined) {
    if (!Array.isArray(seed) || seed.length !== 3 || !seed.every(Number.isFinite) || len(seed) === 0) throw new Error(`rasm: sweep \`up\` must be a direction [x, y, z], got ${show(seed)}.`);
    if (len(cross(seed, dirs[0])) < 1e-6 * len(seed)) seed = undefined;      // up along the path says nothing
  }
  if (seed === undefined) seed = Math.abs(dirs[0][2]) < 0.9 ? [0, 0, 1] : [0, 1, 0];
  const ups = [norm(sub(seed, [dirs[0][0] * dot(seed, dirs[0]), dirs[0][1] * dot(seed, dirs[0]), dirs[0][2] * dot(seed, dirs[0])]))];
  for (let j = 1; j < nseg; j++) ups.push(carry(ups[j - 1], dirs[j - 1], dirs[j]));
  if (closed) {
    // going once round leaves the frame turned by some angle; spread that evenly so the seam does not pinch
    const back = carry(ups[nseg - 1], dirs[nseg - 1], dirs[0]);
    const phi = Math.atan2(dot(cross(ups[0], back), dirs[0]), dot(ups[0], back));
    for (let j = 1; j < nseg; j++) { const a = (-phi * j) / nseg; ups[j] = spin(ups[j], dirs[j], Math.cos(a), Math.sin(a)); }
  }

  // fraction of the way along at each path point
  const frac = [0];
  for (let j = 0; j < nseg; j++) frac.push(frac[j] + len(sub(path[(j + 1) % m], path[j])));
  const total = frac[nseg];
  // the ends of the given path are 0 and 1 (round ends lie past them)
  const f0 = frac[lead], f1 = frac[lead + core - 1];
  let anySize = false, pointed = false;
  const sections = [];
  for (let i = 0; i < m; i++) {
    const t = roundEnds ? Math.min(1, Math.max(0, (frac[i] - f0) / (f1 - f0))) : frac[i] / total;
    let s = scaleAt(t);
    s = Array.isArray(s) ? s : [s, s];
    if (roundEnds && s.length === 2) s = [s[0] * mul[i], s[1] * mul[i]];
    if (roundEnds && mul[i] < 1e-9) s = [0, 0];
    if (s.length !== 2 || !s.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)) throw new Error(`rasm: sweep scale must give a number of 0 or more (or [sx, sy]) all along the path; at ${Math.round(t * 100)}% it gave ${show(scaleAt(t))}.`);
    if (s[0] > 0 && s[1] > 0) anySize = true; else pointed = true;
    const tw = twistAt(t);
    if (typeof tw !== 'number' || !Number.isFinite(tw)) throw new Error(`rasm: sweep twist must give a number of degrees all along the path; at ${Math.round(t * 100)}% it gave ${show(tw)}.`);
    sections.push({ sx: s[0], sy: s[1], c: Math.cos(tw * DEG), s: Math.sin(tw * DEG) });
  }
  if (!anySize) throw new Error('rasm: sweep scale is 0 all along the path, which leaves nothing. Use a scale greater than 0 for at least part of it.');

  // A closed path with a twist: the last ring meets the first turned by the whole twist. That closes only if
  // the section looks the same turned by it (any multiple of 360; 90 for a square ...), and then each point
  // meets the one it has turned onto.
  let seamShift = null;
  if (closed && o.twist !== undefined) {
    const T = twistAt(1) - twistAt(0);
    const c = Math.cos(T * DEG), sn = Math.sin(T * DEG);
    const tol = 1e-6 * Math.max(...loops.flat().map((p) => Math.hypot(p[0], p[1])));
    seamShift = loops.map((loop) => {
      const n = loop.length;
      const turned = loop.map(([x, y]) => [x * c - y * sn, x * sn + y * c]);
      for (let shift = 0; shift < n; shift++) {
        if (turned.every((q, i) => Math.hypot(q[0] - loop[(i + shift) % n][0], q[1] - loop[(i + shift) % n][1]) <= tol)) return shift;
      }
      return -1;
    });
    if (seamShift.includes(-1)) throw new Error(`rasm: a closed sweep with a twist of ${Math.round(T * 1000) / 1000} degrees would crack where its ends meet: the section does not look the same turned by that much. Use a twist that is a whole number of turns (360, 720 ...), or one the section repeats at (90 for a square, 180 for a rectangle centred on the path).`);
  }
  const pos = [], idx = [], bases = [];
  for (const [li, loop] of loops.entries()) {
    const n = loop.length;
    bases.push(pos.length / 3);
    const base = pos.length / 3;
    for (let i = 0; i < m; i++) {
      // the section is laid out in the frame of the run that arrives here, then slid along that run onto the
      // plane that halves the bend (a mitre)
      const fin = closed ? (i + nseg - 1) % nseg : i - 1, fout = closed || i < nseg ? i % nseg : -1;
      const f = fin >= 0 ? fin : fout;
      const d = dirs[f], Y = ups[f], X = cross(Y, d);
      let T = null, c = 1;
      if (fin >= 0 && fout >= 0) { T = norm([d[0] + dirs[fout][0], d[1] + dirs[fout][1], d[2] + dirs[fout][2]]); c = Math.max(dot(d, T), 0.25); }
      const sec = sections[i];
      for (const [px, py] of loop) {
        const qx = px * sec.sx, qy = py * sec.sy;          // scale the shape in its own axes, then turn it
        const x = qx * sec.c - qy * sec.s, y = qx * sec.s + qy * sec.c;
        const v = [X[0] * x + Y[0] * y, X[1] * x + Y[1] * y, X[2] * x + Y[2] * y];
        const slide = T ? -dot(v, T) / c : 0;
        pos.push(path[i][0] + v[0] + d[0] * slide, path[i][1] + v[1] + d[1] * slide, path[i][2] + v[2] + d[2] * slide);
      }
    }
    for (let j = 0; j < nseg; j++) {
      const j2 = (j + 1) % m, sh = j2 === 0 && seamShift ? seamShift[li] : 0;
      for (let i = 0; i < n; i++) {
        quad(pos, idx, base + j * n + i, base + j * n + ((i + 1) % n), base + j2 * n + ((i + 1 + sh) % n), base + j2 * n + ((i + sh) % n));
      }
    }
  }
  if (!closed && o.cap !== false && !roundEnds) {
    const tris = triangulate(loops, spanOf(pos));
    const at = (flatIndex, j) => {
      let l = 0, i = flatIndex;
      while (i >= loops[l].length) { i -= loops[l].length; l++; }
      return bases[l] + j * loops[l].length + i;
    };
    for (const [a, b, c] of tris) { idx.push(at(a, 0), at(c, 0), at(b, 0)); idx.push(at(a, m - 1), at(b, m - 1), at(c, m - 1)); }
  }
  const geo = geoOf(pos, idx);
  return pointed ? cleanGeo(geo) : geo;
}

/** A round tube along a 3D path. `r` is its radius; options as for sweep(), plus seg: sides of the tube. */
export function tube(points, r, o) {
  const { seg = 16, ...rest } = options(o, 'tube', ['seg', ...SWEEP_OPTIONS.filter((k) => k !== 'up')]);
  positive(r, 'tube radius');
  return sweep(circle(r, seg), points, { ...rest, seg });
}

// ---------------------------------------------------------------- loft

/**
 * Blend through cross-sections stacked along z: bottles, hulls, vases, anything whose section changes shape.
 * @param {{ shape: Shape2, z: number, scale?: number|number[], rotate?: number, at?: number[] }[]} sections
 *   Each section is a shape at a height. scale (a number or [sx, sy]; 0 makes a point), rotate (degrees) and
 *   at ([x, y]) place it. Sections are joined in order of z.
 * @param {{ smooth?: boolean, steps?: number, cap?: boolean }} o
 *   smooth  curve the walls through the sections instead of joining them with straight walls
 *   steps   pieces between two sections: exactly this many when smooth (default 6 to 12), at most this many
 *           otherwise (default: 1 where the outline keeps its shape, up to 8 where it changes or turns)
 *   cap     false leaves the ends open
 * Each outline is walked from the point straight to the right of its centre (+x in its own frame, before
 * rotate), and points the same fraction of the way round are joined, so corners of every section stay sharp.
 */
export function loft(sections, o) {
  o = options(o, 'loft', ['smooth', 'steps', 'cap']);
  if (!Array.isArray(sections) || sections.length < 2) throw new Error(`rasm: loft() needs at least 2 sections [{ shape, z }, ...], got ${show(sections)}.`);
  const secs = sections.map((s, i) => {
    if (!s || !(s.shape instanceof Shape2)) throw new Error(`rasm: loft section ${i} needs a shape: { shape: k.circle(1), z: 0 }, got ${show(s)}.`);
    if (s.shape.holes.length) throw new Error(`rasm: loft section ${i} has a hole. Loft sections must be solid outlines; for a hollow form, loft the outside and draw the opening with k.outline.`);
    checkShape(s.shape, `loft section ${i}`);
    const z = finite(s.z, `loft section ${i} z`);
    const sc = Array.isArray(s.scale) ? s.scale : [s.scale ?? 1, s.scale ?? 1];
    if (sc.length !== 2) throw new Error(`rasm: loft section ${i} scale must be a number or [sx, sy], got ${show(s.scale)}.`);
    const sx = notNegative(sc[0], `loft section ${i} scale`), sy = notNegative(sc[1], `loft section ${i} scale`);
    if ((sx === 0) !== (sy === 0)) throw new Error(`rasm: loft section ${i} scale is 0 in one direction only, which would flatten it to a line. Use 0 for both (a point) or keep both above 0.`);
    const rot = finite(s.rotate ?? 0, `loft section ${i} rotate`) * DEG;
    const at = s.at === undefined ? [0, 0] : s.at;
    if (!Array.isArray(at) || at.length < 2) throw new Error(`rasm: loft section ${i} \`at\` must be [x, y], got ${show(at)}.`);
    finite(at[0], `loft section ${i} at x`); finite(at[1], `loft section ${i} at y`);
    const c = Math.cos(rot), sn = Math.sin(rot);
    return { z, point: sx === 0, loop: startAtAngle(s.shape.outer, 0), place: ([x, y]) => [(x * sx) * c - (y * sy) * sn + at[0], (x * sx) * sn + (y * sy) * c + at[1]] };
  }).sort((a, b) => a.z - b.z);
  for (let i = 1; i < secs.length; i++) if (secs[i].z === secs[i - 1].z) throw new Error(`rasm: two loft sections have the same z (${secs[i].z}). Every section needs its own height.`);
  if (secs.every((s) => s.point)) throw new Error('rasm: every loft section has scale 0, which leaves nothing to build.');

  // one list of fractions round the outline that contains every corner of every section
  const SNAP = 1e-4;
  const all = secs.filter((s) => !s.point).flatMap((s) => loopParams(s.loop)).sort((a, b) => a - b);
  const fractions = [];
  for (const f of all) if (!fractions.length || f - fractions[fractions.length - 1] > SNAP) fractions.push(f);
  while (fractions.length > 1 && 1 - fractions[fractions.length - 1] <= SNAP) fractions.pop();
  const n = fractions.length;
  let rings = secs.map((s) => ({ z: s.z, pts: s.point ? fractions.map(() => s.place([0, 0])) : sampleLoop(s.loop, fractions, SNAP).map(s.place) }));

  // Rings added between two sections. Where the outline changes direction between them (a square under a circle,
  // a section that turns) the wall is warped; a few rings in between keep each piece of it nearly flat, so no
  // triangle edge shows up as a crease that is not there.
  const S = rings.length;
  const warp = (k) => {
    let worst = 0;
    const a = rings[k].pts, b = rings[k + 1].pts;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ux = a[j][0] - a[i][0], uy = a[j][1] - a[i][1], vx = b[j][0] - b[i][0], vy = b[j][1] - b[i][1];
      if (Math.hypot(ux, uy) < 1e-9 || Math.hypot(vx, vy) < 1e-9) continue;
      worst = Math.max(worst, Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)));
    }
    return Math.ceil(worst / (12 * DEG) - 1e-9);
  };
  const asked = o.steps === undefined ? 0 : whole(o.steps, 'loft steps', 1);
  const stepsFor = (k) => (o.smooth ? asked || Math.max(6, Math.min(12, warp(k))) : Math.max(1, Math.min(asked || 8, warp(k))));
  // Tangent of point i at section k, per unit of z: a monotone (Fritsch-Carlson) tangent, so the curve never
  // overshoots a section. Between two equal sections it stays straight, and at a shoulder it does not swing
  // past it (a Catmull-Rom tangent pinched a thin neck after a wide body to a thread).
  const slope = (k, i, c) => {
    const diff = (a) => (rings[a + 1].pts[i][c] - rings[a].pts[i][c]) / (rings[a + 1].z - rings[a].z);
    if (k === 0) return diff(0);
    if (k === S - 1) return diff(S - 2);
    const dl = diff(k - 1), dr = diff(k);
    if (dl * dr <= 0) return 0;
    const hl = rings[k].z - rings[k - 1].z, hr = rings[k + 1].z - rings[k].z;
    const w1 = 2 * hr + hl, w2 = hr + 2 * hl;
    return (w1 + w2) / (w1 / dl + w2 / dr);
  };
  const fine = [];
  for (let k = 0; k + 1 < S; k++) {
    const h = rings[k + 1].z - rings[k].z, steps = stepsFor(k);
    fine.push(rings[k]);
    for (let s = 1; s < steps; s++) {
      const u = s / steps;
      if (!o.smooth) { fine.push({ z: rings[k].z + h * u, pts: rings[k].pts.map((p, i) => [p[0] + (rings[k + 1].pts[i][0] - p[0]) * u, p[1] + (rings[k + 1].pts[i][1] - p[1]) * u]) }); continue; }
      // a cubic in z through every section for each point
      const h00 = 2 * u ** 3 - 3 * u ** 2 + 1, h10 = u ** 3 - 2 * u ** 2 + u, h01 = -2 * u ** 3 + 3 * u ** 2, h11 = u ** 3 - u ** 2;
      fine.push({ z: rings[k].z + h * u, pts: rings[k].pts.map((p, i) => [0, 1].map((c) => h00 * p[c] + h10 * h * slope(k, i, c) + h01 * rings[k + 1].pts[i][c] + h11 * h * slope(k + 1, i, c))) });
    }
  }
  fine.push(rings[S - 1]);
  rings = fine;

  const pos = [], idx = [];
  for (const ring of rings) for (const [x, y] of ring.pts) pos.push(x, y, ring.z);
  for (let j = 0; j + 1 < rings.length; j++) {
    for (let i = 0; i < n; i++) {
      quad(pos, idx, j * n + i, j * n + ((i + 1) % n), (j + 1) * n + ((i + 1) % n), (j + 1) * n + i);
    }
  }
  if (o.cap !== false) {
    const last = rings.length - 1;
    const span = spanOf(pos);
    for (const [a, b, c] of capFaces([rings[0].pts], span)) idx.push(a, c, b);
    for (const [a, b, c] of capFaces([rings[last].pts], span)) idx.push(last * n + a, last * n + b, last * n + c);
  }
  return cleanGeo(geoOf(pos, idx));
}

// ---------------------------------------------------------------- parametric surfaces

/** Directed edges of a triangle list that have no partner going the other way (the border of an open sheet). */
function borderEdges(indices, count) {
  const have = new Set();
  for (let t = 0; t < indices.length; t += 3) for (let e = 0; e < 3; e++) have.add(indices[t + e] * count + indices[t + ((e + 1) % 3)]);
  const out = [];
  for (const k of have) { const a = Math.floor(k / count), b = k % count; if (!have.has(b * count + a)) out.push([a, b]); }
  return out;
}

/**
 * A surface from a function: fn(u, v) returns [x, y, z] for u and v from 0 to 1 (absolute coordinates).
 * Sails, leaves, terrain, saddles, shells, organic skins. Its front is the side that ∂u x ∂v points to.
 * @param {(u: number, v: number) => number[]} fn
 * @param {number} nu  steps along u (default 24)      @param {number} nv  steps along v (default 24)
 * @param {{ closedU?: boolean, closedV?: boolean, thickness?: number, base?: number, flip?: boolean }} o
 *   closedU / closedV  the surface joins itself in that direction (u = 1 is u = 0 again)
 *   thickness          make a solid shell this thick, grown behind the surface
 *   base               make a solid block from the surface down to a flat bottom at this z (terrain, a mound);
 *                      the surface must have one border and must not fold over itself seen from above
 *   flip               turn the surface over (swap front and back)
 * Without thickness or base an open surface is a sheet: its border is drawn and you can see its back.
 */
export function surface(fn, nu = 24, nv = 24, o = {}) {
  if (typeof fn !== 'function') throw new Error(`rasm: surface() needs a function (u, v) => [x, y, z] as its first argument, got ${show(fn)}.`);
  if (nu && typeof nu === 'object') { o = nu; nu = 24; nv = 24; } else if (nv && typeof nv === 'object') { o = nv; nv = nu; }
  o = options(o, 'surface', ['closedU', 'closedV', 'thickness', 'base', 'flip']);
  const closedU = !!o.closedU, closedV = !!o.closedV;
  nu = whole(nu, 'surface nu', closedU ? 3 : 1); nv = whole(nv, 'surface nv', closedV ? 3 : 1);
  if (o.thickness !== undefined && o.base !== undefined) throw new Error('rasm: surface() takes thickness (a shell) or base (a block down to a flat bottom), not both.');
  const cu = closedU ? nu : nu + 1, cv = closedV ? nv : nv + 1;
  const pos = [], idx = [];
  for (let j = 0; j < cv; j++) {
    for (let i = 0; i < cu; i++) {
      const u = i / nu, v = j / nv;
      const p = fn(u, v);
      if (!Array.isArray(p) || p.length < 3 || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) {
        throw new Error(`rasm: the surface function must return [x, y, z] as finite numbers; at u = ${u}, v = ${v} it returned ${show(p)}.`);
      }
      pos.push(p[0], p[1], p[2]);
    }
  }
  const id = (i, j) => (j % cv) * cu + (i % cu);
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) quad(pos, idx, id(i, j), id(i + 1, j), id(i + 1, j + 1), id(i, j + 1));
  let sheet = cleanGeo(geoOf(pos, idx));
  if (sheet.indices.length === 0) throw new Error('rasm: the surface function gave a surface with no area. Check that it returns different points for different u and v.');
  if (o.flip) sheet = { ...sheet, indices: flipped(sheet.indices) };
  const count = sheet.positions.length / 3;
  let border = borderEdges(sheet.indices, count);
  if (!border.length && geoVolume(sheet) < 0) sheet = { ...sheet, indices: flipped(sheet.indices) };   // a closed skin faces outward
  if (o.thickness === undefined && o.base === undefined) return sheet;
  {
    // a one-sided sheet (a Moebius strip) has no back to grow a shell or a block from: after welding, two
    // neighbouring triangles then run their shared edge the same way
    const seen = new Set(), I = sheet.indices;
    for (let t = 0; t < I.length; t += 3) for (let e = 0; e < 3; e++) {
      const key = I[t + e] * count + I[t + ((e + 1) % 3)];
      if (seen.has(key)) throw new Error(`rasm: surface ${o.thickness !== undefined ? 'thickness' : 'base'} needs a surface with two sides, and this one is one-sided (like a Moebius strip): it joins itself turned over. For a twisted band use k.sweep(k.rect(w, t), k.loop(...), { closed: true, twist: 180 }).`);
      seen.add(key);
    }
  }

  const P = sheet.positions;
  if (o.base !== undefined) {
    const z0 = finite(o.base, 'surface base');
    if (!border.length) throw new Error('rasm: surface base needs an open surface (a height field seen from above); this one closes on itself and has no border.');
    let up = 0, minZ = Infinity;
    for (let t = 0; t < sheet.indices.length; t += 3) {
      const a = 3 * sheet.indices[t], b = 3 * sheet.indices[t + 1], c = 3 * sheet.indices[t + 2];
      up += (P[b] - P[a]) * (P[c + 1] - P[a + 1]) - (P[b + 1] - P[a + 1]) * (P[c] - P[a]);
    }
    for (let i = 2; i < P.length; i += 3) minZ = Math.min(minZ, P[i]);
    if (!(z0 < minZ)) throw new Error(`rasm: surface base (${z0}) must be below the lowest point of the surface (z = ${Math.round(minZ * 1000) / 1000}).`);
    if (up < 0) { sheet = { ...sheet, indices: flipped(sheet.indices) }; border = borderEdges(sheet.indices, count); }
    // walk the border as one loop
    const nextOf = new Map(border);
    const loop = [border[0][0]];
    for (let v = nextOf.get(loop[0]); v !== loop[0] && v !== undefined && loop.length <= border.length; v = nextOf.get(v)) loop.push(v);
    const flat = loop.map((v) => [P[3 * v], P[3 * v + 1]]);
    const fold = 'rasm: surface base needs a surface with one border that does not fold over itself when seen from above (z = f(x, y))';
    if (loop.length !== border.length || findCrossing([flat]) || findTouch([flat])) throw new Error(`${fold}.`);
    // seen from above it must cover some ground, and every piece of it must face up: a piece that faces down
    // hangs over another, which the block under it would cut through
    const span2 = spanOf(P);
    if (!(Math.abs(signedArea(flat)) > 1e-9 * span2 * span2)) throw new Error(`${fold}: seen from above it covers no area (it stands upright like a wall).`);
    for (let t = 0; t < sheet.indices.length; t += 3) {
      const a = 3 * sheet.indices[t], b = 3 * sheet.indices[t + 1], c = 3 * sheet.indices[t + 2];
      const z = (P[b] - P[a]) * (P[c + 1] - P[a + 1]) - (P[b + 1] - P[a + 1]) * (P[c] - P[a]);
      if (z < -1e-9 * span2 * span2) throw new Error(`${fold}: near [${[P[a], P[a + 1], P[a + 2]].map((v) => Math.round(v * 1000) / 1000).join(', ')}] it overhangs.`);
    }
    const out = Array.from(P), tri = Array.from(sheet.indices);
    const low = loop.map((v) => { out.push(P[3 * v], P[3 * v + 1], z0); return out.length / 3 - 1; });
    loop.forEach((a, i) => {
      const j = (i + 1) % loop.length, b = loop[j];
      tri.push(b, a, low[i], b, low[i], low[j]);
    });
    for (const [a, b, c] of triangulate([flat], spanOf(out))) tri.push(low[a], low[c], low[b]);
    return cleanGeo(geoOf(out, tri));
  }

  const t = positive(o.thickness, 'surface thickness');
  // vertex normals: the area-weighted mean of the faces round each vertex
  const N = new Float64Array(P.length);
  for (let k = 0; k < sheet.indices.length; k += 3) {
    const a = 3 * sheet.indices[k], b = 3 * sheet.indices[k + 1], c = 3 * sheet.indices[k + 2];
    const n = cross([P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]]);
    for (const v of [a, b, c]) { N[v] += n[0]; N[v + 1] += n[1]; N[v + 2] += n[2]; }
  }
  const out = Array.from(P), tri = Array.from(sheet.indices);
  for (let v = 0; v < P.length; v += 3) {
    const l = Math.hypot(N[v], N[v + 1], N[v + 2]) || 1;
    out.push(P[v] - (N[v] / l) * t, P[v + 1] - (N[v + 1] / l) * t, P[v + 2] - (N[v + 2] / l) * t);
  }
  for (let k = 0; k < sheet.indices.length; k += 3) tri.push(sheet.indices[k] + count, sheet.indices[k + 2] + count, sheet.indices[k + 1] + count);
  for (const [a, b] of border) tri.push(b, a, a + count, b, a + count, b + count);
  return cleanGeo(geoOf(out, tri));
}

// ---------------------------------------------------------------- polyhedra

/**
 * Any polyhedron from corner points and faces. Each face lists the indices of its corners in order round the
 * face (either way round: faces are turned so they agree with each other and point outward). Faces may have
 * any number of corners, and need not be convex. Absolute coordinates.
 * @param {number[][]} vertices  [[x, y, z], ...]      @param {number[][]} faces  [[0, 1, 2, 3], ...]
 */
export function polyhedron(vertices, faces) {
  if (!Array.isArray(vertices) || vertices.length < 3) throw new Error(`rasm: polyhedron() needs at least 3 vertices [[x, y, z], ...], got ${show(vertices)}.`);
  if (!Array.isArray(faces) || faces.length < 1) throw new Error(`rasm: polyhedron() needs a list of faces, each a list of vertex numbers such as [0, 1, 2, 3], got ${show(faces)}.`);
  const V = vertices.map((p, i) => {
    if (!Array.isArray(p) || p.length < 3) throw new Error(`rasm: polyhedron vertex ${i} must be [x, y, z], got ${show(p)}.`);
    return [finite(p[0], `polyhedron vertex ${i} x`), finite(p[1], `polyhedron vertex ${i} y`), finite(p[2], `polyhedron vertex ${i} z`)];
  });
  let F = faces.map((f, i) => {
    if (!Array.isArray(f)) throw new Error(`rasm: polyhedron face ${i} must be a list of vertex numbers such as [0, 1, 2], got ${show(f)}.`);
    for (const v of f) if (!Number.isInteger(v) || v < 0 || v >= V.length) throw new Error(`rasm: polyhedron face ${i} refers to vertex ${show(v)}, but the vertices are numbered 0 to ${V.length - 1}.`);
    const ring = f.filter((v, k) => v !== f[(k + f.length - 1) % f.length]);
    if (new Set(ring).size < 3) throw new Error(`rasm: polyhedron face ${i} needs at least 3 different corners, got ${show(f)}.`);
    if (new Set(ring).size !== ring.length) throw new Error(`rasm: polyhedron face ${i} lists a corner twice: ${show(f)}. List each corner once, in order round the face.`);
    return ring;
  });

  // turn faces so that neighbours agree (a shared edge runs opposite ways in its two faces)
  const N = V.length;
  const users = new Map();
  F.forEach((f, i) => f.forEach((a, k) => { const b = f[(k + 1) % f.length]; const key = a < b ? a * N + b : b * N + a; if (!users.has(key)) users.set(key, []); users.get(key).push(i); }));
  const runs = (f, a, b) => f.some((v, k) => v === a && f[(k + 1) % f.length] === b);
  const piece = new Int32Array(F.length).fill(-1);
  let pieces = 0;
  for (let s = 0; s < F.length; s++) {
    if (piece[s] >= 0) continue;
    piece[s] = pieces;
    const queue = [s];
    while (queue.length) {
      const i = queue.pop(), f = F[i];
      f.forEach((a, k) => {
        const b = f[(k + 1) % f.length];
        const pair = users.get(a < b ? a * N + b : b * N + a);
        if (pair.length !== 2) return;                    // a border, or an edge shared by more than two faces
        const j = pair[0] === i ? pair[1] : pair[0];
        if (piece[j] >= 0) return;
        if (runs(F[j], a, b)) F[j] = F[j].slice().reverse();
        piece[j] = pieces; queue.push(j);
      });
    }
    pieces++;
  }

  // triangulate each face in its own plane
  const span = spanOf(V.flat());
  const tris = [];
  F.forEach((f, i) => {
    if (f.length === 3) { tris.push([i, f[0], f[1], f[2]]); return; }
    const n = [0, 0, 0];
    f.forEach((a, k) => { const p = V[a], q = V[f[(k + 1) % f.length]]; n[0] += (p[1] - q[1]) * (p[2] + q[2]); n[1] += (p[2] - q[2]) * (p[0] + q[0]); n[2] += (p[0] - q[0]) * (p[1] + q[1]); });
    // the widest triangle of corners gives the plane even when the corners are out of order (Newell's sum is
    // then 0 or tilted): corners all on one line have no plane at all
    let wide = [0, 0, 0];
    for (let a = 1; a < f.length; a++) for (let b = a + 1; b < f.length; b++) { const c = cross(sub(V[f[a]], V[f[0]]), sub(V[f[b]], V[f[0]])); if (len(c) > len(wide)) wide = c; }
    if (len(wide) <= 1e-12 * span * span) throw new Error(`rasm: polyhedron face ${i} has no area: its corners ${show(f)} are all on one line.`);
    const w = norm(len(n) > 1e-9 * len(wide) ? n : wide), u = norm(cross(Math.abs(w[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], w)), v = cross(w, u);
    const flat2 = f.map((k) => [dot(V[k], u), dot(V[k], v)]);
    if (len(n) <= 1e-9 * len(wide) || findCrossing([flat2]) || findTouch([flat2])) throw new Error(`rasm: polyhedron face ${i} lists its corners out of order (${show(faces[i])}): going round them in that order the outline crosses itself. List them in order round the face.`);
    for (const [a, b, c] of triangulate([flat2], span)) tris.push([i, f[a], f[b], f[c]]);
  });
  // each closed piece should enclose a positive volume
  const volume = new Float64Array(pieces);
  for (const [i, a, b, c] of tris) volume[piece[i]] += dot(V[a], cross(V[b], V[c]));
  // number the corners that are used, in the order they are met; unused points are left out
  const slot = new Int32Array(V.length).fill(-1), pos = [], idx = [];
  const use = (v) => { if (slot[v] < 0) { slot[v] = pos.length / 3; pos.push(V[v][0], V[v][1], V[v][2]); } return slot[v]; };
  for (const [i, a, b, c] of tris) { if (volume[piece[i]] < 0) idx.push(use(a), use(c), use(b)); else idx.push(use(a), use(b), use(c)); }
  return geoOf(pos, idx);
}

/**
 * The convex hull of a set of points: the solid you get by stretching a skin round them. Give the corners of a
 * gem, a rock or a die and the faces are worked out for you. Points inside the hull are ignored. Absolute coordinates.
 * @param {number[][]} points  [[x, y, z], ...], at least 4 that are not all in one plane
 */
export function hull(points) {
  if (!Array.isArray(points) || points.length < 4) throw new Error(`rasm: hull() needs at least 4 points [[x, y, z], ...], got ${show(points)}.`);
  const flat = [];
  points.forEach((p, i) => {
    if (!Array.isArray(p) || p.length < 3) throw new Error(`rasm: hull point ${i} must be [x, y, z], got ${show(p)}.`);
    flat.push(finite(p[0], `hull point ${i} x`), finite(p[1], `hull point ${i} y`), finite(p[2], `hull point ${i} z`));
  });
  const box = boundsOf(flat);
  const tol = defaultWeld(box.diag);
  const { P } = weld(flat, tol, box);                        // repeated points count once
  let V = [];
  for (let i = 0; i < P.length; i += 3) V.push([P[i], P[i + 1], P[i + 2]]);
  const eps = tol * 0.5;
  const flatError = () => new Error('rasm: hull() needs points that are not all in one plane (a flat set has no volume). For a flat outline use k.poly and k.prism.');
  const normal = (f) => norm(cross(sub(V[f[1]], V[f[0]]), sub(V[f[2]], V[f[0]])));
  const wrap = () => {
    if (V.length < 4) throw flatError();
    // a first tetrahedron: two points far apart, the point farthest from their line, the point farthest from that plane
    let a = 0, b = 0;
    for (let i = 1; i < V.length; i++) { if (V[i][0] < V[a][0]) a = i; if (V[i][0] > V[b][0]) b = i; }
    if (a === b) { b = V.findIndex((_, i) => i !== a && len(sub(V[i], V[a])) > eps); if (b < 0) throw flatError(); }
    const ab = norm(sub(V[b], V[a]));
    let c = -1, best = eps;
    V.forEach((p, i) => { const d = len(cross(sub(p, V[a]), ab)); if (d > best) { best = d; c = i; } });
    if (c < 0) throw flatError();
    const n0 = norm(cross(sub(V[b], V[a]), sub(V[c], V[a])));
    let d = -1; best = eps;
    V.forEach((p, i) => { const h = Math.abs(dot(sub(p, V[a]), n0)); if (h > best) { best = h; d = i; } });
    if (d < 0) throw flatError();
    let faces = dot(sub(V[d], V[a]), n0) > 0 ? [[a, c, b], [a, b, d], [b, c, d], [c, a, d]] : [[a, b, c], [a, d, b], [b, d, c], [c, d, a]];
    const N = V.length;
    for (let i = 0; i < N; i++) {
      if (i === a || i === b || i === c || i === d) continue;
      const seen = faces.map((f) => dot(sub(V[i], V[f[0]]), normal(f)) > eps);
      if (!seen.some(Boolean)) continue;                     // inside, or on the surface
      // the rim of the patch this point can see: edges of a seen face whose other side is not seen
      const dark = new Set();
      faces.forEach((f, k) => { if (!seen[k]) for (let e = 0; e < 3; e++) dark.add(f[e] * N + f[(e + 1) % 3]); });
      const next = faces.filter((_, k) => !seen[k]);
      faces.forEach((f, k) => { if (seen[k]) for (let e = 0; e < 3; e++) { const p = f[e], q = f[(e + 1) % 3]; if (dark.has(q * N + p)) next.push([p, q, i]); } });
      faces = next;
    }
    return faces;
  };
  let faces = wrap();
  // A point that ended up in the middle of a face or of an edge is not a corner. Keep only the true corners
  // (where three or more different planes meet) and wrap again, so the result does not depend on the order given.
  const planes = V.map(() => []);
  for (const f of faces) { const n = normal(f); for (const v of f) if (!planes[v].some((m) => dot(m, n) > 1 - 1e-9)) planes[v].push(n); }
  const corners = V.filter((_, i) => planes[i].length >= 3);
  if (corners.length < V.length) { V = corners; faces = wrap(); }
  const slot = new Int32Array(V.length).fill(-1), pos = [], idx = [];
  const use = (v) => { if (slot[v] < 0) { slot[v] = pos.length / 3; pos.push(V[v][0], V[v][1], V[v][2]); } return slot[v]; };
  for (const [p, q, r] of faces) idx.push(use(p), use(q), use(r));
  return geoOf(pos, idx);
}

// ---------------------------------------------------------------- generic helpers

/** Read positions and indices out of a three.js BufferGeometry (or pass through a plain geo). */
export function fromGeometry(g) {
  if (g && g.positions) return { positions: g.positions, indices: g.indices || null, rims: g.rims || [] };
  if (!g || !g.attributes || !g.attributes.position) throw new Error('rasm: mesh() needs a THREE.BufferGeometry or { positions, indices }.');
  const p = g.attributes.position;
  const positions = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { positions[3 * i] = p.getX(i); positions[3 * i + 1] = p.getY(i); positions[3 * i + 2] = p.getZ(i); }
  return { positions, indices: g.index ? Uint32Array.from(g.index.array) : null, rims: [] };
}

/**
 * Apply a function to every point of a geo (positions and rims): bend, bulge, shear, mirror.
 * If the function turns the solid inside out (a mirror does), its faces are flipped back to face outward.
 */
export function mapGeo(geo, fn) {
  if (!geo || !geo.positions) throw new Error(`rasm: mapGeo() needs a geo ({ positions, indices }) such as k.geo.sphere(1), got ${show(geo)}.`);
  if (typeof fn !== 'function') throw new Error(`rasm: mapGeo() needs a function (x, y, z) => [x, y, z], got ${show(fn)}.`);
  const positions = new Float32Array(geo.positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const p = fn(geo.positions[i], geo.positions[i + 1], geo.positions[i + 2]);
    if (!Array.isArray(p) || p.length < 3) throw new Error(`rasm: the function given to mapGeo() must return [x, y, z], got ${show(p)}.`);
    positions[i] = p[0]; positions[i + 1] = p[1]; positions[i + 2] = p[2];
  }
  const out = { positions, indices: geo.indices, rims: (geo.rims || []).map((l) => l.map(([x, y, z]) => fn(x, y, z))) };
  if (geo.indices && geoVolume(geo) * geoVolume(out) < 0) out.indices = flipped(geo.indices);
  return out;
}

/** Join several geos into one (their triangles are not merged or clipped against each other). */
export function mergeGeos(geos) {
  if (!Array.isArray(geos) || !geos.length || !geos.every((g) => g && g.positions)) throw new Error('rasm: mergeGeos() needs a list of geos ({ positions, indices }), for example [k.geo.sphere(1), k.geo.cone(1, 2)].');
  const total = geos.reduce((n, g) => n + g.positions.length, 0);
  const positions = new Float32Array(total);
  const idx = [];
  let off = 0;
  for (const g of geos) {
    positions.set(g.positions, off);
    const base = off / 3;
    const src = g.indices || Uint32Array.from({ length: g.positions.length / 3 }, (_, i) => i);
    for (let i = 0; i < src.length; i++) idx.push(src[i] + base);
    off += g.positions.length;
  }
  return { positions, indices: Uint32Array.from(idx), rims: geos.flatMap((g) => g.rims || []) };
}

export function geoBounds(geo) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < geo.positions.length; i += 3) {
    for (let c = 0; c < 3; c++) { const v = geo.positions[i + c]; if (v < min[c]) min[c] = v; if (v > max[c]) max[c] = v; }
  }
  return { min, max };
}

export { rrect, rect, circle };
