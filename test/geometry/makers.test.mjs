// The makers added for "any shape": rbox, loft, surface, polyhedron, and the 3D path helpers.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as S2 from '../../skills/rasm/engine/src/shapes.js';
import * as S3 from '../../skills/rasm/engine/src/solids.js';
import { analyze } from '../../skills/rasm/engine/src/edges.js';
import { mulberry32, close, near, area2, convexPolygon, assertClosed, signedVolume, surfaceArea, topology, TAU, DEG } from './helpers.mjs';

const kappa = (n) => (n / 2) * Math.sin(TAU / n);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], (a[2] ?? 0) - (b[2] ?? 0));
const pathLength = (pts) => pts.slice(1).reduce((s, p, i) => s + dist(p, pts[i]), 0);
const vertices = (geo) => Array.from({ length: geo.positions.length / 3 }, (_, i) => [...geo.positions.subarray(3 * i, 3 * i + 3)]);

// ---------------------------------------------------------------- rbox

test('rbox: every vertex lies on the true rounded box, and the volume is the box plus its rounding', () => {
  const rng = mulberry32(71);
  for (let k = 0; k < 150; k++) {
    const w = rng.range(0.3, 6), d = rng.range(0.3, 6), h = rng.range(0.3, 6);
    const least = Math.min(w, d, h) / 2;
    const mode = rng.int(0, 3);
    const asked = mode === 0 ? least : mode === 1 ? least * rng.range(1.1, 5) : least * rng.range(0.05, 0.95);
    const r = Math.min(asked, least);
    const seg = rng.int(1, 12);
    const what = `#${k} rbox(${w}, ${d}, ${h}, ${asked}) seg ${seg}`;
    const geo = S3.rbox(w, d, h, asked, { seg });
    const { volume, an } = assertClosed(geo, what);
    const b = S3.geoBounds(geo);
    for (const [got, want] of [[b.min[0], -w / 2], [b.max[0], w / 2], [b.min[1], -d / 2], [b.max[1], d / 2], [b.min[2], 0], [b.max[2], h]]) close(got, want, 1e-5, `${what}: bounds`);
    // the surface is everything at distance r from the box left when r is shaved off every side
    const hx = w / 2 - r, hy = d / 2 - r;
    for (const p of vertices(geo)) {
      const q = [Math.max(-hx, Math.min(hx, p[0])), Math.max(-hy, Math.min(hy, p[1])), Math.max(r, Math.min(h - r, p[2]))];
      close(dist(p, q), r, 1e-5 * (1 + r), `${what}: vertex ${p} is on the surface`);
    }
    const a = w - 2 * r, bb = d - 2 * r, c = h - 2 * r;
    const exact = a * bb * c + 2 * r * (a * bb + bb * c + c * a) + Math.PI * r * r * (a + bb + c) + (4 / 3) * Math.PI * r ** 3;
    assert.ok(volume < exact * (1 + 1e-6), `${what}: an inscribed mesh is no bigger than the true solid`);
    if (seg >= 3) near(volume, exact, seg >= 6 ? 0.03 : 0.12, `${what}: volume`);
    else assert.ok(volume > exact * 0.3, `${what}: volume`);
    if (seg >= 4) assert.equal(an.stats.hard, 0, `${what}: no hard edge anywhere`);
  }
});

test('rbox: rims outline the flat faces, and vanish with them', () => {
  const on = (geo, loop) => loop.every((p) => vertices(geo).some((v) => dist(v, p) < 1e-5));
  const full = S3.rbox(4, 3, 2, 0.5);
  assert.equal(full.rims.length, 6);
  for (const rim of full.rims) { assert.equal(rim.length, 4); assert.ok(on(full, rim), 'rim corners are mesh vertices'); }
  // the top rim is the top face: 3 by 2 at z = 2
  const top = full.rims[0];
  assert.ok(top.every((p) => p[2] === 2));
  close(Math.abs(area2(top)), 3 * 2, 1e-9);
  assert.equal(S3.rbox(4, 3, 2, 0.5, { rims: 'top' }).rims.length, 1);
  assert.equal(S3.rbox(4, 3, 2, 0.5, { rims: false }).rims.length, 0);
  // r = half the height: no flat sides left, only top and bottom
  assert.equal(S3.rbox(4, 3, 2, 1).rims.length, 2);
  // a ball has no flat face at all
  const ball = S3.rbox(2, 2, 2, 1, { seg: 12 });
  assert.equal(ball.rims.length, 0);
  near(assertClosed(ball, 'ball').volume, (4 / 3) * Math.PI, 0.02);
  // a capsule lying along x
  near(assertClosed(S3.rbox(6, 2, 2, 1, { seg: 12 }), 'capsule').volume, Math.PI * 4 + (4 / 3) * Math.PI, 0.02);
  assert.throws(() => S3.rbox(1, 1, 0, 0.1), /rasm: rbox height must be greater than 0/);
  assert.throws(() => S3.rbox(1, 1, 1, 0), /rasm: rbox radius must be greater than 0/);
  assert.throws(() => S3.rbox(1, NaN, 1, 0.1), /rasm: rbox depth must be a finite number/);
  assert.throws(() => S3.rbox(1, 1, 1, 0.1, { seg: 0 }), /rasm: rbox seg/);
});

// ---------------------------------------------------------------- loft

