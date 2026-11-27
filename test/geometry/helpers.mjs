// Shared helpers for the geometry tests: a seeded PRNG, random polygons and mesh measurements that do not
// depend on the code under test (so a bug in analyze() cannot hide a bug in a maker).

import assert from 'node:assert/strict';
import { analyze } from '../../skills/rasm/engine/src/edges.js';

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

/** Deterministic PRNG. Every test that needs random input makes its own from a fixed seed. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.range = (lo, hi) => lo + (hi - lo) * next();
  next.int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  next.pick = (list) => list[Math.floor(next() * list.length)];
  next.shuffle = (list) => {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
    return out;
  };
  return next;
}

export function close(actual, expected, tol, msg = '') {
  assert.ok(Math.abs(actual - expected) <= tol, `${msg} expected ${expected} within ${tol}, got ${actual} (off by ${Math.abs(actual - expected)})`);
}

/** Relative closeness: |a - e| <= rel * |e|. */
export function near(actual, expected, rel, msg = '') {
  close(actual, expected, Math.abs(expected) * rel, msg);
}

// ---------------------------------------------------------------- 2D

export function area2(pts) {
  let a = 0;
  for (let i = 0, n = pts.length; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}

/** A convex polygon with n corners: points on an ellipse at sorted random angles (never three on a line). */
export function convexPolygon(rng, n, rx = 1, ry = 1) {
  for (;;) {
    const angles = Array.from({ length: n }, () => rng() * TAU).sort((a, b) => a - b);
    let ok = true;
    for (let i = 0; i < n; i++) {
      const gap = (angles[(i + 1) % n] - angles[i] + TAU) % TAU;
      if (gap < 0.12 || gap > Math.PI - 0.25) ok = false;
    }
    if (ok) return angles.map((a) => [Math.cos(a) * rx, Math.sin(a) * ry]);
  }
}

/** A simple (possibly concave) polygon: one point per angle step at a random radius, so it is star-shaped. */
export function starPolygon(rng, n, rMin = 0.55, rMax = 1) {
  return Array.from({ length: n }, (_, i) => {
    const a = ((i + rng.range(-0.25, 0.25)) / n) * TAU, r = rng.range(rMin, rMax);
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
}

const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** True when two segments properly cross (touching at shared end points does not count). */
export function segmentsCross(a, b, c, d) {
  const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
  return ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0));
}

/** Number of pairs of non-adjacent edges of a closed loop that cross. 0 for a simple polygon. */
export function selfIntersections(loop) {
  const n = loop.length;
  let count = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsCross(loop[i], loop[(i + 1) % n], loop[j], loop[(j + 1) % n])) count++;
    }
  }
  return count;
}

export function isConvex(loop, eps = 1e-9) {
  const n = loop.length;
  let sign = 0;
  for (let i = 0; i < n; i++) {
    const o = orient(loop[i], loop[(i + 1) % n], loop[(i + 2) % n]);
    if (Math.abs(o) <= eps) continue;
    if (sign === 0) sign = Math.sign(o); else if (Math.sign(o) !== sign) return false;
  }
  return true;
}

// ---------------------------------------------------------------- 3D meshes

/** Signed volume of a triangle mesh (positive when the faces point outward). Works on the raw geo, no welding. */
export function signedVolume(geo) {
  const P = geo.positions, I = geo.indices;
  let v = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2];
    v += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1])
      - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c])
      + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return v / 6;
}

export function surfaceArea(geo) {
  const P = geo.positions, I = geo.indices;
  let s = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    s += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  return s;
}

/**
 * Topology of an analysed mesh, counted here from the welded triangle list alone.
 *   V, E, F, euler      vertices used by a triangle, undirected edges, triangles, V - E + F
 *   border              undirected edges used by exactly one triangle
 *   crowded             undirected edges used by more than two triangles
 *   misoriented         directed edges used more than once (two neighbours winding the same way)
 *   components          connected pieces
 */
