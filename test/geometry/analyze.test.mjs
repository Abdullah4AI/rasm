// analyze(): welding, edge classification, chains, arc lengths and normals.

import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, segmentsOf, strokeSegments, SEG_STRIDE, HARD, SMOOTH, MARK } from '../../skills/rasm/engine/src/edges.js';
import * as S2 from '../../skills/rasm/engine/src/shapes.js';
import * as S3 from '../../skills/rasm/engine/src/solids.js';
import { mulberry32, close, topology, shuffleTriangles, shuffleVertices, edgeKeys, starPolygon, TAU } from './helpers.mjs';

/** A varied set of meshes: flat-faced, curved, with fillets, with holes, swept. */
function zoo(rng) {
  const hole = S2.circle(0.25, 12);
  return {
    box: S3.extrude(S2.rect(2, 1), 1),
    'rounded box': S3.extrude(S2.rrect(3, 2, 0.4), 1, { round: 0.2, roundBottom: 0.1 }),
    plate: S3.extrude(S2.rect(4, 3).hole(hole, 1, 0.5).hole(hole, -1, -0.5), 0.4, { round: 0.05 }),
    blob: S3.extrude(S2.poly(starPolygon(rng, 17, 0.6, 1)), 0.7, { taper: 0.05 }),
    gear: S3.extrude(S2.gear(14, 1.2).hole(S2.circle(0.3, 16)), 0.3),
    sphere: S3.sphere(1, 24),
    dome: S3.dome(1, 24),
    cone: S3.cone(1, 2, { seg: 24 }),
    frustum: S3.cone(1, 2, { r2: 0.4, seg: 24 }),
    pyramid: S3.cone(1, 2, { sides: 5 }),
    torus: S3.torus(2, 0.5, { seg: 32, tube: 12 }),
    capsule: S3.capsule(0.5, 3, 24),
    wedge: S3.wedge(2, 3, 1),
    vase: S3.lathe([[0.6, 0], [1, 0.6], [0.5, 1.6], [0.7, 2]], { seg: 24 }),
    pipe: S3.tube([[0, 0, 0], [2, 0, 0], [2, 2, 1], [0, 2, 2]], 0.2, { seg: 10 }),
    rail: S3.sweep(S2.rrect(0.4, 0.2, 0.05, 3), [[0, 0, 0], [1, 0, 1], [3, 1, 1]]),
  };
}

test('edge classification does not depend on the order of triangles or of vertices', () => {
  const rng = mulberry32(41);
  for (const [name, geo] of Object.entries(zoo(rng))) {
    const base = analyze(geo.positions, geo.indices);
    const hard = edgeKeys(base, base.hard), smooth = edgeKeys(base, base.smooth);
    for (let k = 0; k < 4; k++) {
      let g = geo;
      if (k !== 1) g = shuffleTriangles(g, rng);
      if (k !== 0) g = shuffleVertices(g, rng);
      const an = analyze(g.positions, g.indices);
      assert.deepEqual(edgeKeys(an, an.hard), hard, `${name}: hard edges after shuffle ${k}`);
      assert.deepEqual(edgeKeys(an, an.smooth), smooth, `${name}: smooth edges after shuffle ${k}`);
      for (const key of ['vertices', 'triangles', 'degenerate', 'open', 'nonManifold', 'hard', 'smooth']) {
        assert.equal(an.stats[key], base.stats[key], `${name}: stats.${key} after shuffle ${k}`);
      }
    }
    // an indexed mesh and the same triangles as a soup (no index) give the same edges
    const soup = new Float32Array(geo.indices.length * 3);
    for (let i = 0; i < geo.indices.length; i++) soup.set(geo.positions.subarray(3 * geo.indices[i], 3 * geo.indices[i] + 3), 3 * i);
    const an = analyze(soup, null);
    assert.deepEqual(edgeKeys(an, an.hard), hard, `${name}: hard edges as a soup`);
    assert.deepEqual(edgeKeys(an, an.smooth), smooth, `${name}: smooth edges as a soup`);
  }
});