test('loft: prisms, frustums and pyramids come out exact', () => {
  const rng = mulberry32(72);
  for (let k = 0; k < 120; k++) {
    const shape = rng.pick([S2.rect(2, 1), S2.circle(1, rng.int(3, 40)), S2.rrect(2, 1.5, 0.3, 3), S2.poly(convexPolygon(rng, rng.int(3, 9))), S2.star(5, 1, 0.5), S2.gear(9, 1)]);
    const z0 = rng.range(-2, 2), h = rng.range(0.2, 4);
    // the same outline twice: a prism
    const prism = S3.loft([{ shape, z: z0 }, { shape, z: z0 + h }]);
    const { volume } = assertClosed(prism, `#${k} prism`);
    near(volume, shape.area * h, 2e-5, `#${k} prism volume`);
    const b = S3.geoBounds(prism);
    close(b.min[2], z0, 1e-6); close(b.max[2], z0 + h, 1e-5);
    // scaled about the origin: a frustum, then a pyramid when the top is a point
    const s0 = rng.range(0.3, 2), s1 = rng.range(0.3, 2);
    near(assertClosed(S3.loft([{ shape, z: 0, scale: s0 }, { shape, z: h, scale: s1 }]), `#${k} frustum`).volume, (shape.area * h * (s0 * s0 + s0 * s1 + s1 * s1)) / 3, 3e-5, `#${k} frustum volume`);
    near(assertClosed(S3.loft([{ shape, z: 0 }, { shape, z: h, scale: 0 }]), `#${k} pyramid`).volume, (shape.area * h) / 3, 3e-5, `#${k} pyramid volume`);
    near(assertClosed(S3.loft([{ shape, z: 0, scale: 0 }, { shape, z: h }]), `#${k} upside-down pyramid`).volume, (shape.area * h) / 3, 3e-5);
    // sections may be listed in any order of z
    near(signedVolume(S3.loft([{ shape, z: h, scale: s1 }, { shape, z: 0, scale: s0 }])), (shape.area * h * (s0 * s0 + s0 * s1 + s1 * s1)) / 3, 3e-5);
    // [sx, sy], rotate and at move a section without changing the area law
    const moved = S3.loft([{ shape, z: 0, scale: [2, 0.5], rotate: 30, at: [3, -1] }, { shape, z: h, scale: [2, 0.5], rotate: 30, at: [3, -1] }]);
    near(assertClosed(moved, `#${k} moved`).volume, shape.area * h, 3e-5);
    const sb = shape.scale(2, 0.5).rotate(30).translate(3, -1).bounds(), mb = S3.geoBounds(moved);
    close(mb.min[0], sb.minX, 1e-5); close(mb.max[0], sb.maxX, 1e-5); close(mb.min[1], sb.minY, 1e-5); close(mb.max[1], sb.maxY, 1e-5);
  }
});

test('loft: different outlines blend into a closed solid and keep every corner', () => {
  const rng = mulberry32(73);
  const shapes = () => [S2.rect(2, 2), S2.circle(1), S2.ngon(6, 1.2), S2.rrect(2.4, 1.2, 0.4), S2.ellipse(1.5, 0.8, 32), S2.rect(3, 0.8), S2.star(5, 1.3, 0.7), S2.ngon(3, 1.4, 90),
    S2.poly([[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]]).center(), S2.spline([[1.5, 0], [0.4, 0.5], [0, 1.4], [-0.9, 0.5], [-1.4, 0], [0, -0.8]])];
  for (let k = 0; k < 120; k++) {
    const count = rng.int(2, 6);
    let z = rng.range(-1, 1);
    const sections = Array.from({ length: count }, () => { z += rng.range(0.3, 2); return { shape: rng.pick(shapes()), z, scale: rng() < 0.4 ? rng.range(0.5, 1.5) : 1, rotate: rng() < 0.3 ? rng.range(-40, 40) : 0, at: rng() < 0.3 ? [rng.range(-0.5, 0.5), rng.range(-0.5, 0.5)] : [0, 0] }; });
    const smooth = rng() < 0.4;
    const geo = S3.loft(sections, { smooth });
    const what = `#${k} ${smooth ? 'smooth ' : ''}loft of ${count}`;
    const { volume } = assertClosed(geo, what);
    const areas = sections.map((s) => s.shape.area * s.scale * s.scale);
    const height = sections[count - 1].z - sections[0].z;
    assert.ok(volume > Math.min(...areas) * height * 0.5 && volume < Math.max(...areas) * height * 1.6, `${what}: volume ${volume} is in range`);
    // every corner of every section is a vertex of the solid at that height
    const verts = vertices(geo);
    for (const s of sections) {
      const c = Math.cos(s.rotate * DEG), sn = Math.sin(s.rotate * DEG);
      for (const [x, y] of s.shape.outer) {
        const p = [x * s.scale * c - y * s.scale * sn + s.at[0], x * s.scale * sn + y * s.scale * c + s.at[1], s.z];
        assert.ok(verts.some((v) => dist(v, p) < 1e-4), `${what}: corner ${p} of a section is kept`);
      }
    }
    const b = S3.geoBounds(geo);
    close(b.min[2], sections[0].z, 1e-5); close(b.max[2], sections[count - 1].z, 1e-5);
  }
});

test('loft: joins matching points, smooths through sections, and can stay open', () => {
  // a square that turns 45 degrees on the way up: each corner goes to the corner that turned with it, in a straight line
  const sq = S2.rect(2, 2);
  const tower = S3.loft([{ shape: sq, z: 0 }, { shape: sq, z: 3, rotate: 45 }]);
  const an = assertClosed(tower, 'twisted tower').an;
  const levels = [...new Set(vertices(tower).map((v) => v[2]))].sort((a, b) => a - b);
  assert.equal(levels.length, 5, 'a 45 degree turn is built in 4 pieces, so the warped walls stay smooth');
  for (const z of levels) assert.ok(vertices(tower).some((v) => dist(v, [1 - z / 3, 1 + ((Math.SQRT2 - 1) * z) / 3, z]) < 1e-5), 'the corner runs straight from (1, 1, 0) to (0, sqrt 2, 3)');
  const rising = (a) => Array.from({ length: a.hard.length / 4 }, (_, i) => [a.hard[4 * i], a.hard[4 * i + 1]]).filter(([p, q]) => a.P[3 * p + 2] !== a.P[3 * q + 2]).length;
  assert.equal(rising(an), 4 * 4, 'the only creases on the walls are the four corners: no triangle edge shows');

  // square below, circle above: the four corners fade out into the circle, and nothing else is creased
  const blend = S3.loft([{ shape: sq, z: 0 }, { shape: S2.circle(1, 48), z: 2 }]);
  const ba = assertClosed(blend, 'square to circle').an;
  assert.equal(vertices(blend).filter((v) => v[2] === 0).length, 48, 'the square gets a point for every point of the circle');
  const ups = new Set(vertices(blend).map((v) => v[2])).size - 1;
  assert.ok(ups >= 3 && rising(ba) >= 4 && rising(ba) <= 4 * ups, `creases on the wall: ${rising(ba)} in ${ups} pieces`);
  // the same outline at every level needs no extra pieces
  assert.equal(new Set(vertices(S3.loft([{ shape: sq, z: 0 }, { shape: sq, z: 1, scale: 0.5 }, { shape: sq, z: 3, at: [1, 0] }])).map((v) => v[2])).size, 3);
  assert.equal(new Set(vertices(S3.loft([{ shape: sq, z: 0 }, { shape: sq, z: 3, rotate: 45 }], { steps: 2 })).map((v) => v[2])).size, 3, 'steps caps the pieces');

  // smooth: the walls curve, but still pass through every section
  const bottle = [{ shape: S2.circle(1, 24), z: 0 }, { shape: S2.circle(1, 24), z: 2 }, { shape: S2.circle(0.4, 24), z: 3 }, { shape: S2.circle(0.4, 24), z: 4 }];
  const hard = S3.loft(bottle), soft = S3.loft(bottle, { smooth: true, steps: 5 });
  assertClosed(soft, 'smooth bottle');
  assert.equal(new Set(vertices(hard).map((v) => v[2])).size, 4);
  assert.equal(new Set(vertices(soft).map((v) => v[2])).size, 16, '5 steps between sections');
  assert.equal(new Set(vertices(S3.loft(bottle, { smooth: true })).map((v) => v[2])).size, 19, '6 by default');
  for (const s of bottle) assert.ok(vertices(soft).some((v) => Math.abs(v[2] - s.z) < 1e-6 && Math.abs(Math.hypot(v[0], v[1]) - s.shape.bounds().maxX) < 1e-5), 'passes through the section');
  // three sections in a straight line stay straight when smoothed
  const cone = [{ shape: sq, z: 0 }, { shape: sq, z: 1, scale: 0.75 }, { shape: sq, z: 2, scale: 0.5 }];
  near(signedVolume(S3.loft(cone, { smooth: true })), signedVolume(S3.loft(cone)), 1e-5);

  // cap: false leaves both ends open
  const open = S3.loft([{ shape: sq, z: 0 }, { shape: sq, z: 1 }], { cap: false });
  assert.equal(analyze(open.positions, open.indices).stats.open, 10, 'two open rings of 5 points: the four corners and the start point');
});

