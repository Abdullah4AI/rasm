// parsePath() / path() / paths(): SVG path data with known answers.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as S2 from '../../skills/rasm/engine/src/shapes.js';
import { close, near, area2, mulberry32, DEG } from './helpers.mjs';

const same = (loop, expected, tol = 1e-9) => {
  assert.equal(loop.length, expected.length, `point count: got ${JSON.stringify(loop)}`);
  loop.forEach((p, i) => { close(p[0], expected[i][0], tol, `x of point ${i}`); close(p[1], expected[i][1], tol, `y of point ${i}`); });
};
const SQUARE = [[0, 0], [10, 0], [10, 10], [0, 10]];

test('lines: M L H V Z, absolute and relative, with implicit repeats', () => {
  const variants = [
    'M0 0 L10 0 L10 10 L0 10 Z',
    'M 0,0 L 10,0 10,10 0,10 z',                 // repeated L coordinates
    'M0 0 10 0 10 10 0 10z',                     // coordinates after M are lines
    'm0 0 10 0 0 10 -10 0z',                     // ... relative lines after m
    'M0 0H10V10H0Z',
    'm0 0h10v10h-10z',
    'M0,0l1e1,0l0,1E1l-10,0z',                   // exponents
    'M0 0L10 0L10 10L0 10L0 0Z',                 // closing point repeated before Z
    '\n\tM0 0\n L10 0\r\n L10 10 , L0 10 Z  ',    // any white space and stray commas between items
  ];
  for (const d of variants) {
    const loops = S2.parsePath(d);
    assert.equal(loops.length, 1, d);
    const pts = loops[0].length === 5 ? loops[0].slice(0, 4) : loops[0];
    same(pts, SQUARE);
    assert.equal(loops[0].closed, true, `${d}: closed`);
  }
  // repeated h and v, numbers split by their signs: the points on the way are kept
  const stepped = S2.parsePath('M0 0h5 5v5 5h-5-5z')[0];
  same(stepped, [[0, 0], [5, 0], [10, 0], [10, 5], [10, 10], [5, 10], [0, 10]]);
  const open = S2.parsePath('M1 2 L3 4 5 6');
  same(open[0], [[1, 2], [3, 4], [5, 6]]);
  assert.equal(open[0].closed, false);
  // a relative move after Z starts from the start of the subpath just closed
  const two = S2.parsePath('M1 1 h2 v2 z m4 0 h2 v2 z');
  same(two[0], [[1, 1], [3, 1], [3, 3]]);
  same(two[1], [[5, 1], [7, 1], [7, 3]]);
  // drawing on after Z without a move starts a new subpath at the same start point
  const more = S2.parsePath('M1 1 L2 1 L2 2 Z L0 5 L-1 5 Z');
  assert.equal(more.length, 2);
  same(more[1], [[1, 1], [0, 5], [-1, 5]]);
  // numbers packed the way minifiers write them
  same(S2.parsePath('M.5.5l1.5.5-1-.25z')[0], [[0.5, 0.5], [2, 1], [1, 0.75]]);
});

const cubic = (p0, p1, p2, p3, t) => {
  const lerp = (a, b) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const a = lerp(p0, p1), b = lerp(p1, p2), c = lerp(p2, p3), d = lerp(a, b), e = lerp(b, c);
  return lerp(d, e);                                       // de Casteljau, written separately from the engine
};

test('cubic curves: C and S, absolute and relative', () => {
  const n = 14;
  const arch = S2.parsePath('M0 0 C0 10 10 10 10 0 Z')[0];
  assert.equal(arch.length, n + 1);
  for (let k = 0; k <= n; k++) { const e = cubic([0, 0], [0, 10], [10, 10], [10, 0], k / n); close(arch[k][0], e[0], 1e-9); close(arch[k][1], e[1], 1e-9); }
  close(arch[7][0], 5, 1e-9); close(arch[7][1], 7.5, 1e-9);                     // the top of the arch
  // the exact area under this arch is 60 (integral of y dx)
  near(Math.abs(area2(S2.parsePath('M0 0 C0 10 10 10 10 0 Z', { curveSeg: 400 })[0])), 60, 1e-4);
  near(Math.abs(area2(arch)), 60, 0.01, 'at the default resolution the area is within 1%');

  same(S2.parsePath('M5 5 c0 10 10 10 10 0')[0], S2.parsePath('M5 5 C5 15 15 15 15 5')[0]);
  // S mirrors the previous second control point; after a non-curve command it starts from the current point
  same(S2.parsePath('M0 0 C0 5 5 5 5 0 S10 -5 10 0')[0], S2.parsePath('M0 0 C0 5 5 5 5 0 C5 -5 10 -5 10 0')[0]);
  same(S2.parsePath('M0 0 c0 5 5 5 5 0 s5 -5 5 0')[0], S2.parsePath('M0 0 C0 5 5 5 5 0 C5 -5 10 -5 10 0')[0]);
  same(S2.parsePath('M0 0 L5 0 S10 -5 10 0')[0], S2.parsePath('M0 0 L5 0 C5 0 10 -5 10 0')[0]);
  // implicit repeat of C
  same(S2.parsePath('M0 0 C0 5 5 5 5 0 5 -5 10 -5 10 0')[0], S2.parsePath('M0 0 C0 5 5 5 5 0 C5 -5 10 -5 10 0')[0]);
  // curveSeg sets the number of pieces per curve
  assert.equal(S2.parsePath('M0 0 C0 10 10 10 10 0', { curveSeg: 3 })[0].length, 4);
});