test('every undirected edge is hard, smooth or flat, and the three counts add up', () => {
  const rng = mulberry32(42);
  for (const [name, geo] of Object.entries(zoo(rng))) {
    const an = analyze(geo.positions, geo.indices);
    const topo = topology(an);
    const hard = edgeKeys(an, an.hard), smooth = edgeKeys(an, an.smooth);
    assert.equal(new Set(hard).size, hard.length, `${name}: no hard edge is listed twice`);
    assert.equal(new Set(smooth).size, smooth.length, `${name}: no smooth edge is listed twice`);
    assert.equal(hard.filter((k) => smooth.includes(k)).length, 0, `${name}: no edge is both hard and smooth`);
    assert.ok(hard.length + smooth.length <= topo.E, `${name}: classified edges ${hard.length + smooth.length} of ${topo.E}`);
    assert.equal(an.stats.hard, an.hard.length / 4);
    assert.equal(an.stats.smooth, an.smooth.length / 4);
    // the two "opposite" vertices of an edge are the third corners of its two faces: never on the edge itself
    for (const list of [an.hard, an.smooth]) {
      for (let i = 0; i < list.length; i += 4) {
        assert.ok(list[i] !== list[i + 1], `${name}: an edge joins two different vertices`);
        assert.ok(list[i + 2] !== list[i] && list[i + 2] !== list[i + 1] && list[i + 3] !== list[i] && list[i + 3] !== list[i + 1], `${name}: opposite vertices are off the edge`);
      }
    }
  }
});

test('known shapes have the expected creases', () => {
  const count = (geo, crease) => { const an = analyze(geo.positions, geo.indices, { crease }); return [an.stats.hard, an.stats.smooth]; };
  assert.deepEqual(count(S3.extrude(S2.rect(2, 1), 1)), [12, 0], 'a box has 12 hard edges; its face diagonals are flat');
  assert.deepEqual(count(S3.wedge(2, 3, 1)), [9, 0], 'a wedge has 9 hard edges');
  assert.deepEqual(count(S3.cone(1, 2, { sides: 4 })), [8, 0], 'a square pyramid has 8 hard edges');
  // a 24-sided cylinder: the two rims are hard, the 24 uprights are smooth (15 degrees each)
  assert.deepEqual(count(S3.extrude(S2.circle(1, 24), 2)), [48, 24]);
  // crease angle decides: at 10 degrees the uprights are hard too, at 100 degrees nothing is
  assert.deepEqual(count(S3.extrude(S2.circle(1, 24), 2), 10), [72, 0]);
  assert.deepEqual(count(S3.extrude(S2.circle(1, 24), 2), 100), [0, 72]);
  assert.equal(count(S3.sphere(1, 32))[0], 0, 'a sphere has no hard edge');
  assert.equal(count(S3.torus(2, 0.5))[0], 0, 'a torus has no hard edge');
});

test('chains cover every hard edge exactly once and only break at junctions', () => {
  const rng = mulberry32(43);
  for (const [name, geo] of Object.entries(zoo(rng))) {
    for (const g of [geo, shuffleTriangles(geo, rng)]) {
      const an = analyze(g.positions, g.indices);
      const HN = an.hard.length / 4;
      const seen = new Uint8Array(HN);
      const deg = new Map();
      for (let i = 0; i < HN; i++) for (const v of [an.hard[4 * i], an.hard[4 * i + 1]]) deg.set(v, (deg.get(v) || 0) + 1);
      for (const ch of an.chains) {
        assert.equal(ch.verts.length, ch.edges.length + 1, `${name}: a chain of n edges has n + 1 vertices`);
        assert.ok(ch.edges.length >= 1);
        ch.edges.forEach((e, i) => {
          assert.ok(e >= 0 && e < HN && !seen[e], `${name}: hard edge ${e} is used once`);
          seen[e] = 1;
          const a = an.hard[4 * e], b = an.hard[4 * e + 1];
          assert.ok((a === ch.verts[i] && b === ch.verts[i + 1]) || (b === ch.verts[i] && a === ch.verts[i + 1]), `${name}: a chain follows its edges end to end`);
        });
        assert.equal(ch.closed, ch.verts[0] === ch.verts[ch.verts.length - 1], `${name}: closed flag`);
        for (let i = 1; i + 1 < ch.verts.length; i++) assert.equal(deg.get(ch.verts[i]), 2, `${name}: a chain does not run through a junction`);
        if (!ch.closed) for (const end of [ch.verts[0], ch.verts[ch.verts.length - 1]]) assert.notEqual(deg.get(end), 2, `${name}: an open chain ends at a junction or a loose end`);
      }
      assert.equal(seen.reduce((s, v) => s + v, 0), HN, `${name}: every hard edge is in a chain`);
    }
  }
  // a cylinder's two rims are two closed chains of 24 edges; a box is 12 chains of one edge (every corner is a junction)
  const cyl = analyze(...Object.values(S3.extrude(S2.circle(1, 24), 2)).slice(0, 2));
  assert.deepEqual(cyl.chains.map((c) => [c.edges.length, c.closed]), [[24, true], [24, true]]);
  const box = analyze(...Object.values(S3.extrude(S2.rect(1, 1), 1)).slice(0, 2));
  assert.deepEqual(box.chains.map((c) => c.edges.length), new Array(12).fill(1));
});