test('loft rejects sections it cannot join', () => {
  const c = S2.circle(1);
  assert.throws(() => S3.loft([{ shape: c, z: 0 }]), /rasm: loft\(\) needs at least 2 sections/);
  assert.throws(() => S3.loft('nope'), /rasm: loft\(\) needs at least 2 sections/);
  assert.throws(() => S3.loft([{ shape: c, z: 0 }, { z: 1 }]), /rasm: loft section 1 needs a shape/);
  assert.throws(() => S3.loft([{ shape: c, z: 0 }, c]), /rasm: loft section 1 needs a shape/);
  assert.throws(() => S3.loft([{ shape: c, z: 0 }, { shape: c }]), /rasm: loft section 1 z must be a finite number/);
  assert.throws(() => S3.loft([{ shape: c, z: 1 }, { shape: c, z: 1 }]), /rasm: two loft sections have the same z/);
  assert.throws(() => S3.loft([{ shape: S2.ring(2, 1), z: 0 }, { shape: c, z: 1 }]), /rasm: loft section 0 has a hole/);
  assert.throws(() => S3.loft([{ shape: c, z: 0, scale: -1 }, { shape: c, z: 1 }]), /rasm: loft section 0 scale must not be negative/);
  assert.throws(() => S3.loft([{ shape: c, z: 0, scale: [1, 0] }, { shape: c, z: 1 }]), /rasm: loft section 0 scale is 0 in one direction only/);
  assert.throws(() => S3.loft([{ shape: c, z: 0, scale: 0 }, { shape: c, z: 1, scale: 0 }]), /rasm: every loft section has scale 0/);
  assert.throws(() => S3.loft([{ shape: c, z: 0, at: 3 }, { shape: c, z: 1 }]), /rasm: loft section 0 `at` must be \[x, y\]/);
  assert.throws(() => S3.loft([{ shape: c, z: 0, rotate: 'x' }, { shape: c, z: 1 }]), /rasm: loft section 0 rotate must be a finite number/);
});

// ---------------------------------------------------------------- surface

const ball = (u, v) => { const a = u * TAU, b = v * Math.PI; return [Math.sin(b) * Math.cos(a), Math.sin(b) * Math.sin(a), -Math.cos(b)]; };
const ring = (R, r) => (u, v) => { const a = u * TAU, b = v * TAU; return [(R + r * Math.cos(b)) * Math.cos(a), (R + r * Math.cos(b)) * Math.sin(a), r * Math.sin(b)]; };

test('surface: an open sheet has the right grid, area, border and facing', () => {
  const rng = mulberry32(74);
  for (let k = 0; k < 40; k++) {
    const nu = rng.int(1, 30), nv = rng.int(1, 30), w = rng.range(0.5, 5), d = rng.range(0.5, 5);
    const geo = S3.surface((u, v) => [u * w, v * d, 1], nu, nv);
    assert.equal(geo.indices.length / 3, 2 * nu * nv);
    assert.equal(geo.positions.length / 3, (nu + 1) * (nv + 1));
    near(surfaceArea(geo), w * d, 1e-5);
    const an = analyze(geo.positions, geo.indices);
    assert.deepEqual([an.stats.open, an.stats.degenerate, an.stats.nonManifold, an.stats.smooth], [2 * (nu + nv), 0, 0, 0]);
    assert.equal(topology(an).misoriented, 0);
    for (let t = 0; t < an.faceNormals.length; t += 3) close(an.faceNormals[t + 2], 1, 1e-6, 'du x dv points up: the front faces up');
    const turned = S3.surface((u, v) => [u * w, v * d, 1], nu, nv, { flip: true });
    const ta = analyze(turned.positions, turned.indices);
    for (let t = 0; t < ta.faceNormals.length; t += 3) close(ta.faceNormals[t + 2], -1, 1e-6, 'flip turns it over');
  }
  // the three ways to pass the grid size
  const f = (u, v) => [u, v, u * v];
  assert.equal(S3.surface(f).indices.length / 3, 2 * 24 * 24);
  assert.equal(S3.surface(f, { flip: true }).indices.length / 3, 2 * 24 * 24);
  assert.equal(S3.surface(f, 5, { flip: true }).indices.length / 3, 2 * 5 * 5);
  assert.equal(S3.surface(f, 5, 7).indices.length / 3, 2 * 5 * 7);
  assert.deepEqual(S3.surface(f, 5, 7).rims, []);
});

