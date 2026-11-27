// The kit wiring: every k.<maker> a figure can call builds a sound part, and the conventions hold
// (solids stand on z = 0 centred in x and y; axis 'x' / 'y' lays them on their side, centred on their origin).

import test from 'node:test';
import assert from 'node:assert/strict';
import { nodeKit } from './kit-harness.mjs';
import { Shape2 } from '../../skills/rasm/engine/src/shapes.js';
import { close } from './helpers.mjs';

const box = (part) => { const b = part.bounds(); return [...b.min, ...b.max].map((v) => Math.round(v * 1e4) / 1e4); };

test('every solid maker in the kit builds a closed part with no wasted triangles', () => {
  const { k } = nodeKit();
  const TAU = Math.PI * 2;
  const solids = {
    prism: () => k.prism(k.gear(12, 1).hole(k.circle(0.3)), 0.4, { round: 0.05 }),
    box: () => k.box(2, 1, 1, { r: 0.2, round: 0.1 }),
    rbox: () => k.rbox(2, 1, 1, 0.25),
    cylinder: () => k.cylinder(1, 2, { round: 0.2, seg: 24 }),
    cone: () => k.cone(1, 2, { r2: 0.3 }),
    pyramid: () => k.pyramid(4, 1, 2),
    sphere: () => k.sphere(1),
    dome: () => k.dome(1),
    capsule: () => k.capsule(0.5, 2),
    torus: () => k.torus(1, 0.3),
    wedge: () => k.wedge(2, 1, 1),
    lathe: () => k.lathe([[0.5, 0], [1, 1], [0.4, 2]]),
    'lathe slice': () => k.lathe([[0.5, 0], [1, 1], [0.4, 2]], { angle: 200 }),
    loft: () => k.loft([{ shape: k.rect(2, 2), z: 0 }, { shape: k.circle(0.8), z: 2 }]),
    tube: () => k.tube(k.helix(1, 0.4, 3), 0.1),
    sweep: () => k.sweep(k.rrect(0.4, 0.2, 0.05), k.polyline([[0, 0, 0], [2, 0, 0], [2, 2, 0]], { round: 0.5 }), { smooth: false }),
    'surface shell': () => k.surface((u, v) => [u * 2, v * 2, Math.sin(u * 3) * 0.3], 12, 12, { thickness: 0.1 }),
    'surface block': () => k.surface((u, v) => [u * 2, v * 2, 1 + Math.sin(u * 3) * 0.3], 12, 12, { base: 0 }),
    'surface skin': () => k.surface((u, v) => [Math.sin(v * Math.PI) * Math.cos(u * TAU), Math.sin(v * Math.PI) * Math.sin(u * TAU), -Math.cos(v * Math.PI)], { closedU: true }),
    polyhedron: () => k.polyhedron([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], [[0, 1, 2], [0, 1, 3], [1, 2, 3], [0, 2, 3]]),
    mesh: () => k.mesh(k.geo.mergeGeos([k.geo.sphere(1), k.geo.mapGeo(k.geo.cone(0.5, 1), (x, y, z) => [x + 3, y, z])])),
  };
  for (const [name, make] of Object.entries(solids)) {
    const part = make();
    assert.equal(part.kind, 'solid', name);
    assert.ok(part.stats.triangles > 0, `${name}: has faces`);
    assert.deepEqual([part.stats.open, part.stats.nonManifold, part.stats.degenerate, part.stats.nonFinite], [0, 0, 0, 0], `${name}: open, non-manifold, degenerate, non-finite`);
    assert.ok(part.stats.segments > 0, `${name}: has lines`);
  }
  // sheets are open on purpose: their border is drawn
  const sheet = k.surface((u, v) => [u, v, 0], 4, 4);
  assert.equal(sheet.stats.open, 16);
});