test('segmentsOf: arc length grows along each chain and ends at the chain length', () => {
  const rng = mulberry32(44);
  for (const [name, geo] of Object.entries(zoo(rng))) {
    const an = analyze(geo.positions, geo.indices);
    const rows = segmentsOf(an);
    assert.equal(rows.length % SEG_STRIDE, 0);
    assert.equal(rows.length / SEG_STRIDE, an.stats.hard + an.stats.smooth, `${name}: one row per drawable edge`);
    const byChain = new Map();
    for (let r = 0; r < rows.length; r += SEG_STRIDE) {
      const row = rows.subarray(r, r + SEG_STRIDE);
      for (const v of row) assert.ok(Number.isFinite(v));
      const id = row[15];
      if (!byChain.has(id)) byChain.set(id, []);
      byChain.get(id).push(row);
      const len = Math.hypot(row[3] - row[0], row[4] - row[1], row[5] - row[2]);
      assert.ok(len > 0, `${name}: no zero-length segment`);
      close(row[13] - row[12], len, 1e-4 * (1 + len), `${name}: arcB - arcA is the length of the segment`);
    }
    assert.equal(byChain.size, an.chains.length + an.stats.smooth, `${name}: every chain and every smooth edge has its own id`);
    let hardRows = 0;
    for (const list of byChain.values()) {
      const kind = list[0][16];
      assert.ok(kind === HARD || kind === SMOOTH);
      if (kind === SMOOTH) assert.equal(list.length, 1);
      else hardRows += list.length;
      assert.equal(list[0][12], 0, `${name}: a chain starts at arc 0`);
      for (let i = 0; i < list.length; i++) {
        assert.equal(list[i][16], kind, `${name}: one kind per chain`);
        assert.ok(list[i][13] > list[i][12], `${name}: arc length increases`);
        if (i) {
          assert.equal(list[i][12], list[i - 1][13], `${name}: each segment starts where the previous one ended`);
          // ... in space too
          close(Math.hypot(list[i][0] - list[i - 1][3], list[i][1] - list[i - 1][4], list[i][2] - list[i - 1][5]), 0, 1e-6, `${name}: segments join up`);
        }
        assert.equal(list[i][14], list[0][14], `${name}: one chain length per chain`);
      }
      close(list[list.length - 1][13], list[0][14], 1e-4 * (1 + list[0][14]), `${name}: the last arc length equals the chain length`);
    }
    assert.equal(hardRows, an.stats.hard);
  }
});

test('strokeSegments: arc lengths for an author-drawn polyline', () => {
  const pts = [[0, 0, 0], [3, 0, 0], [3, 4, 0], [3, 4, 0], [3, 4, 12]];
  const open = strokeSegments(pts, { chainId: 7 });
  assert.equal(open.length / SEG_STRIDE, 3, 'the repeated point makes no segment');
  assert.deepEqual([...open.subarray(12, 17)], [0, 3, 19, 7, MARK]);
  assert.deepEqual([...open.subarray(SEG_STRIDE + 12, SEG_STRIDE + 17)], [3, 7, 19, 7, MARK]);
  assert.deepEqual([...open.subarray(2 * SEG_STRIDE + 12, 2 * SEG_STRIDE + 17)], [7, 19, 19, 7, MARK]);
  const closed = strokeSegments([[0, 0, 0], [3, 0, 0], [3, 4, 0]], { closed: true });
  assert.equal(closed.length / SEG_STRIDE, 3);
  assert.equal(closed[2 * SEG_STRIDE + 13], 12, 'a closed stroke includes the closing segment');
  assert.equal(strokeSegments([[1, 1, 1]]).length, 0);
});