test('surface: thickness makes a closed shell of volume area * thickness', () => {
  const rng = mulberry32(75);
  for (let k = 0; k < 60; k++) {
    const nu = rng.int(1, 16), nv = rng.int(1, 16), t = rng.range(0.01, 0.5);
    // a flat sheet tilted any way: exact
    const a = rng.range(-1, 1), b = rng.range(-1, 1);
    const flat = S3.surface((u, v) => [u * 3, v * 2, a * u + b * v], nu, nv, { thickness: t });
    near(assertClosed(flat, `#${k} slab`).volume, 6 * Math.hypot(1, a / 3, b / 2) * t, 1e-4, `#${k} slab volume`);
    // a gently curved sheet: close
    const sheet = (u, v) => [u * 4, v * 3, 0.3 * Math.sin(u * 3) * Math.cos(v * 2)];
    const shell = S3.surface(sheet, 24, 24, { thickness: t * 0.2 });
    near(assertClosed(shell, `#${k} shell`).volume, surfaceArea(S3.surface(sheet, 24, 24)) * t * 0.2, 0.03, `#${k} shell volume`);
  }
  // the shell grows behind the surface: a sheet facing up at z = 1 fills z from 1 - t to 1
  const b = S3.geoBounds(S3.surface((u, v) => [u, v, 1], 2, 2, { thickness: 0.25 }));
  close(b.min[2], 0.75, 1e-6); close(b.max[2], 1, 1e-6);
  // a tube open at both ends becomes a pipe wall (one handle)
  const pipe = S3.surface((u, v) => [Math.cos(u * TAU), Math.sin(u * TAU), v * 2], 32, 4, { closedU: true, thickness: 0.1 });
  near(assertClosed(pipe, 'pipe wall', { euler: 0 }).volume, kappa(32) * (1 - 0.81) * 2, 0.02);
  // a closed skin with thickness is a hollow ball: two nested spheres
  const hollow = S3.surface(ball, 32, 16, { closedU: true, thickness: 0.2 });
  near(assertClosed(hollow, 'hollow ball', { euler: 4 }).volume, (4 / 3) * Math.PI * (1 - 0.8 ** 3), 0.03);
});

test('surface: closed skins weld shut and face outward however they are parametrised', () => {
  // the poles of a sphere are rows of repeated points, and its seam meets itself
  for (const [nu, nv] of [[8, 4], [24, 12], [48, 24]]) {
    for (const o of [{ closedU: true }, {}]) {            // {}: the seam is welded even when closedU is forgotten
      for (const fn of [ball, (u, v) => ball(1 - u, v)]) {  // the second one is inside out as written
        const geo = S3.surface(fn, nu, nv, o);
        const { volume } = assertClosed(geo, `ball ${nu} x ${nv}`);
        near(volume, (4 / 3) * Math.PI, nu >= 48 ? 0.01 : nu >= 24 ? 0.04 : 0.4);
      }
    }
  }
  const torus = S3.surface(ring(2, 0.5), 48, 20, { closedU: true, closedV: true });
  near(assertClosed(torus, 'torus', { euler: 0 }).volume, 2 * Math.PI ** 2 * 2 * 0.25, 0.03);
  assert.equal(torus.positions.length / 3, 48 * 20);
  // a blob: a sphere pushed in and out stays one closed skin
  const blob = S3.surface((u, v) => { const p = ball(u, v), s = 1 + 0.25 * Math.sin(3 * u * TAU) * Math.sin(v * Math.PI) ** 2; return [p[0] * s, p[1] * s, p[2] * s]; }, 48, 24, { closedU: true });
  assertClosed(blob, 'blob');
});

test('surface: base turns a height field into a solid block', () => {
  const rng = mulberry32(76);
  for (let k = 0; k < 60; k++) {
    const nu = rng.int(1, 20), nv = rng.int(1, 20), a = rng.range(-0.5, 0.5), b = rng.range(-0.5, 0.5), base = rng.range(-3, -0.2);
    // a tilted plane over a 4 x 3 footprint: the volume is the footprint times the mean height above the base
    const fn = rng() < 0.5 ? (u, v) => [u * 4 - 2, v * 3 - 1.5, 1 + a * u + b * v] : (u, v) => [v * 4 - 2, u * 3 - 1.5, 1 + a * u + b * v];   // the second faces down as written
    const block = S3.surface(fn, nu, nv, { base });
    const { volume } = assertClosed(block, `#${k} block`);
    near(volume, 12 * (1 + a / 2 + b / 2 - base), 1e-4, `#${k} block volume`);
    const bb = S3.geoBounds(block);
    close(bb.min[2], base, 1e-6);
    for (const [got, want] of [[bb.min[0], -2], [bb.max[0], 2], [bb.min[1], -1.5], [bb.max[1], 1.5]]) close(got, want, 1e-6);
  }
  // hills
  const hills = S3.surface((u, v) => [u * 6, v * 6, 0.5 + 0.4 * Math.sin(u * 7) * Math.cos(v * 5)], 30, 30, { base: 0 });
  near(assertClosed(hills, 'hills').volume, 36 * 0.5 + 0.4 * 36 * ((1 - Math.cos(7)) / 7) * (Math.sin(5) / 5), 0.01);
  // a round footprint works too: polar coordinates, with the middle welded into one point and one round border
  const mound = S3.surface((u, v) => { const r = v * 2; return [r * Math.cos(u * TAU), r * Math.sin(u * TAU), 1 - 0.2 * r * r]; }, 48, 12, { closedU: true, base: 0 });
  near(assertClosed(mound, 'mound').volume, 2.4 * Math.PI, 0.01);
});

test('surface rejects what it cannot build, and says where', () => {
  const f = (u, v) => [u, v, 0];
  assert.throws(() => S3.surface('nope'), /rasm: surface\(\) needs a function \(u, v\) => \[x, y, z\]/);
  assert.throws(() => S3.surface((u, v) => [u, v]), /rasm: the surface function must return \[x, y, z\].*at u = 0, v = 0/);
  assert.throws(() => S3.surface((u, v) => [u, v, u > 0.4 ? NaN : 0], 4, 4), /rasm: the surface function must return \[x, y, z\].*at u = 0\.5, v = 0 it returned \[0\.5, 0, NaN\]/);
  assert.throws(() => S3.surface(() => [1, 1, 1]), /rasm: the surface function gave a surface with no area/);
  assert.throws(() => S3.surface(f, 0, 4), /rasm: surface nu must be a whole number of at least 1/);
  assert.throws(() => S3.surface(f, 2, 2, { closedU: true }), /rasm: surface nu must be a whole number of at least 3/);
  assert.throws(() => S3.surface(f, 4, 4, { thickness: 0 }), /rasm: surface thickness must be greater than 0/);
  assert.throws(() => S3.surface(f, 4, 4, { thickness: 0.1, base: -1 }), /rasm: surface\(\) takes thickness .* or base .*, not both/);
  assert.throws(() => S3.surface(f, 4, 4, { base: 0 }), /rasm: surface base \(0\) must be below the lowest point of the surface \(z = 0\)/);
  assert.throws(() => S3.surface(ball, 12, 6, { closedU: true, base: -3 }), /rasm: surface base needs an open surface/);
  assert.throws(() => S3.surface((u, v) => [Math.cos(u * 4 * Math.PI) * (1 + v), Math.sin(u * 4 * Math.PI) * (1 + v), u], 24, 4, { base: -1 }), /rasm: surface base needs a surface with one border that does not fold over itself/);
});

// ---------------------------------------------------------------- polyhedron

const CUBE = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
const CUBE_FACES = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];

