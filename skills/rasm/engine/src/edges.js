// Mesh analysis: weld vertices, find which edges are worth drawing, chain them into strokes,
// and compute smooth-by-angle normals. Pure functions on plain arrays (no three.js), so Node can test them.
//
// Edge kinds
//   HARD   (0)  the two faces meet at more than `crease` degrees, or the edge is open (one face). Always drawn.
//   SMOOTH (1)  the surface is curved here. Drawn only while it is a contour (one face toward the eye, one away),
//               which the line shader decides per frame from the two opposite vertices c0 and c1.
//   MARK   (2)  a stroke the author drew. Always drawn. (Made in lines.js, not here.)

export const HARD = 0;
export const SMOOTH = 1;
export const MARK = 2;

const DEG = Math.PI / 180;

/**
 * @param {ArrayLike<number>} positions  xyz triples
 * @param {ArrayLike<number>|null} indices  triangle indices, or null for a triangle soup
 * @param {{crease?: number, weld?: number}} opts  crease angle in degrees; weld tolerance in model units
 */
export function analyze(positions, indices, opts = {}) {
  const crease = opts.crease ?? 32;
  const nv = Math.floor(positions.length / 3);
  const idx = indices || Uint32Array.from({ length: nv }, (_, i) => i);

  // ---- bounds, weld tolerance
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let bad = 0;
  for (let i = 0; i < nv; i++) {
    const x = positions[3 * i], y = positions[3 * i + 1], z = positions[3 * i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) { bad++; continue; }
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  if (nv === 0 || bad === nv) {
    return empty(bad);
  }
  const diag = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) || 1;
  const tol = opts.weld ?? diag * 2e-5;
  const inv = 1 / tol;

  // ---- weld by quantised position
  const map = new Uint32Array(nv);
  const P = [];
  const seen = new Map();
  for (let i = 0; i < nv; i++) {
    const x = positions[3 * i], y = positions[3 * i + 1], z = positions[3 * i + 2];
    if (!Number.isFinite(x + y + z)) { map[i] = 0xffffffff; continue; }
    const key = `${Math.round(x * inv)},${Math.round(y * inv)},${Math.round(z * inv)}`;
    let id = seen.get(key);
    if (id === undefined) { id = P.length / 3; seen.set(key, id); P.push(x, y, z); }
    map[i] = id;
  }
  const W = P.length / 3;

  // ---- triangles (drop degenerate ones), face normals
  const tri = [];
  const corner = [];   // for every kept triangle corner, the index of the vertex it came from (to carry attributes over)
  const fn = [];
  const farea = [];
  let degenerate = 0;
  for (let t = 0; t + 2 < idx.length; t += 3) {
    const a = map[idx[t]], b = map[idx[t + 1]], c = map[idx[t + 2]];
    if (a === 0xffffffff || b === 0xffffffff || c === 0xffffffff || a === b || b === c || a === c) { degenerate++; continue; }
    const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
    const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < tol * tol) { degenerate++; continue; }
    nx /= len; ny /= len; nz /= len;
    tri.push(a, b, c); corner.push(idx[t], idx[t + 1], idx[t + 2]); fn.push(nx, ny, nz); farea.push(len * 0.5);
  }
  const T = tri.length / 3;

  // ---- edge table
  const edges = new Map(); // key -> [a, b, face0, opp0, face1, opp1, count]
  for (let t = 0; t < T; t++) {
    for (let e = 0; e < 3; e++) {
      const a = tri[3 * t + e], b = tri[3 * t + ((e + 1) % 3)], o = tri[3 * t + ((e + 2) % 3)];
      const lo = a < b ? a : b, hi = a < b ? b : a;
      const key = lo * W + hi;
      const rec = edges.get(key);
      if (!rec) edges.set(key, [lo, hi, t, o, -1, -1, 1]);
      else { if (rec[6] === 1) { rec[4] = t; rec[5] = o; } rec[6]++; }
    }
  }

  const cosCrease = Math.cos(crease * DEG);
  const hard = [];   // [a, b, c0, c1]
  const smooth = [];
  let open = 0, nonManifold = 0;
  for (const rec of edges.values()) {
    const [a, b, f0, o0, f1, o1, count] = rec;
    if (count === 1) { hard.push(a, b, o0, o0); open++; continue; }
    if (count > 2) nonManifold++;
    const d = fn[3 * f0] * fn[3 * f1] + fn[3 * f0 + 1] * fn[3 * f1 + 1] + fn[3 * f0 + 2] * fn[3 * f1 + 2];
    if (count > 2 || d < cosCrease) hard.push(a, b, o0, o1);
    else if (d < 0.99999999) smooth.push(a, b, o0, o1); // exactly coplanar neighbours can never form a contour
  }

  // ---- chain hard edges into strokes (for dashes and draw-on)
  const HN = hard.length / 4;
  const vdeg = new Uint32Array(W);
  for (let i = 0; i < HN; i++) { vdeg[hard[4 * i]]++; vdeg[hard[4 * i + 1]]++; }
  const voff = new Uint32Array(W + 1);
  for (let i = 0; i < W; i++) voff[i + 1] = voff[i] + vdeg[i];
  const vfill = new Uint32Array(W);
  const vedge = new Uint32Array(voff[W]);
  for (let i = 0; i < HN; i++) {
    const a = hard[4 * i], b = hard[4 * i + 1];
    vedge[voff[a] + vfill[a]++] = i; vedge[voff[b] + vfill[b]++] = i;
  }
  const used = new Uint8Array(HN);
  const chains = []; // each: { verts:[...], edges:[...], closed }
  const walk = (startV, startE) => {
    const verts = [startV], es = [];
    let v = startV, e = startE;
    for (;;) {
      used[e] = 1; es.push(e);
      v = hard[4 * e] === v ? hard[4 * e + 1] : hard[4 * e];
      verts.push(v);
      if (vdeg[v] !== 2) break;
      const e0 = vedge[voff[v]], e1 = vedge[voff[v] + 1];
      const next = e0 === e ? e1 : e0;
      if (used[next]) break;
      e = next;
    }
    chains.push({ verts, edges: es, closed: verts[0] === verts[verts.length - 1] });
  };
  for (let v = 0; v < W; v++) {
    if (vdeg[v] === 0 || vdeg[v] === 2) continue;
    for (let k = voff[v]; k < voff[v + 1]; k++) if (!used[vedge[k]]) walk(v, vedge[k]);
  }
  for (let i = 0; i < HN; i++) if (!used[i]) walk(hard[4 * i], i);

  // ---- smooth-by-angle corner normals
  const fdeg = new Uint32Array(W);
  for (let i = 0; i < tri.length; i++) fdeg[tri[i]]++;
  const foff = new Uint32Array(W + 1);
  for (let i = 0; i < W; i++) foff[i + 1] = foff[i] + fdeg[i];
  const ffill = new Uint32Array(W);
  const vface = new Uint32Array(foff[W]);
  for (let t = 0; t < T; t++) for (let e = 0; e < 3; e++) { const v = tri[3 * t + e]; vface[foff[v] + ffill[v]++] = t; }
  const normals = new Float32Array(T * 9);
  for (let t = 0; t < T; t++) {
    const nx = fn[3 * t], ny = fn[3 * t + 1], nz = fn[3 * t + 2];
    for (let e = 0; e < 3; e++) {
      const v = tri[3 * t + e];
      let sx = 0, sy = 0, sz = 0;
      for (let k = foff[v]; k < foff[v + 1]; k++) {
        const f = vface[k];
        const d = nx * fn[3 * f] + ny * fn[3 * f + 1] + nz * fn[3 * f + 2];
        if (d >= cosCrease) { const w = farea[f]; sx += fn[3 * f] * w; sy += fn[3 * f + 1] * w; sz += fn[3 * f + 2] * w; }
      }
      const len = Math.hypot(sx, sy, sz) || 1;
      normals[9 * t + 3 * e] = sx / len; normals[9 * t + 3 * e + 1] = sy / len; normals[9 * t + 3 * e + 2] = sz / len;
    }
  }

  return {
    P: Float32Array.from(P), tri: Uint32Array.from(tri), corner: Uint32Array.from(corner), faceNormals: Float32Array.from(fn), normals,
    hard: Uint32Array.from(hard), smooth: Uint32Array.from(smooth), chains,
    bounds: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ], diag },
    stats: { vertices: W, triangles: T, degenerate, open, nonManifold, hard: HN, smooth: smooth.length / 4, nonFinite: bad },
  };
}