test('normals are unit length, follow the faces, and smooth across gentle edges only', () => {
  const rng = mulberry32(45);
  for (const [name, geo] of Object.entries(zoo(rng))) {
    const an = analyze(geo.positions, geo.indices);
    assert.equal(an.normals.length, an.tri.length * 3);
    assert.equal(an.faceNormals.length, an.tri.length);
    for (let t = 0; t < an.tri.length / 3; t++) {
      const fn = an.faceNormals.subarray(3 * t, 3 * t + 3);
      close(Math.hypot(fn[0], fn[1], fn[2]), 1, 1e-5, `${name}: unit face normal`);
      for (let e = 0; e < 3; e++) {
        const n = an.normals.subarray(9 * t + 3 * e, 9 * t + 3 * e + 3);
        close(Math.hypot(n[0], n[1], n[2]), 1, 1e-5, `${name}: unit corner normal`);
        // a corner normal blends faces within the crease angle of this face, so it stays within that angle of it
        assert.ok(n[0] * fn[0] + n[1] * fn[1] + n[2] * fn[2] > Math.cos((32 * Math.PI) / 180) - 1e-4, `${name}: corner normal stays near its face`);
      }
    }
  }
  // a box is flat shaded: corner normals are the face normals, and they point outward along one axis
  const box = S3.extrude(S2.rect(2, 4), 6);
  const an = analyze(box.positions, box.indices);
  for (let t = 0; t < an.tri.length / 3; t++) {
    const centre = [0, 1, 2].map((c) => (an.P[3 * an.tri[3 * t] + c] + an.P[3 * an.tri[3 * t + 1] + c] + an.P[3 * an.tri[3 * t + 2] + c]) / 3 - [0, 0, 3][c]);
    for (let e = 0; e < 3; e++) {
      const n = [...an.normals.subarray(9 * t + 3 * e, 9 * t + 3 * e + 3)];
      assert.equal(n.filter((v) => Math.abs(v) > 0.999).length, 1, 'axis-aligned');
      assert.ok(n[0] * centre[0] + n[1] * centre[1] + n[2] * centre[2] > 0, 'outward');
    }
  }
  // a sphere is smooth shaded: corner normals point along the radius
  const ball = S3.sphere(2, 48);
  const sp = analyze(ball.positions, ball.indices);
  for (let t = 0; t < sp.tri.length / 3; t++) {
    for (let e = 0; e < 3; e++) {
      const v = sp.tri[3 * t + e];
      const r = [sp.P[3 * v], sp.P[3 * v + 1], sp.P[3 * v + 2] - 2];
      const n = sp.normals.subarray(9 * t + 3 * e, 9 * t + 3 * e + 3);
      assert.ok((n[0] * r[0] + n[1] * r[1] + n[2] * r[2]) / 2 > 0.995, 'radial normal');
    }
  }
});

test('welding joins vertices that are much closer than the tolerance, wherever they fall', () => {
  // Two triangles share an edge, but each has its own copy of the two shared corners, a hair apart.
  // Whatever the coordinates, the shared edge must be recognised as shared (no open edge in the middle).
  const rng = mulberry32(46);
  for (let k = 0; k < 4000; k++) {
    const size = 10 ** rng.range(-2, 2);
    const p = () => [rng.range(-1, 1) * size, rng.range(-1, 1) * size, rng.range(-1, 1) * size];
    const a = p(), b = p(), c = p(), d = p();
    const diag = Math.hypot(...[0, 1, 2].map((i) => Math.max(a[i], b[i], c[i], d[i]) - Math.min(a[i], b[i], c[i], d[i])));
    const nudge = (q) => q.map((v) => v + rng.range(-1, 1) * diag * 2e-7);       // 1% of the default weld tolerance
    const positions = Float32Array.from([...a, ...b, ...c, ...nudge(b), ...nudge(a), ...d]);
    const an = analyze(positions, null);
    if (an.stats.triangles < 2) continue;                                        // a random sliver: nothing to check
    assert.equal(an.stats.vertices, 4, `two triangles, four distinct corners (case ${k})`);
    assert.equal(an.stats.open, 4, `the shared edge is not open (case ${k})`);
  }
  // an explicit weld tolerance is honoured
  const far = Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 1.001, 0, 0, 0, 1.001, 0, 1, 1, 0]);
  assert.equal(analyze(far, null).stats.vertices, 6);
  assert.equal(analyze(far, null, { weld: 0.01 }).stats.vertices, 4);
});

