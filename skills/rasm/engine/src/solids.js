// Solid builders. Each returns a plain "geo": { positions, indices, rims }.
//   positions  Float32Array xyz           indices  Uint32Array triangles
//   rims       closed loops of [x, y, z] the kit draws as crease strokes (the line where a rounded edge meets a flat face)
//
// World convention: z is up, the ground is the xy plane. Unless a builder says otherwise the solid stands on z = 0,
// centred on the origin in x and y. Only `ShapeUtils.triangulateShape` (earcut) comes from three.js.

import { ShapeUtils, Vector2 } from '../three.js';
import { Shape2, insetLoop, circle, rrect, rect } from './shapes.js';

const TAU = Math.PI * 2;

const finite = (v, what) => {
  if (!Number.isFinite(v)) throw new Error(`rasm: ${what} must be a finite number, got ${v}.`);
  return v;
};
const positive = (v, what) => {
  if (!(finite(v, what) > 0)) throw new Error(`rasm: ${what} must be greater than 0, got ${v}.`);
  return v;
};

function triangulate(loops) {
  const outer = loops[0].map(([x, y]) => new Vector2(x, y));
  const holes = loops.slice(1).map((l) => l.map(([x, y]) => new Vector2(x, y)));
  const flat = [...loops[0], ...loops.slice(1).flat()];
  const faces = ShapeUtils.triangulateShape(outer, holes);
  // make every triangle counter-clockwise
  return faces.map(([a, b, c]) => {
    const area = (flat[b][0] - flat[a][0]) * (flat[c][1] - flat[a][1]) - (flat[c][0] - flat[a][0]) * (flat[b][1] - flat[a][1]);
    return area >= 0 ? [a, b, c] : [a, c, b];
  });
}

/**
 * Extrude a 2D shape straight up from z = 0 to z = height.
 * @param {Shape2} shape
 * @param {number} height
 * @param {{ round?: number, roundBottom?: number, taper?: number, seg?: number, rim?: boolean }} o
 *   round        radius of the fillet on the top edge          roundBottom  the same for the bottom edge
 *   taper        how far the outline has moved inward by the top (a draft; negative flares outward)
 *   seg          steps in each fillet                           rim          draw the line where the top fillet meets the top face
 */
export function extrude(shape, height, o = {}) {
  if (!(shape instanceof Shape2)) throw new Error('rasm: prism() needs a shape made with k.rect, k.rrect, k.circle, k.poly, k.path ...');
  positive(height, 'prism height');
  const maxR = height / 2;
  const rt = Math.max(0, Math.min(o.round ?? 0, maxR));
  const rb = Math.max(0, Math.min(o.roundBottom ?? 0, maxR));
  const taper = o.taper ?? 0;
  const seg = Math.max(2, o.seg ?? 4);
  const tap = (z) => (taper * z) / height;

  // profile: [inset into the material, z] from the bottom face up to the top face
  const prof = [];
  if (rb > 0) for (let i = 0; i <= seg; i++) { const a = (i / seg) * (Math.PI / 2); prof.push([rb * (1 - Math.sin(a)), rb * (1 - Math.cos(a))]); }
  else prof.push([0, 0]);
  if (rt > 0) for (let i = 0; i <= seg; i++) { const a = (i / seg) * (Math.PI / 2); prof.push([rt * (1 - Math.cos(a)), height - rt + rt * Math.sin(a)]); }
  else prof.push([0, height]);
  for (const p of prof) p[0] += tap(p[1]);

  const pos = [];
  const idx = [];
  const rims = [];
  const loops = shape.loops;
  const topLoops = [], botLoops = [];
  for (const loop of loops) {
    const n = loop.length;
    const base = pos.length / 3;
    prof.forEach(([inset, z], j) => {
      const ring = insetLoop(loop, inset);
      for (let i = 0; i < n; i++) pos.push(ring[i][0], ring[i][1], z);
      if (j === 0) botLoops.push(ring);
      if (j === prof.length - 1) {
        topLoops.push(ring);
        if (rt > 0 && o.rim !== false) rims.push(ring.map(([x, y]) => [x, y, z]));
      }
    });
    for (let j = 0; j + 1 < prof.length; j++) {
      for (let i = 0; i < n; i++) {
        const a = base + j * n + i, b = base + j * n + ((i + 1) % n), c = base + (j + 1) * n + ((i + 1) % n), d = base + (j + 1) * n + i;
        idx.push(a, b, c, a, c, d);
      }
    }
  }
  const cap = (ring, z, up) => {
    const base = pos.length / 3;
    for (const l of ring) for (const [x, y] of l) pos.push(x, y, z);
    for (const [a, b, c] of triangulate(ring)) up ? idx.push(base + a, base + b, base + c) : idx.push(base + a, base + c, base + b);
  };
  cap(topLoops, height, true);
  cap(botLoops, 0, false);
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx), rims };
}