test('solids stand on the ground, centred; axis lays them on their side, centred on their origin', () => {
  const { k } = nodeKit();
  assert.deepEqual(box(k.box(2, 4, 6)), [-1, -2, 0, 1, 2, 6]);
  assert.deepEqual(box(k.rbox(2, 4, 6, 0.5)), [-1, -2, 0, 1, 2, 6]);
  assert.deepEqual(box(k.cylinder(1, 4)), [-1, -1, 0, 1, 1, 4]);
  assert.deepEqual(box(k.sphere(1)), [-1, -1, 0, 1, 1, 2]);
  assert.deepEqual(box(k.torus(2, 0.5)), [-2.5, -2.5, 0, 2.5, 2.5, 1]);
  assert.deepEqual(box(k.loft([{ shape: k.rect(2, 2), z: 0 }, { shape: k.rect(1, 1), z: 3 }])), [-1, -1, 0, 1, 1, 3]);

  // along x: the top of the standing solid faces right (+x)
  assert.deepEqual(box(k.cylinder(1, 4, { axis: 'x' })), [-2, -1, -1, 2, 1, 1]);
  assert.deepEqual(box(k.cylinder(1, 4, { axis: 'y' })), [-1, -2, -1, 1, 2, 1]);
  assert.deepEqual(box(k.capsule(0.5, 3, { axis: 'x' })), [-1.5, -0.5, -0.5, 1.5, 0.5, 0.5]);
  assert.deepEqual(box(k.torus(2, 0.5, { axis: 'y' })), [-2.5, -0.5, -2.5, 2.5, 0.5, 2.5]);
  assert.deepEqual(box(k.lathe([[1, 0], [0.5, 4]], { axis: 'x' })), [-2, -1, -1, 2, 1, 1]);
  assert.deepEqual(box(k.loft([{ shape: k.rect(2, 2), z: 0 }, { shape: k.rect(2, 2), z: 6 }], { axis: 'y' })), [-1, -3, -1, 1, 3, 1]);
  // a cone's tip points right for 'x' and to the front (-y) for 'y'
  const tip = (part) => { let best = null; part.eachPoint((x, y, z) => { if (Math.abs(y) + Math.abs(z) < 1e-6 || Math.abs(x) + Math.abs(z) < 1e-6) best = [x, y, z]; }); return best.map((v) => Math.round(v * 1e4) / 1e4); };
  assert.deepEqual(tip(k.cone(1, 2, { axis: 'x' })), [1, 0, 0]);
  assert.deepEqual(tip(k.cone(1, 2, { axis: 'y' })), [0, -1, 0]);
  // prism keeps its meaning: a front view given depth, centred on the shape's origin
  assert.deepEqual(box(k.prism(k.rrect(4.4, 3.5, 0.6), 1.5, { axis: 'y', round: 0.14 })), [-2.2, -0.75, -1.75, 2.2, 0.75, 1.75]);
  assert.deepEqual(box(k.prism(k.rect(2, 1), 4, { axis: 'x' })), [-2, -1, -0.5, 2, 1, 0.5]);
  assert.throws(() => k.cylinder(1, 2, { axis: 'w' }), /rasm: axis must be 'x', 'y' or 'z'/);
  // .sit() grounds a solid that was laid on its side
  close(k.cylinder(1, 4, { axis: 'x' }).sit().bounds().min[2], 0, 1e-9);
});

test('cylinder: seg is the number of sides, roundSeg the steps of its fillet', () => {
  const { k } = nodeKit();
  const plain = k.cylinder(1, 2, { seg: 12 });
  assert.equal(plain.stats.vertices, 24);
  const filleted = k.cylinder(1, 2, { seg: 12, round: 0.2 });
  assert.equal(filleted.stats.vertices, 12 * 6, 'four steps in the fillet by default, whatever seg is');
  assert.equal(k.cylinder(1, 2, { seg: 12, round: 0.2, roundSeg: 2 }).stats.vertices, 12 * 4);
});