test('broken input is counted, not thrown', () => {
  assert.equal(analyze(new Float32Array(0), null).stats.triangles, 0);
  assert.equal(analyze(new Float32Array(0), new Uint32Array(0)).chains.length, 0);
  // one triangle: three open edges
  const one = analyze(Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]), null);
  assert.deepEqual([one.stats.triangles, one.stats.open, one.stats.hard, one.stats.nonManifold], [1, 3, 3, 0]);
  // three triangles around one edge: non-manifold, drawn as a hard edge
  const fan = analyze(Float32Array.from([0, 0, 0, 0, 0, 1, 1, 0, 0, -1, 1, 0, -1, -1, 0]), Uint32Array.from([0, 1, 2, 0, 1, 3, 0, 1, 4]));
  assert.equal(fan.stats.nonManifold, 1);
  assert.equal(fan.stats.hard, 7);
  // a NaN vertex spoils its triangle only
  const nan = analyze(Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, NaN, 0, 0]), Uint32Array.from([0, 1, 2, 0, 1, 3]));
  assert.deepEqual([nan.stats.triangles, nan.stats.degenerate, nan.stats.nonFinite], [1, 1, 1]);
  const allBad = analyze(Float32Array.from([NaN, 0, 0, 1, Infinity, 0, 0, 1, NaN]), null);
  assert.deepEqual([allBad.stats.triangles, allBad.stats.nonFinite], [0, 3]);
  // repeated corners and zero-area triangles are dropped and counted
  const flat = analyze(Float32Array.from([0, 0, 0, 1, 0, 0, 2, 0, 0, 0, 1, 0]), Uint32Array.from([0, 1, 2, 0, 0, 3, 0, 1, 3]));
  assert.deepEqual([flat.stats.triangles, flat.stats.degenerate], [1, 2]);
  // `corner` remembers which input vertex each kept corner came from
  const geo = S3.extrude(S2.rect(1, 1), 1);
  const an = analyze(geo.positions, geo.indices);
  for (let i = 0; i < an.tri.length; i++) {
    for (let c = 0; c < 3; c++) assert.equal(an.P[3 * an.tri[i] + c], geo.positions[3 * an.corner[i] + c]);
  }
  // bounds
  assert.deepEqual(an.bounds.min, [-0.5, -0.5, 0]);
  assert.deepEqual(an.bounds.max, [0.5, 0.5, 1]);
  close(an.bounds.diag, Math.sqrt(3), 1e-6);
});

test('a mesh turned in space keeps its creases', () => {
  // rotating a solid changes every coordinate; the set of hard and smooth edges must not change in size
  const rng = mulberry32(47);
  for (const [name, geo] of Object.entries(zoo(rng))) {
    const base = analyze(geo.positions, geo.indices);
    for (let k = 0; k < 3; k++) {
      const a = rng.range(0, TAU), b = rng.range(0, TAU), ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
      const turned = S3.mapGeo(geo, (x, y, z) => { const x1 = x * ca - y * sa, y1 = x * sa + y * ca; return [x1 * cb + z * sb + 3, y1 - 2, -x1 * sb + z * cb + 1]; });
      const an = analyze(turned.positions, turned.indices);
      assert.deepEqual([an.stats.vertices, an.stats.triangles, an.stats.open, an.stats.nonManifold, an.stats.degenerate],
        [base.stats.vertices, base.stats.triangles, base.stats.open, base.stats.nonManifold, base.stats.degenerate], `${name}: topology after a rotation`);
      assert.equal(an.stats.hard, base.stats.hard, `${name}: hard edges after a rotation`);
    }
  }
});