/**
 * Revolve a profile around the z axis.
 * @param {number[][]} profile  [[radius, z], ...] in order along the outline. Ends that do not touch the axis are capped.
 * @param {{ seg?: number, cap?: boolean, closed?: boolean }} o   closed: the profile is a loop (a torus section)
 */
export function lathe(profile, o = {}) {
  const seg = Math.max(3, o.seg ?? 48);
  let pts = profile.map(([r, z]) => [Math.max(0, finite(r, 'lathe radius')), finite(z, 'lathe z')]);
  if (pts.length < 2) throw new Error('rasm: lathe() needs at least 2 profile points [radius, z].');
  if (o.closed) pts = [...pts, pts[0]];
  else if (o.cap !== false) {
    if (pts[0][0] > 1e-9) pts = [[0, pts[0][1]], ...pts];
    if (pts[pts.length - 1][0] > 1e-9) pts = [...pts, [0, pts[pts.length - 1][1]]];
  }
  // revolve so that faces point outward when the profile runs bottom to top
  const up = pts[pts.length - 1][1] >= pts[0][1] || o.closed;
  const pos = [], idx = [];
  for (const [r, z] of pts) for (let i = 0; i < seg; i++) { const a = (i / seg) * TAU; pos.push(Math.cos(a) * r, Math.sin(a) * r, z); }
  for (let k = 0; k + 1 < pts.length; k++) {
    for (let i = 0; i < seg; i++) {
      const a = k * seg + i, b = k * seg + ((i + 1) % seg), c = (k + 1) * seg + ((i + 1) % seg), d = (k + 1) * seg + i;
      if (up) idx.push(a, b, c, a, c, d); else idx.push(a, c, b, a, d, c);
    }
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx), rims: [] };
}

export function sphere(r, seg = 48) {
  positive(r, 'sphere radius');
  const n = Math.max(8, Math.round(seg / 2));
  const prof = [];
  for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI; prof.push([i === 0 || i === n ? 0 : r * Math.sin(a), r - r * Math.cos(a)]); }
  return lathe(prof, { seg, cap: false });
}

/** Half a sphere, flat side down. */
export function dome(r, seg = 48) {
  positive(r, 'dome radius');
  const n = Math.max(6, Math.round(seg / 4));
  const prof = [];
  for (let i = 0; i <= n; i++) { const a = (i / n) * (Math.PI / 2); prof.push([i === n ? 0 : r * Math.cos(a), r * Math.sin(a)]); }
  return lathe(prof, { seg });
}

/** A cone, or a cut cone when r2 > 0. `sides` makes a pyramid with that many flat faces. */
export function cone(r, height, { r2 = 0, seg = 48, sides = 0 } = {}) {
  positive(height, 'cone height');
  if (!(r > 0 || r2 > 0)) throw new Error('rasm: a cone needs a radius greater than 0.');
  return lathe([[r, 0], [r2, height]], { seg: sides >= 3 ? sides : seg });
}

/** A ring lying flat on the ground. R: centre of the tube from the axis; r: tube radius. */
export function torus(R, r, { seg = 64, tube = 20 } = {}) {
  positive(R, 'torus radius'); positive(r, 'torus tube radius');
  const prof = [];
  for (let i = 0; i < tube; i++) { const a = (i / tube) * TAU; prof.push([R + r * Math.cos(a), r + r * Math.sin(a)]); }
  return lathe(prof, { seg, closed: true });
}

/** A cylinder with round ends, standing up. `height` is the full height including both ends. */
export function capsule(r, height, seg = 40) {
  positive(r, 'capsule radius');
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
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx), rims: [] };
}

// ---------------------------------------------------------------- sweeps

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Catmull-Rom (centripetal) samples through 3D points. */
export function smoothPath(points, { closed = false, steps = 10 } = {}) {
  const P = points;
  const n = P.length;
  if (n < 3) return P.map((p) => [...p]);
  const get = (i) => (closed ? P[((i % n) + n) % n] : P[Math.max(0, Math.min(n - 1, i))]);
  const out = [];
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
    const d = (a, b) => Math.pow(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), 0.5) || 1e-6;
    const t0 = 0, t1 = t0 + d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
    for (let s = 0; s < steps; s++) {
      const t = t1 + ((t2 - t1) * s) / steps;
      const pt = [0, 0, 0];
      for (let c = 0; c < 3; c++) {
        const A1 = ((t1 - t) / (t1 - t0)) * p0[c] + ((t - t0) / (t1 - t0)) * p1[c];
        const A2 = ((t2 - t) / (t2 - t1)) * p1[c] + ((t - t1) / (t2 - t1)) * p2[c];
        const A3 = ((t3 - t) / (t3 - t2)) * p2[c] + ((t - t2) / (t3 - t2)) * p3[c];
        const B1 = ((t2 - t) / (t2 - t0)) * A1 + ((t - t0) / (t2 - t0)) * A2;
        const B2 = ((t3 - t) / (t3 - t1)) * A2 + ((t - t1) / (t3 - t1)) * A3;
        pt[c] = ((t2 - t) / (t2 - t1)) * B1 + ((t - t1) / (t2 - t1)) * B2;
      }
      out.push(pt);
    }
  }
  if (!closed) out.push([...P[n - 1]]);
  return out;
}