export function topology(an) {
  const tri = an.tri;
  const W = an.P.length / 3;
  const und = new Map(), dir = new Map();
  const used = new Set();
  const parent = new Int32Array(W).map((_, i) => i);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (let t = 0; t < tri.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = tri[t + e], b = tri[t + ((e + 1) % 3)];
      used.add(a);
      const k = a < b ? a * W + b : b * W + a;
      und.set(k, (und.get(k) || 0) + 1);
      const d = a * W + b;
      dir.set(d, (dir.get(d) || 0) + 1);
      parent[find(a)] = find(b);
    }
  }
  let border = 0, crowded = 0, misoriented = 0;
  for (const c of und.values()) { if (c === 1) border++; else if (c > 2) crowded++; }
  for (const c of dir.values()) if (c > 1) misoriented++;
  const roots = new Set();
  for (const v of used) roots.add(find(v));
  const V = used.size, E = und.size, F = tri.length / 3;
  return { V, E, F, euler: V - E + F, border, crowded, misoriented, components: roots.size };
}

/**
 * Assert that a geo is a closed, consistently oriented, outward-facing manifold with no wasted triangles.
 * @param {{ euler?: number, crease?: number }} [o]  expected Euler characteristic (default 2: one sphere-like piece)
 * @returns the analysis, the topology and the volume, for further checks
 */
export function assertClosed(geo, label, o = {}) {
  assert.ok(geo && geo.positions instanceof Float32Array, `${label}: positions must be a Float32Array`);
  assert.ok(geo.indices instanceof Uint32Array, `${label}: indices must be a Uint32Array`);
  assert.equal(geo.indices.length % 3, 0, `${label}: index count must be a multiple of 3`);
  for (let i = 0; i < geo.positions.length; i++) assert.ok(Number.isFinite(geo.positions[i]), `${label}: position ${i} is ${geo.positions[i]}`);
  const nv = geo.positions.length / 3;
  for (let i = 0; i < geo.indices.length; i++) assert.ok(geo.indices[i] < nv, `${label}: index ${geo.indices[i]} is out of range (${nv} vertices)`);
  const an = analyze(geo.positions, geo.indices, { crease: o.crease ?? 32 });
  assert.ok(an.stats.triangles > 0, `${label}: no triangles`);
  assert.equal(an.stats.open, 0, `${label}: open edges`);
  assert.equal(an.stats.nonManifold, 0, `${label}: non-manifold edges`);
  assert.equal(an.stats.degenerate, 0, `${label}: degenerate triangles`);
  assert.equal(an.stats.nonFinite, 0, `${label}: non-finite vertices`);
  const topo = topology(an);
  assert.equal(topo.border, 0, `${label}: border edges (independent count)`);
  assert.equal(topo.crowded, 0, `${label}: edges with more than two faces (independent count)`);
  assert.equal(topo.misoriented, 0, `${label}: neighbouring faces wind in opposite senses`);
  assert.equal(topo.euler, o.euler ?? 2, `${label}: Euler characteristic V - E + F (V ${topo.V}, E ${topo.E}, F ${topo.F})`);
  const volume = signedVolume(geo);
  assert.ok(volume > 0, `${label}: signed volume ${volume} is not positive, so the faces point inward`);
  return { an, topo, volume };
}

/** The same geo with its triangles in another order and each triangle rotated (winding kept). */
export function shuffleTriangles(geo, rng) {
  const tris = [];
  for (let t = 0; t < geo.indices.length; t += 3) {
    const r = rng.int(0, 2);
    tris.push([geo.indices[t + r], geo.indices[t + ((r + 1) % 3)], geo.indices[t + ((r + 2) % 3)]]);
  }
  return { positions: geo.positions, indices: Uint32Array.from(rng.shuffle(tris).flat()), rims: geo.rims };
}

/** The same geo with its vertices stored in another order. */
export function shuffleVertices(geo, rng) {
  const nv = geo.positions.length / 3;
  const order = rng.shuffle(Array.from({ length: nv }, (_, i) => i));   // new slot -> old vertex
  const where = new Uint32Array(nv);
  const positions = new Float32Array(geo.positions.length);
  order.forEach((old, slot) => { where[old] = slot; positions.set(geo.positions.subarray(3 * old, 3 * old + 3), 3 * slot); });
  return { positions, indices: Uint32Array.from(geo.indices, (i) => where[i]), rims: geo.rims };
}

/** A canonical, order-independent description of the edges of an analysis: sorted "x,y,z|x,y,z" strings. */
export function edgeKeys(an, list) {
  const P = an.P;
  const pt = (i) => `${P[3 * i]},${P[3 * i + 1]},${P[3 * i + 2]}`;
  const out = [];
  for (let i = 0; i < list.length; i += 4) {
    const a = pt(list[i]), b = pt(list[i + 1]);
    out.push(a < b ? `${a}|${b}` : `${b}|${a}`);
  }
  return out.sort();
}