test('shape makers and path helpers are on the kit', () => {
  const { k } = nodeKit();
  for (const s of [k.rect(1, 2), k.rrect(2, 1, 0.2), k.circle(1), k.ellipse(2, 1), k.ngon(5, 1), k.star(5, 1, 0.5), k.pill(2, 1), k.ring(2, 1), k.sector(1, 0, 90), k.gear(10, 1),
    k.poly([[0, 0], [1, 0], [0, 1]]), k.path('M0 0H4V4H0Z'), k.spline([[1, 0], [0, 1], [-1, 0], [0, -1]]), k.shape([[0, 0], [1, 0], [0, 1]]), k.rect(2, 2).round(0.3), ...k.paths('M0 0H1V1H0Z M3 0H4V1H3Z')]) assert.ok(s instanceof Shape2);
  for (const pts of [k.arc(1, 0, 90), k.helix(1, 0.5, 2), k.bezier([[0, 0, 0], [1, 1, 0], [2, 0, 0]]), k.polyline([[0, 0, 0], [1, 0, 0], [1, 1, 0]], { round: 0.2 }), k.hang([0, 0, 1], [2, 0, 1], 0.3), k.loop(k.rect(1, 1)), k.smooth([[0, 0, 0], [1, 1, 0], [2, 0, 0]])]) {
    assert.ok(Array.isArray(pts) && pts.length >= 2 && pts.every((p) => p.length === 3 && p.every(Number.isFinite)));
    assert.equal(k.stroke(pts).kind, 'stroke');
  }
  // errors from the makers reach the figure author unchanged
  assert.throws(() => k.box(1, 1, 0), /rasm: prism height must be greater than 0/);
  assert.throws(() => k.tube([[0, 0, 0]], 0.1), /rasm: a sweep or tube needs a path of at least 2 points/);
  assert.throws(() => k.rbox(1, 1, 1), /rasm: rbox radius must be a finite number/);
  assert.throws(() => k.surface(null), /rasm: surface\(\) needs a function/);
});

test('maker options are checked: wrong names, numbers in place of options and bad creases throw', () => {
  const { k } = nodeKit();
  const pts = [[0, 0, 0], [1, 0, 0], [1, 1, 0]];
  const cases = [
    [() => k.box(2, 2, 0.6, { radius: 0.5 }), /rasm: k\.box has no option `radius`\. Options: r, round, roundBottom, taper, seg, rim, crease, tone, dash\./],
    [() => k.box(1, 2, 3, { axis: 'y' }), /rasm: k\.box has no option `axis`/],
    [() => k.tube(pts, 0.09, { close: true }), /rasm: k\.tube has no option `close`.*closed/],
    [() => k.sphere(0.9, 8), /rasm: k\.sphere takes its options as an object such as \{ seg: 8 \}, got 8\./],
    [() => k.capsule(0.4, 2, 12), /rasm: k\.capsule takes its options as an object/],
    [() => k.tube(pts, 0.1, 8), /rasm: k\.tube takes its options as an object/],
    [() => k.cylinder(1, 1, { segments: 6 }), /rasm: k\.cylinder has no option `segments`/],
    [() => k.cylinder(1, 1, { crease: 'sharp' }), /rasm: k\.cylinder crease must be an angle in degrees/],
    [() => k.wedge(1, 1, 1, { seg: 3 }), /rasm: k\.wedge has no option `seg`/],
    [() => k.polyline(pts, 0.5), /rasm: polyline takes its options as an object such as \{ round: 0\.5 \}/],
    [() => k.poly([[0, 0], [1, 0], [0, 1]], 0.4), /rasm: poly takes its options as an object/],
    [() => k.path('M0 0H2V2Z', 3), /rasm: path takes its options as an object/],
    [() => k.path('M0 0H2V2Z', { size: -3 }), /rasm: path size must be greater than 0/],
    [() => k.arc(1, 0, 90, 'xz'), /rasm: arc takes its options as an object such as \{ plane: \.\.\. \}, got "xz"/],
    [() => k.loop(k.rect(1, 1), 'xz'), /rasm: loop takes its options as an object/],
    [() => k.geo.cone(1, 2, { axis: 'x' }), /rasm: cone has no option `axis`/],
    [() => k.rrect(2, 1, -0.3), /rasm: rrect radius must not be negative/],
    [() => k.capsule(1, -5), /rasm: capsule height must be greater than 0/],
  ];
  for (const [f, re] of cases) assert.throws(f, re);
  // what is allowed still works, including options in place of nu, nv on surface and seg as a number on k.geo
  assert.ok(k.box(2, 2, 1, { r: 0.3, round: 0.1, crease: 20, tone: 'detail' }).stats.triangles > 0);
  assert.ok(k.surface((u, v) => [u, v, 1], { thickness: 0.1 }).stats.triangles > 0);
  assert.ok(k.geo.sphere(1, { seg: 12 }).indices.length > 0 && k.geo.sphere(1, 12).indices.length === k.geo.sphere(1, { seg: 12 }).indices.length);
  assert.ok(k.geo.capsule(0.5, 2, { seg: 12 }).indices.length > 0 && k.geo.dome(1, { seg: 12 }).indices.length > 0);
});