test('polyhedron: faces may be listed either way round, starting anywhere', () => {
  const rng = mulberry32(77);
  const scramble = (faces) => rng.shuffle(faces.map((f) => { const s = rng.int(0, f.length - 1); const r = [...f.slice(s), ...f.slice(0, s)]; return rng() < 0.5 ? r : r.reverse(); }));
  for (let k = 0; k < 60; k++) {
    const cube = S3.polyhedron(CUBE, scramble(CUBE_FACES));
    const { volume, an } = assertClosed(cube, `#${k} cube`);
    near(volume, 1, 1e-6);
    assert.deepEqual([an.stats.hard, an.stats.smooth], [12, 0], 'twelve edges, and no line across a flat face');

    // a prism over a random convex polygon: two n-gon faces and n quads
    const base = convexPolygon(rng, rng.int(3, 10)), n = base.length, h = rng.range(0.5, 3);
    const verts = [...base.map(([x, y]) => [x, y, 0]), ...base.map(([x, y]) => [x, y, h])];
    const faces = [base.map((_, i) => i), base.map((_, i) => n + i), ...base.map((_, i) => [i, (i + 1) % n, n + ((i + 1) % n), n + i])];
    near(assertClosed(S3.polyhedron(verts, scramble(faces)), `#${k} prism`).volume, area2(base) * h, 1e-5);
  }
  // a regular tetrahedron with edges of 2 sqrt 2 has volume edge^3 / (6 sqrt 2) = 8 / 3
  near(assertClosed(S3.polyhedron([[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]], [[0, 1, 2], [0, 1, 3], [0, 2, 3], [1, 2, 3]]), 'tetrahedron').volume, 8 / 3, 1e-6);
  near(assertClosed(S3.polyhedron([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [0, 2, 5], [2, 1, 5], [1, 3, 5], [3, 0, 5]]), 'octahedron').volume, 4 / 3, 1e-6);
});