/**
 * Sweep a 2D shape along a 3D path (absolute coordinates: the result is NOT moved to stand on the ground).
 * @param {Shape2} shape   the cross-section
 * @param {number[][]} points  [[x, y, z], ...]
 * @param {{ closed?: boolean, smooth?: boolean, steps?: number, up?: number[] }} o
 */
export function sweep(shape, points, o = {}) {
  if (!Array.isArray(points) || points.length < 2) throw new Error('rasm: a sweep or tube needs a path of at least 2 points [x, y, z].');
  points.forEach((p) => p.forEach((v) => finite(v, 'path coordinate')));
  const closed = !!o.closed;
  const path = o.smooth === false ? points.map((p) => [...p]) : smoothPath(points, { closed, steps: o.steps ?? 10 });
  const m = path.length;
  const tangent = (i) => {
    const a = closed ? path[(i + m - 1) % m] : path[Math.max(0, i - 1)];
    const b = closed ? path[(i + 1) % m] : path[Math.min(m - 1, i + 1)];
    return norm(sub(b, a));
  };
  // parallel-transport frames
  const frames = [];
  let T = tangent(0);
  const seedUp = o.up || (Math.abs(T[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]);
  let N = norm(cross(cross(T, seedUp), T));
  for (let i = 0; i < m; i++) {
    const Ti = tangent(i);
    const axis = cross(T, Ti);
    const s = Math.hypot(axis[0], axis[1], axis[2]);
    if (s > 1e-9) {
      const ang = Math.atan2(s, dot(T, Ti));
      const k = norm(axis);
      const c = Math.cos(ang), sn = Math.sin(ang);
      const kxN = cross(k, N), kd = dot(k, N) * (1 - c);
      N = norm([N[0] * c + kxN[0] * sn + k[0] * kd, N[1] * c + kxN[1] * sn + k[1] * kd, N[2] * c + kxN[2] * sn + k[2] * kd]);
    }
    T = Ti;
    frames.push({ T: Ti, N, B: norm(cross(Ti, N)) });
  }
  const loops = shape.loops;
  const pos = [], idx = [];
  for (const loop of loops) {
    const n = loop.length;
    const base = pos.length / 3;
    for (let i = 0; i < m; i++) {
      const { N: Nn, B } = frames[i];
      for (const [x, y] of loop) pos.push(path[i][0] + Nn[0] * x + B[0] * y, path[i][1] + Nn[1] * x + B[1] * y, path[i][2] + Nn[2] * x + B[2] * y);
    }
    const rings = closed ? m : m - 1;
    for (let j = 0; j < rings; j++) {
      const j2 = (j + 1) % m;
      for (let i = 0; i < n; i++) {
        const a = base + j * n + i, b = base + j * n + ((i + 1) % n), c = base + j2 * n + ((i + 1) % n), d = base + j2 * n + i;
        idx.push(a, b, c, a, c, d);
      }
    }
  }
  if (!closed && o.cap !== false) {
    const tris = triangulate(loops);
    const flat = loops.flat();
    for (const end of [0, m - 1]) {
      const base = pos.length / 3;
      const { N: Nn, B } = frames[end];
      for (const [x, y] of flat) pos.push(path[end][0] + Nn[0] * x + B[0] * y, path[end][1] + Nn[1] * x + B[1] * y, path[end][2] + Nn[2] * x + B[2] * y);
      for (const [a, b, c] of tris) end === 0 ? idx.push(base + a, base + c, base + b) : idx.push(base + a, base + b, base + c);
    }
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx), rims: [] };
}

/** A round tube along a 3D path. */
export function tube(points, r, o = {}) {
  positive(r, 'tube radius');
  return sweep(circle(r, o.seg ?? 16), points, o);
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

/** Apply a function to every point of a geo (positions and rims). */
export function mapGeo(geo, fn) {
  const positions = new Float32Array(geo.positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const [x, y, z] = fn(geo.positions[i], geo.positions[i + 1], geo.positions[i + 2]);
    positions[i] = x; positions[i + 1] = y; positions[i + 2] = z;
  }
  return { positions, indices: geo.indices, rims: (geo.rims || []).map((l) => l.map(([x, y, z]) => fn(x, y, z))) };
}

/** Join several geos into one (their triangles are not merged or clipped against each other). */
export function mergeGeos(geos) {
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