test('quadratic curves: Q and T', () => {
  const bump = S2.parsePath('M0 0 Q5 10 10 0 Z', { curveSeg: 400 })[0];
  near(Math.abs(area2(bump)), (2 / 3) * 10 * 5, 1e-4, 'a parabola segment is 2/3 of base * height');
  const q = S2.parsePath('M0 0 Q5 10 10 0')[0];
  close(q[7][0], 5, 1e-9); close(q[7][1], 5, 1e-9);
  same(S2.parsePath('M0 0 Q5 10 10 0 T20 0')[0], S2.parsePath('M0 0 Q5 10 10 0 Q15 -10 20 0')[0]);
  same(S2.parsePath('M0 0 q5 10 10 0 t10 0')[0], S2.parsePath('M0 0 Q5 10 10 0 Q15 -10 20 0')[0]);
  same(S2.parsePath('M0 0 Q5 10 10 0 T20 0 T30 0')[0], S2.parsePath('M0 0 Q5 10 10 0 Q15 -10 20 0 Q25 10 30 0')[0]);
  same(S2.parsePath('M0 0 L10 0 T20 0')[0], S2.parsePath('M0 0 L10 0 Q10 0 20 0')[0]);
});

test('arcs: the four flag combinations pick the four different arcs', () => {
  // from (1, 0) to (0, 1) with radius 1 there are two circles (centres (0, 0) and (1, 1)) and two ways round each
  const cases = [
    { flags: '0 1', centre: [0, 0], sweep: 90, through: [Math.SQRT1_2, Math.SQRT1_2] },
    { flags: '1 1', centre: [1, 1], sweep: 270, through: [2, 1] },
    { flags: '0 0', centre: [1, 1], sweep: -90, through: [1 - Math.SQRT1_2, 1 - Math.SQRT1_2] },
    { flags: '1 0', centre: [0, 0], sweep: -270, through: [-1, 0] },
  ];
  for (const c of cases) {
    const pts = S2.parsePath(`M1 0 A1 1 0 ${c.flags} 0 1`, { curveSeg: 16 })[0];
    close(pts[0][0], 1, 1e-12); close(pts[0][1], 0, 1e-12);
    close(pts[pts.length - 1][0], 0, 1e-9); close(pts[pts.length - 1][1], 1, 1e-9);
    let total = 0;
    for (let i = 0; i < pts.length; i++) {
      close(Math.hypot(pts[i][0] - c.centre[0], pts[i][1] - c.centre[1]), 1, 1e-9, `flags ${c.flags}: point ${i} is on the circle`);
      if (i) {
        const a = [pts[i - 1][0] - c.centre[0], pts[i - 1][1] - c.centre[1]], b = [pts[i][0] - c.centre[0], pts[i][1] - c.centre[1]];
        const step = Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]);
        assert.ok(Math.sign(step) === Math.sign(c.sweep) && Math.abs(step) < 0.2, `flags ${c.flags}: even steps the right way round`);
        total += step;
      }
    }
    close(total / DEG, c.sweep, 1e-6, `flags ${c.flags}: angle swept`);
    assert.ok(pts.some((p) => Math.hypot(p[0] - c.through[0], p[1] - c.through[1]) < 0.11), `flags ${c.flags}: passes ${c.through}`);
    // relative form, and flags written without separators as minifiers do
    same(S2.parsePath(`M1 0 a1 1 0 ${c.flags} -1 1`, { curveSeg: 16 })[0], pts);
    same(S2.parsePath(`M1 0a1 1 0 ${c.flags.replace(' ', '')}-1 1`, { curveSeg: 16 })[0], pts);
    same(S2.parsePath(`M1 0A1,1,0,${c.flags.replace(' ', ',')},0,1`, { curveSeg: 16 })[0], pts);
  }
  // quarter disc: with y up, sweep = 1 runs counter-clockwise
  near(area2(S2.parsePath('M1 0 A1 1 0 0 1 0 1 L0 0 Z', { curveSeg: 64 })[0]), Math.PI / 4, 1e-3);
});