test('polyhedron: concave faces, extra points on edges, separate pieces and open shells', () => {
  // an L-shaped block: its top and bottom are concave six-sided faces
  const L = [[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]];
  const verts = [...L.map(([x, y]) => [x, y, 0]), ...L.map(([x, y]) => [x, y, 1.5])];
  const faces = [[0, 1, 2, 3, 4, 5], [6, 7, 8, 9, 10, 11], ...L.map((_, i) => [i, (i + 1) % 6, 6 + ((i + 1) % 6), 6 + i])];
  const block = S3.polyhedron(verts, faces);
  const { volume, an } = assertClosed(block, 'L block');
  near(volume, 3 * 1.5, 1e-6);
  assert.equal(an.stats.hard, 18);
  // a cube with an extra point in the middle of one edge, listed in both faces that share the edge
  const withMid = S3.polyhedron([...CUBE, [0.5, 0, 0]], [[0, 3, 2, 1, 8], [4, 5, 6, 7], [0, 8, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]);
  near(assertClosed(withMid, 'cube with a point on an edge').volume, 1, 1e-6);
  // two cubes in one call: each piece is turned outward on its own
  const far = CUBE.map(([x, y, z]) => [x + 5, y, z]);
  const pair = S3.polyhedron([...CUBE, ...far], [...CUBE_FACES, ...CUBE_FACES.map((f) => f.map((i) => i + 8).reverse())]);
  near(assertClosed(pair, 'two cubes', { euler: 4 }).volume, 2, 1e-6);
  // a box without its lid is an open shell: built, with 4 open edges
  const open = S3.polyhedron(CUBE, CUBE_FACES.filter((_, i) => i !== 1));
  const oa = analyze(open.positions, open.indices);
  assert.deepEqual([oa.stats.open, oa.stats.nonManifold, topology(oa).misoriented], [4, 0, 0]);
  // points that no face uses are left out, so they do not stretch the bounds
  const spare = S3.polyhedron([[9, 9, 9], ...CUBE], CUBE_FACES.map((f) => f.map((i) => i + 1)));
  near(signedVolume(spare), 1, 1e-6);
  assert.deepEqual(S3.geoBounds(spare).max, [1, 1, 1]);
});

test('polyhedron rejects bad lists and names the face', () => {
  assert.throws(() => S3.polyhedron([[0, 0, 0]], [[0, 1, 2]]), /rasm: polyhedron\(\) needs at least 3 vertices/);
  assert.throws(() => S3.polyhedron(CUBE), /rasm: polyhedron\(\) needs a list of faces/);
  assert.throws(() => S3.polyhedron(CUBE, [[0, 1, 8]]), /rasm: polyhedron face 0 refers to vertex 8, but the vertices are numbered 0 to 7/);
  assert.throws(() => S3.polyhedron(CUBE, [[0, 1, 2], [0, 1.5, 2]]), /rasm: polyhedron face 1 refers to vertex 1\.5/);
  assert.throws(() => S3.polyhedron(CUBE, [[0, 1]]), /rasm: polyhedron face 0 needs at least 3 different corners/);
  assert.throws(() => S3.polyhedron(CUBE, [[0, 1, 2, 0, 3]]), /rasm: polyhedron face 0 lists a corner twice/);
  assert.throws(() => S3.polyhedron(CUBE, [5]), /rasm: polyhedron face 0 must be a list of vertex numbers/);
  assert.throws(() => S3.polyhedron([[0, 0, 0], [1, 0], [0, 1, 0]], [[0, 1, 2]]), /rasm: polyhedron vertex 1 must be \[x, y, z\]/);
  assert.throws(() => S3.polyhedron([[0, 0, 0], [1, 0, NaN], [0, 1, 0]], [[0, 1, 2]]), /rasm: polyhedron vertex 1 z must be a finite number/);
  assert.throws(() => S3.polyhedron([[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]], [[0, 1, 2, 3]]), /rasm: polyhedron face 0 has no area/);
});

// ---------------------------------------------------------------- 3D paths

test('arc: points on a circle, in any of the three planes', () => {
  const rng = mulberry32(78);
  for (let k = 0; k < 100; k++) {
    const r = rng.range(0.1, 5), a0 = rng.range(-360, 360), a1 = a0 + rng.range(5, 700) * (rng() < 0.5 ? 1 : -1), seg = rng.int(3, 64);
    const at = [rng.range(-3, 3), rng.range(-3, 3), rng.range(-3, 3)];
    const plane = rng.pick(['xy', 'xz', 'yz']);
    const pts = S3.arc(r, a0, a1, { plane, at, seg });
    assert.equal(pts.length, Math.max(1, Math.ceil((seg * Math.abs(a1 - a0)) / 360)) + 1);
    const flat = { xy: (p) => [p[0], p[1], p[2]], xz: (p) => [p[0], p[2], p[1]], yz: (p) => [p[1], p[2], p[0]] }[plane];
    const c = flat(at);
    pts.forEach((p, i) => {
      const q = flat(p);
      close(q[2], c[2], 1e-12, 'stays in its plane');
      close(Math.hypot(q[0] - c[0], q[1] - c[1]), r, 1e-9, 'on the circle');
      const want = (a0 + ((a1 - a0) * i) / (pts.length - 1)) * DEG;
      close(q[0] - c[0], r * Math.cos(want), 1e-9); close(q[1] - c[1], r * Math.sin(want), 1e-9);
    });
  }
  assert.deepEqual(S3.arc(1, 0, 90, { seg: 4 }).map((p) => p.map((v) => Math.round(v * 1e6) / 1e6)), [[1, 0, 0], [0, 1, 0]]);
  // in the upright planes angle 90 is straight up
  close(S3.arc(2, 0, 90, { plane: 'xz' }).at(-1)[2], 2, 1e-12);
  close(S3.arc(2, 0, 90, { plane: 'yz' }).at(-1)[2], 2, 1e-12);
  // an ellipse
  const e = S3.arc([3, 1], 0, 360, { seg: 16 });
  for (const p of e) close((p[0] / 3) ** 2 + p[1] ** 2, 1, 1e-9);
  assert.throws(() => S3.arc(0, 0, 90), /rasm: arc radius must be greater than 0/);
  assert.throws(() => S3.arc(1, 30, 30), /rasm: an arc needs two different angles/);
  assert.throws(() => S3.arc(1, 0, 90, { plane: 'zz' }), /rasm: arc plane must be 'xy'/);
  assert.throws(() => S3.arc(1, 0, 90, { at: 5 }), /rasm: arc `at` must be a point/);
});

test('helix: radius, pitch and turns are what was asked for', () => {
  const rng = mulberry32(79);
  for (let k = 0; k < 100; k++) {
    const r = rng.range(0.1, 3), pitch = rng.range(0.05, 2), turns = rng.range(0.2, 9) * (rng() < 0.3 ? -1 : 1), seg = rng.int(3, 48), start = rng.range(-180, 180);
    const r2 = rng() < 0.3 ? rng.range(0, 3) : r;
    const pts = S3.helix(r, pitch, turns, { seg, start, r2 });
    assert.equal(pts.length, Math.ceil(seg * Math.abs(turns)) + 1);
    let swept = 0;
    pts.forEach((p, i) => {
      const t = i / (pts.length - 1);
      close(Math.hypot(p[0], p[1]), r + (r2 - r) * t, 1e-9, 'radius');
      close(p[2], pitch * Math.abs(turns) * t, 1e-9, 'height');
      if (i && Math.hypot(p[0], p[1]) > 1e-9 && Math.hypot(pts[i - 1][0], pts[i - 1][1]) > 1e-9) swept += Math.atan2(pts[i - 1][0] * p[1] - pts[i - 1][1] * p[0], pts[i - 1][0] * p[0] + pts[i - 1][1] * p[1]);
    });
    if (r2 > 0.01) close(swept / TAU, turns, 1e-6, 'turns (negative: clockwise)');
    close(Math.atan2(pts[0][1], pts[0][0]) / DEG, start, 1e-6, 'starts at the start angle');
  }
  // a flat spiral, and a helix placed somewhere
  for (const p of S3.helix(0.2, 0, 3, { r2: 2 })) close(p[2], 0, 0);
  assert.deepEqual(S3.helix(1, 1, 1, { at: [5, 6, 7] })[0], [6, 6, 7]);
  // a spring made from it is a sound solid
  const spring = S3.tube(S3.helix(1, 0.5, 4), 0.1, { seg: 8 });
  near(assertClosed(spring, 'spring').volume, kappa(8) * 0.01 * pathLength(S3.helix(1, 0.5, 4)), 0.01);
  assert.equal(S3.smoothPath(S3.helix(1, 0.5, 4)).length, S3.helix(1, 0.5, 4).length, 'a helix is already fine enough: tube adds no points');
  assert.throws(() => S3.helix(1, 1, 0), /rasm: a helix needs a number of turns other than 0/);
  assert.throws(() => S3.helix(0, 1, 2), /rasm: a helix needs a radius greater than 0/);
  assert.throws(() => S3.helix(1, 0, 2), /rasm: a helix with pitch 0 and one radius/);
  assert.throws(() => S3.helix(-1, 1, 2), /rasm: helix radius must not be negative/);
});

test('bezier: starts and ends on its end points and matches the textbook curves', () => {
  const rng = mulberry32(80);
  const P = () => [rng.range(-5, 5), rng.range(-5, 5), rng.range(-5, 5)];
  for (let k = 0; k < 100; k++) {
    const controls = Array.from({ length: rng.int(2, 7) }, P), seg = rng.int(1, 40);
    const pts = S3.bezier(controls, { seg });
    assert.equal(pts.length, seg + 1);
    assert.deepEqual(pts[0], controls[0]); assert.deepEqual(pts[seg], controls[controls.length - 1]);
    // Bernstein form, written separately
    const n = controls.length - 1;
    const choose = (a, b) => { let c = 1; for (let i = 0; i < b; i++) c = (c * (a - i)) / (i + 1); return c; };
    pts.forEach((p, i) => {
      const t = i / seg;
      for (let c = 0; c < 3; c++) close(p[c], controls.reduce((s, q, j) => s + choose(n, j) * (1 - t) ** (n - j) * t ** j * q[c], 0), 1e-9);
    });
  }
  // 2 points: a straight line. 3 points: a parabola through the midpoint of midpoints.
  assert.deepEqual(S3.bezier([[0, 0, 0], [4, 0, 0]], { seg: 4 }).map((p) => p[0]), [0, 1, 2, 3, 4]);
  assert.deepEqual(S3.bezier([[0, 0, 0], [2, 4, 0], [4, 0, 0]], { seg: 2 })[1], [2, 2, 0]);
  assert.equal(S3.bezier([[0, 0, 0], [1, 1, 1]]).length, 25);
  assert.deepEqual(S3.bezier([[0, 0], [2, 0]], { seg: 1 }), [[0, 0, 0], [2, 0, 0]], '[x, y] points lie on the ground');
  assert.throws(() => S3.bezier([[0, 0, 0]]), /rasm: bezier\(\) needs a path of at least 2 points/);
  assert.throws(() => S3.bezier([[0, 0, 0], [1, 1, 1]], { seg: 0 }), /rasm: bezier seg/);
});

test('polyline: corners become arcs of the asked radius, clamped on short runs', () => {
  // one right angle, radius 1: the arc is a quarter circle about (2, 1, 0), touching both runs
  const pts = S3.polyline([[0, 0, 0], [3, 0, 0], [3, 3, 0]], { round: 1, seg: 8 });
  assert.deepEqual(pts[0], [0, 0, 0]); assert.deepEqual(pts.at(-1), [3, 3, 0]);
  assert.equal(pts.length, 2 + 9);
  for (const p of pts.slice(1, -1)) close(Math.hypot(p[0] - 2, p[1] - 1), 1, 1e-9, 'on the arc');
  assert.ok(pts.some((p) => dist(p, [2, 0, 0]) < 1e-9) && pts.some((p) => dist(p, [3, 1, 0]) < 1e-9), 'the arc starts and ends one radius from the corner');
  near(pathLength(pts), 2 + Math.PI / 2 + 2, 2e-3);
  assert.deepEqual(S3.polyline([[0, 0, 0], [3, 0, 0], [3, 3, 0]]), [[0, 0, 0], [3, 0, 0], [3, 3, 0]], 'no round: the same points');

  const rng = mulberry32(81);
  for (let k = 0; k < 150; k++) {
    const closed = rng() < 0.4;
    const n = rng.int(3, 9);
    const P = closed ? Array.from({ length: n }, (_, i) => { const a = (i / n) * TAU; return [Math.cos(a) * 3, Math.sin(a) * 3, rng.range(-1, 1)]; }) : Array.from({ length: n }, (_, i) => [i * 2, rng.range(-2, 2), rng.range(-2, 2)]);
    const round = rng() < 0.3 ? rng.range(2, 30) : rng.range(0.05, 0.8), seg = rng.int(1, 10);
    const out = S3.polyline(P, { round, seg, closed });
    for (const p of out) assert.ok(p.length === 3 && p.every(Number.isFinite), 'finite');
    assert.ok(pathLength(closed ? [...out, out[0]] : out) <= pathLength(closed ? [...P, P[0]] : P) + 1e-9, 'rounding a corner is a short cut');
    if (!closed) { assert.deepEqual(out[0], P[0]); assert.deepEqual(out.at(-1), P[n - 1]); }
    // no corner of the result is sharper than the sharpest corner it replaced, and every point is near the original path
    const turn = (L, i, wrap) => {
      const m = L.length, a = L[(i + m - 1) % m], b = L[i], c = L[(i + 1) % m];
      if (!wrap && (i === 0 || i === m - 1)) return 0;
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
      return Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (Math.hypot(...u) * Math.hypot(...v)))));
    };
    const before = Math.max(...P.map((_, i) => turn(P, i, closed))), after = Math.max(...out.map((_, i) => turn(out, i, closed)));
    assert.ok(after <= before + 1e-9, `sharpest turn ${after} after, ${before} before`);
    // it makes a sound tube
    const tube = S3.tube(out, 0.05, { seg: 6, smooth: false, closed });
    assertClosed(tube, `#${k} tube along a rounded polyline`, { euler: closed ? 0 : 2 });
  }
  assert.throws(() => S3.polyline([[0, 0, 0]]), /rasm: polyline\(\) needs a path of at least 2 points/);
  assert.throws(() => S3.polyline([[0, 0, 0], [1, 0, 0], [1, 1, 0]], { round: -1 }), /rasm: polyline round must not be negative/);
});