function empty(bad) {
  return {
    P: new Float32Array(0), tri: new Uint32Array(0), corner: new Uint32Array(0), faceNormals: new Float32Array(0), normals: new Float32Array(0),
    hard: new Uint32Array(0), smooth: new Uint32Array(0), chains: [],
    bounds: { min: [0, 0, 0], max: [0, 0, 0], diag: 0 },
    stats: { vertices: 0, triangles: 0, degenerate: 0, open: 0, nonManifold: 0, hard: 0, smooth: 0, nonFinite: bad },
  };
}

/**
 * Flatten an analysis into line segments: Float32Array rows of
 *   ax ay az  bx by bz  c0x c0y c0z  c1x c1y c1z  arcA arcB chainLen chainId  kind
 * (17 numbers per segment). Hard edges follow their chain direction so arc length runs along the stroke.
 */
export function segmentsOf(an) {
  const { P, hard, smooth, chains } = an;
  const rows = [];
  let chainId = 0;
  const put = (a, b, c0, c1, arcA, arcB, len, id, kind) => {
    rows.push(P[3 * a], P[3 * a + 1], P[3 * a + 2], P[3 * b], P[3 * b + 1], P[3 * b + 2],
      P[3 * c0], P[3 * c0 + 1], P[3 * c0 + 2], P[3 * c1], P[3 * c1 + 1], P[3 * c1 + 2], arcA, arcB, len, id, kind);
  };
  const dist = (a, b) => Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]);
  for (const ch of chains) {
    let total = 0;
    const lens = ch.edges.map((_, i) => { const l = dist(ch.verts[i], ch.verts[i + 1]); total += l; return l; });
    let arc = 0;
    ch.edges.forEach((e, i) => {
      put(ch.verts[i], ch.verts[i + 1], hard[4 * e + 2], hard[4 * e + 3], arc, arc + lens[i], total, chainId, HARD);
      arc += lens[i];
    });
    chainId++;
  }
  for (let i = 0; i < smooth.length; i += 4) {
    const l = dist(smooth[i], smooth[i + 1]);
    put(smooth[i], smooth[i + 1], smooth[i + 2], smooth[i + 3], 0, l, l, chainId++, SMOOTH);
  }
  return Float32Array.from(rows);
}

/** Segments for an author-drawn polyline (`points` = [[x,y,z], ...]). Same row layout, kind MARK. */
export function strokeSegments(points, { closed = false, chainId = 0 } = {}) {
  const pts = closed ? [...points, points[0]] : points;
  const rows = [];
  let total = 0;
  const lens = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1], pts[i + 1][2] - pts[i][2]);
    lens.push(l); total += l;
  }
  let arc = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    if (lens[i] <= 0) continue;
    const a = pts[i], b = pts[i + 1];
    rows.push(a[0], a[1], a[2], b[0], b[1], b[2], a[0], a[1], a[2], a[0], a[1], a[2], arc, arc + lens[i], total, chainId, MARK);
    arc += lens[i];
  }
  return Float32Array.from(rows);
}

export const SEG_STRIDE = 17;