test('arcs: ellipses, rotation, radii that are too small, degenerate arcs', () => {
  // a whole ellipse from two half arcs, turned by 30 degrees
  for (const rot of [0, 30, -75, 120]) {
    const c = Math.cos(rot * DEG), s = Math.sin(rot * DEG);
    const ax = 2 * c, ay = 2 * s;
    const pts = S2.parsePath(`M${-ax} ${-ay} A2 1 ${rot} 1 1 ${ax} ${ay} A2 1 ${rot} 1 1 ${-ax} ${-ay} Z`, { curveSeg: 40 })[0];
    for (const [x, y] of pts) { const u = (x * c + y * s) / 2, v = (-x * s + y * c) / 1; close(u * u + v * v, 1, 1e-6, `rotation ${rot}: on the ellipse`); }
    near(Math.abs(area2(pts)), Math.PI * 2, 2e-3, `rotation ${rot}: area of the ellipse`);
  }
  // radii too small to reach are scaled up until they fit: a half circle of radius 5
  const half = S2.parsePath('M0 0 A1 1 0 0 1 10 0', { curveSeg: 16 })[0];
  for (const p of half) close(Math.hypot(p[0] - 5, p[1]), 5, 1e-9);
  assert.ok(half.some((p) => Math.hypot(p[0] - 5, p[1] + 5) < 0.3), 'sweep = 1 from left to right passes below (y up)');
  // negative radii count as positive
  same(S2.parsePath('M1 0 A-1 -1 0 0 1 0 1')[0], S2.parsePath('M1 0 A1 1 0 0 1 0 1')[0]);
  // a zero radius is a straight line; an arc that ends where it starts draws nothing
  same(S2.parsePath('M0 0 A0 5 0 0 1 10 0')[0], [[0, 0], [10, 0]]);
  same(S2.parsePath('M0 0 A5 5 0 1 1 0 0 L4 0 L4 4')[0], [[0, 0], [4, 0], [4, 4]]);
  // implicit repeat of A
  assert.equal(S2.parsePath('M1 0 A1 1 0 0 1 0 1 1 1 0 0 1 -1 0')[0].length, S2.parsePath('M1 0 A1 1 0 0 1 0 1 A1 1 0 0 1 -1 0')[0].length);
});

test('path(): outline, holes, flipping, centring and size', () => {
  const plate = S2.path('M0 0H10V10H0Z M3 3H7V7H3Z');
  close(plate.area, 100 - 16, 1e-9);
  assert.equal(plate.holes.length, 1);
  assert.ok(area2(plate.outer) > 0 && area2(plate.holes[0]) < 0);
  const b = plate.bounds();
  close(b.cx, 0, 1e-9); close(b.cy, 0, 1e-9); close(b.w, 10, 1e-9);
  // the hole may be wound either way, and may come first in the data
  close(S2.path('M0 0H10V10H0Z M3 3V7H7V3Z').area, 84, 1e-9);
  close(S2.path('M3 3H7V7H3Z M0 0H10V10H0Z').area, 84, 1e-9);
  // two holes; a subpath outside the outline is not a hole
  close(S2.path('M0 0H10V10H0Z M1 1H3V3H1Z M6 6H9V9H6Z').area, 100 - 4 - 9, 1e-9);
  assert.equal(S2.path('M0 0H10V10H0Z M20 0H22V2H20Z').holes.length, 0);
  // an island inside a hole is not a second hole of the outline
  const target = S2.path('M0 0H10V10H0Z M2 2H8V8H2Z M4 4H6V6H4Z');
  assert.equal(target.holes.length, 1);
  close(target.area, 100 - 36, 1e-9);
  // an unclosed subpath is closed for you
  close(S2.path('M0 0 L10 0 L10 10').area, 50, 1e-9);

  // SVG y points down: by default the shape is flipped upright
  const tri = 'M0 0 L10 0 L5 10 Z';                          // on screen: flat edge on top, point at the bottom
  const apex = (s) => s.outer.reduce((m, p) => (Math.abs(p[0]) < 1e-9 ? p : m), null);
  close(apex(S2.path(tri))[1], -5, 1e-9, 'flipped: the point is at the bottom, as on screen');
  close(apex(S2.path(tri, { flipY: false }))[1], 5, 1e-9);
  // size scales the larger side; center: false keeps the coordinates
  const wide = S2.path('M0 0 L10 0 L10 5 L0 5 Z', { size: 2 }).bounds();
  close(wide.w, 2, 1e-9); close(wide.h, 1, 1e-9); close(wide.cx, 0, 1e-9);
  const kept = S2.path('M10 20 h4 v4 h-4 z', { center: false, flipY: false }).bounds();
  close(kept.minX, 10, 1e-9); close(kept.minY, 20, 1e-9);
  // a circle from two arcs, as icon sets write it
  near(S2.path('M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20z', { curveSeg: 32 }).area, Math.PI * 100, 2e-3);
});