test('hang and loopPath', () => {
  const cable = S3.hang([0, 0, 5], [10, 0, 5], 2, { seg: 10 });
  assert.equal(cable.length, 11);
  assert.deepEqual(cable[0], [0, 0, 5]); assert.deepEqual(cable[10], [10, 0, 5]);
  assert.deepEqual(cable[5], [5, 0, 3], 'the middle hangs `sag` below the straight line');
  for (let i = 0; i <= 10; i++) close(cable[i][2], cable[10 - i][2], 1e-12, 'symmetric');
  close(cable[1][2], 5 - 4 * 2 * 0.1 * 0.9, 1e-12, 'a parabola');
  close(S3.hang([0, 0, 0], [4, 4, 2], -1)[12][2], 1 + 1, 1e-12, 'a negative sag arches up; uneven ends are fine');
  assert.throws(() => S3.hang([0, 0, 0], [0, 0, 0], 1), /rasm: .*same place/);
  assert.throws(() => S3.hang([0, 0, 0], [1, 0, 0], NaN), /rasm: hang sag must be a finite number/);

  const plate = S2.rect(4, 2).hole(S2.circle(0.5, 8));
  assert.deepEqual(S3.loopPath(plate), [[-2, -1, 0], [2, -1, 0], [2, 1, 0], [-2, 1, 0]]);
  assert.deepEqual(S3.loopPath(plate, { plane: 'xz', at: [0, 5, 1] }), [[-2, 5, 0], [2, 5, 0], [2, 5, 2], [-2, 5, 2]]);
  assert.deepEqual(S3.loopPath(plate, { plane: 'yz' })[1], [0, 2, -1]);
  assert.equal(S3.loopPath(plate, { hole: 0 }).length, 8);
  // a frame round the outline is a closed tube
  assertClosed(S3.tube(S3.loopPath(plate), 0.1, { closed: true, smooth: false, seg: 8 }), 'frame', { euler: 0 });
  assert.throws(() => S3.loopPath([[0, 0]]), /rasm: loopPath\(\) needs a shape/);
  assert.throws(() => S3.loopPath(plate, { hole: 1 }), /rasm: loopPath\(\) was asked for hole 1, but the shape has 1 hole /);
  assert.throws(() => S3.loopPath(plate, { plane: 'up' }), /rasm: loopPath plane must be/);
});

// ---------------------------------------------------------------- hull