test('a crease that dips a little under the angle part of the way along is drawn as one line', () => {
  // A folded strip along x. The fold angle is set per piece, so the ridge is a straight run of edges with different angles.
  const ridge = (angles) => {
    const pos = [], idx = [];
    angles.forEach((deg, i) => {
      const half = (deg / 2) * (Math.PI / 180), c = Math.cos(half), s = Math.sin(half), b = pos.length / 3;
      pos.push(i, 0, 0, i + 1, 0, 0, i, -c, -s, i + 1, -c, -s, i, c, -s, i + 1, c, -s);       // ridge 0 1, left 2 3, right 4 5
      idx.push(b, b + 1, b + 5, b, b + 5, b + 4, b, b + 2, b + 3, b, b + 3, b + 1);
    });
    return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
  };
  const onRidge = (geo, crease) => {
    const an = analyze(geo.positions, geo.indices, { crease });
    const xs = [];
    for (let i = 0; i < an.hard.length; i += 4) {
      const a = an.hard[i], b = an.hard[i + 1];
      if (an.P[3 * a + 1] === 0 && an.P[3 * b + 1] === 0 && an.P[3 * a] !== an.P[3 * b]) xs.push(Math.min(an.P[3 * a], an.P[3 * b]));
    }
    return xs.sort((p, q) => p - q);
  };
  const rng = mulberry32(48);
  // 40 is a crease at the default 32 degrees; 28, 27 and 22 are not, but they carry the crease on; 18 is too flat to count
  const strip = ridge([40, 40, 28, 27, 40, 22, 40, 18, 40]);
  assert.deepEqual(onRidge(strip, 32), [0, 1, 2, 3, 4, 5, 6, 8]);
  assert.deepEqual(onRidge(shuffleVertices(shuffleTriangles(strip, rng), rng), 32), [0, 1, 2, 3, 4, 5, 6, 8], 'whatever order the mesh is stored in');
  // nothing is a crease by being nearly one: with no true crease to continue, a 28 degree fold stays smooth
  assert.deepEqual(onRidge(ridge([28, 28, 28, 28]), 32), []);
  assert.deepEqual(onRidge(ridge([28, 28, 28, 28]), 25), [0, 1, 2, 3]);
  // ... and a crease does not spread sideways: the 30 degree uprights of a 12-sided cylinder do not join its rims
  const cyl = S3.extrude(S2.circle(1, 12), 2);
  assert.equal(analyze(cyl.positions, cyl.indices).stats.hard, 24);
});

test('a short crease cannot pull a long run of faint edges into a line (stray lines along fillets)', () => {
  // a folded strip whose pieces have their own lengths: [length, fold angle]
  const ridge = (pieces) => {
    const pos = [], idx = [];
    let x = 0;
    for (const [l, deg] of pieces) {
      const half = (deg / 2) * (Math.PI / 180), c = Math.cos(half), s = Math.sin(half), b = pos.length / 3;
      pos.push(x, 0, 0, x + l, 0, 0, x, -c, -s, x + l, -c, -s, x, c, -s, x + l, c, -s);
      idx.push(b, b + 1, b + 5, b, b + 5, b + 4, b, b + 2, b + 3, b, b + 3, b + 1);
      x += l;
    }
    return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
  };
  const ridgeLength = (geo) => {
    const an = analyze(geo.positions, geo.indices, { crease: 32 });
    let l = 0;
    for (let i = 0; i < an.hard.length; i += 4) {
      const a = an.hard[i], b = an.hard[i + 1];
      if (an.P[3 * a + 1] === 0 && an.P[3 * b + 1] === 0) l += Math.abs(an.P[3 * a] - an.P[3 * b]);
    }
    return l;
  };
  // a 0.01 crease followed by 3 units of 22 degree folds: only the crease is drawn
  close(ridgeLength(ridge([[0.01, 40], ...Array(30).fill([0.1, 22])])), 0.01, 1e-6);
  // a long crease still bridges a short dip, from either side
  close(ridgeLength(ridge([[1, 40], [0.5, 25], [0.5, 25], [1, 40]])), 3, 1e-6);
  close(ridgeLength(ridge([[1, 40], [0.5, 25], [0.5, 25]])), 2, 1e-6);
  // a filleted organic outline: one rim, not extra lines along the fillet
  const pebble = S3.extrude(S2.spline([[0.52, 0.04], [0.76, 0.57], [0.36, 1.11], [-0.23, 0.96], [-0.63, 0.31], [-1.41, -0.01], [-0.4, -0.32], [-0.3, -1.11], [0.36, -1.26], [0.66, -0.41]]), 0.5, { round: 0.1 });
  const an = analyze(pebble.positions, pebble.indices, { crease: 32 });
  const before = analyze(pebble.positions, pebble.indices, { crease: 32 * 0.6 + 1e-9 }).stats.hard;
  let promoted = 0;
  for (let i = 0; i < an.hard.length; i += 4) {
    const c0 = an.hard[i + 2], c1 = an.hard[i + 3];
    if (c0 === c1) continue;
    const a = an.hard[i], b = an.hard[i + 1];
    const n = (o) => { const u = [0, 1, 2].map((q) => an.P[3 * b + q] - an.P[3 * a + q]), v = [0, 1, 2].map((q) => an.P[3 * o + q] - an.P[3 * a + q]); const w = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; const l = Math.hypot(...w); return w.map((q) => q / l); };
    const n0 = n(c0), n1 = n(c1), d = -(n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2]);
    if (d > Math.cos(32 * Math.PI / 180)) promoted++;
  }
  assert.ok(promoted <= 12 && before > 100, `${promoted} faint fillet edges drawn as creases`);
});