test('paths(): one shape per separate outline, sharing one frame', () => {
  // the letter "i": a stem and a dot. path() would keep only the stem.
  const d = 'M0 4H2V12H0Z M0 0H2V2H0Z';
  const parts = S2.paths(d);
  assert.equal(parts.length, 2);
  close(parts[0].area, 16, 1e-9); close(parts[1].area, 4, 1e-9);
  const stem = parts[0].bounds(), dot = parts[1].bounds();
  close(stem.cx, 0, 1e-9); close(dot.cx, 0, 1e-9);
  close(dot.cy - stem.cy, 5 - -2, 1e-9, 'the dot stays above the stem after the flip');   // stem centre y 8 -> -2, dot centre y 1 -> 5
  close(Math.max(stem.maxY, dot.maxY) + Math.min(stem.minY, dot.minY), 0, 1e-9, 'centred as a group');
  // islands inside holes come back as their own shapes: a target has two rings of material
  const rings = S2.paths('M0 0H10V10H0Z M2 2H8V8H2Z M4 4H6V6H4Z');
  assert.equal(rings.length, 2);
  close(rings[0].area, 64, 1e-9); close(rings[1].area, 4, 1e-9);
  assert.equal(rings[0].holes.length, 1); assert.equal(rings[1].holes.length, 0);
  const sized = S2.paths(d, { size: 6 });
  close(Math.max(...sized.map((s) => s.bounds().maxY)) - Math.min(...sized.map((s) => s.bounds().minY)), 6, 1e-9);
});

test('bad path data throws a message that says what is wrong', () => {
  const bad = [
    ['', /rasm: .*no closed area/],
    ['M0 0', /rasm: .*no closed area/],
    ['M0 0 L10 0', /rasm: .*no closed area/],
    ['M0 0 L10', /rasm: .*SVG path.*"L".*needs 2 numbers/],
    ['M0 0 C1 1 2 2 3', /rasm: .*SVG path.*"C".*needs 6 numbers/],
    ['10 10 L5 5', /rasm: SVG path data must start with M or m/],
    ['L0 0 10 10 10 0Z', /rasm: SVG path data must start with M or m/],
    ['M0 0 X5 5', /rasm: SVG path command "X" is not supported/],
    ['M0 0 L10 0 # 10 10 Z', /rasm: .*SVG path.*unexpected "#"/],
    ['M0 0 L1e999 0 L0 1Z', /rasm: .*SVG path/],
    ['M0 0 A1 1 0 2 1 5 5', /rasm: .*arc flag/],
    ['M0 0 Z 5', /rasm: .*SVG path/],
  ];
  for (const [d, re] of bad) assert.throws(() => S2.path(d), re, `path(${JSON.stringify(d)})`);
  assert.throws(() => S2.path(null), /rasm: .*SVG path data must be a string/);
  assert.throws(() => S2.path(42), /rasm: .*SVG path data must be a string/);
  assert.throws(() => S2.parsePath('M0 0 L1 1', { curveSeg: 0 }), /rasm: .*curveSeg/);
  // a figure-eight outline cannot be filled, and the error says so
  assert.throws(() => S2.path('M0 0 L1 1 L1 0 L0 1 Z'), /rasm: .*(crosses itself|zero area)/);
});

test('random polylines survive a round trip through path data', () => {
  const rng = mulberry32(31);
  for (let k = 0; k < 100; k++) {
    const pts = Array.from({ length: rng.int(3, 20) }, () => [rng.range(-50, 50), rng.range(-50, 50)]);
    const fmt = (v) => String(Math.round(v * 1000) / 1000);
    const round = pts.map(([x, y]) => [Number(fmt(x)), Number(fmt(y))]);
    let d = `M${fmt(round[0][0])} ${fmt(round[0][1])}`;
    let cur = round[0];
    for (let i = 1; i < round.length; i++) {
      const p = round[i], mode = rng.int(0, 3);
      if (mode === 0) d += `L${fmt(p[0])},${fmt(p[1])}`;
      else if (mode === 1) d += `l${fmt(p[0] - cur[0])} ${fmt(p[1] - cur[1])}`;
      else if (mode === 2) d += `H${fmt(p[0])}V${fmt(p[1])}`;
      else d += `h${fmt(p[0] - cur[0])}v${fmt(p[1] - cur[1])}`;
      cur = p;
    }
    const got = S2.parsePath(d)[0];
    // H then V adds a corner point; compare the points that were asked for
    for (const p of round) assert.ok(got.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-6), `point ${p} survives in "${d}"`);
    close(got[got.length - 1][0], cur[0], 1e-6); close(got[got.length - 1][1], cur[1], 1e-6);
  }
});