test('hull: the convex solid round any set of points', () => {
  const rng = mulberry32(82);
  // the eight corners of a box, in any order, with points inside it and on its faces thrown in
  for (let k = 0; k < 40; k++) {
    const w = rng.range(0.5, 4), d = rng.range(0.5, 4), h = rng.range(0.5, 4);
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? w : 0, i & 2 ? d : 0, i & 4 ? h : 0]);
    const extra = Array.from({ length: rng.int(0, 30) }, () => [rng.range(0, w), rng.range(0, d), rng() < 0.3 ? 0 : rng.range(0, h)]);
    const geo = S3.hull(rng.shuffle([...corners, ...extra, ...corners.slice(0, 3)]));
    const { volume, an } = assertClosed(geo, `#${k} box`);
    near(volume, w * d * h, 1e-5);
    assert.deepEqual([an.stats.hard, an.stats.vertices], [12, 8], 'twelve edges, eight corners: nothing across the flat faces, nothing inside');
  }
  // random clouds: closed, convex, and every point is inside or on it
  for (let k = 0; k < 60; k++) {
    const n = rng.int(4, 120);
    const ball = rng() < 0.5;
    const pts = Array.from({ length: n }, () => {
      const p = [rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)];
      const l = Math.hypot(...p);
      return ball ? p.map((v) => (v / l) * 2) : [p[0] * 3, p[1] * 2, p[2]];
    });
    const geo = S3.hull(pts);
    const { volume, an } = assertClosed(geo, `#${k} cloud of ${n}`);
    assert.ok(volume <= (ball ? (4 / 3) * Math.PI * 8 : 48) * (1 + 1e-6));
    if (ball) assert.equal(geo.positions.length / 3, n, 'every point on a sphere is a corner of the hull');
    for (let t = 0; t < an.tri.length; t += 3) {
      const o = [...an.P.subarray(3 * an.tri[t], 3 * an.tri[t] + 3)], nrm = an.faceNormals.subarray(t, t + 3);
      for (const p of pts) assert.ok((p[0] - o[0]) * nrm[0] + (p[1] - o[1]) * nrm[1] + (p[2] - o[2]) * nrm[2] < 1e-4, `#${k}: a point lies outside a face of the hull`);
    }
  }
  // an icosahedron from its twelve corners: twenty faces, thirty edges
  const g = (1 + Math.sqrt(5)) / 2;
  const ico = S3.hull([[0, 1, g], [0, -1, g], [0, 1, -g], [0, -1, -g], [1, g, 0], [-1, g, 0], [1, -g, 0], [-1, -g, 0], [g, 0, 1], [g, 0, -1], [-g, 0, 1], [-g, 0, -1]]);
  const ia = assertClosed(ico, 'icosahedron').an;
  assert.deepEqual([ia.stats.triangles, ia.stats.hard], [20, 30]);
  assert.throws(() => S3.hull([[0, 0, 0], [1, 0, 0], [0, 1, 0]]), /rasm: hull\(\) needs at least 4 points/);
  assert.throws(() => S3.hull([[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [2, 3, 0]]), /rasm: hull\(\) needs points that are not all in one plane/);
  assert.throws(() => S3.hull([[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]]), /rasm: hull\(\) needs points that are not all in one plane/);
  assert.throws(() => S3.hull([[1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1]]), /rasm: hull\(\) needs points that are not all in one plane/);
  assert.throws(() => S3.hull([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, NaN]]), /rasm: hull point 3 z must be a finite number/);
  assert.throws(() => S3.hull([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0]]), /rasm: hull point 3 must be \[x, y, z\]/);
});

test('polyhedron: a face whose corners are listed in zig-zag order is refused, and says so', () => {
  const C = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
  const sides = [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  assert.throws(() => S3.polyhedron(C, [[0, 3, 2, 1], [4, 5, 7, 6], ...sides]), /rasm: polyhedron face 1 lists its corners out of order \(\[4, 5, 7, 6\]\).*List them in order round the face/);
  const V = [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0], [-0.5, -0.5, 1], [0.5, -0.5, 1], [0.5, 0.5, 1], [-0.5, 0.5, 1]];
  assert.throws(() => S3.polyhedron(V, [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 4, 5], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]), /rasm: polyhedron face 2 lists its corners out of order \(\[0, 1, 4, 5\]\)/);
  const P = [[-1, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1.6], [-1, 0, 1], [-1, 2, 0], [1, 2, 0], [1, 2, 1], [0, 2, 1.6], [-1, 2, 1]];
  const walls = [[0, 1, 6, 5], [1, 2, 7, 6], [2, 3, 8, 7], [3, 4, 9, 8], [4, 0, 5, 9]];
  assert.throws(() => S3.polyhedron(P, [[0, 1, 3, 2, 4], [5, 6, 7, 8, 9], ...walls]), /rasm: polyhedron face 0 lists its corners out of order/);
  assertClosed(S3.polyhedron(P, [[0, 1, 2, 3, 4], [5, 6, 7, 8, 9], ...walls]), 'the same house in order');
});

test('surface base: a sheet that folds over, overhangs or stands upright is refused, not left open', () => {
  assert.throws(() => S3.surface((u, v) => [Math.sin(u * 4), v, u * 2 + 1], 16, 4, { base: 0 }), /rasm: surface base needs a surface with one border that does not fold over itself/);
  assert.throws(() => S3.surface((u, v) => [u, 0, v + 1], 4, 4, { base: 0 }), /rasm: surface base needs .*(no area|fold)/);
  // an overhang inside, with a border that does not fold: pieces face down
  assert.throws(() => S3.surface((u, v) => [u + 0.3 * Math.sin(u * 2 * Math.PI) * Math.sin(v * Math.PI), v, 1 + u], 24, 12, { base: 0 }), /rasm: surface base .*overhangs/);
  assertClosed(S3.surface((u, v) => [u * 2, v * 2, 1 + 0.3 * Math.sin(u * 5)], 16, 8, { base: 0 }), 'a height field still builds');
});

test('loft smooth: never overshoots a section, so a straight run stays straight after a shoulder', () => {
  const widthAt = (geo, z) => { let m = 0; for (let i = 0; i < geo.positions.length; i += 3) if (Math.abs(geo.positions[i + 2] - z) < 1e-4) m = Math.max(m, Math.abs(geo.positions[i])); return 2 * m; };
  const minWidth = (geo, z0, z1) => { const w = new Map(); for (let i = 0; i < geo.positions.length; i += 3) { const z = Math.round(geo.positions[i + 2] * 1e5); if (z / 1e5 < z0 || z / 1e5 > z1) continue; w.set(z, Math.max(w.get(z) ?? 0, Math.abs(geo.positions[i]))); } return 2 * Math.min(...w.values()); };
  const screwdriver = S3.loft([{ shape: S2.ngon(6, 0.5), z: 0 }, { shape: S2.ngon(6, 0.5), z: 1.8 }, { shape: S2.circle(0.06, 24), z: 2 }, { shape: S2.circle(0.06, 24), z: 5 }], { smooth: true });
  assertClosed(screwdriver, 'screwdriver');
  close(minWidth(screwdriver, 2, 5), 0.12, 1e-6, 'the shaft keeps its width');
  close(widthAt(screwdriver, 0.9), 1, 1e-6, 'the handle does not barrel');
  const bottle = S3.loft([{ shape: S2.circle(0.7), z: 0 }, { shape: S2.circle(0.7), z: 1.2 }, { shape: S2.circle(0.25), z: 1.8 }, { shape: S2.circle(0.25), z: 2.4 }], { smooth: true });
  close(widthAt(bottle, 0.6), 1.4, 1e-6, 'straight body'); close(minWidth(bottle, 1.8, 2.4), 0.5, 1e-6, 'straight neck');
});
