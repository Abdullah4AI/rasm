// Shape2: orientation, area of every maker, transforms.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as S2 from '../../skills/rasm/engine/src/shapes.js';
import { mulberry32, close, near, area2, starPolygon, convexPolygon, selfIntersections, TAU, DEG } from './helpers.mjs';

const { Shape2 } = S2;

test('outer loop is counter-clockwise and holes clockwise, whatever order the points come in', () => {
  const rng = mulberry32(11);
  for (let k = 0; k < 200; k++) {
    let outer = starPolygon(rng, rng.int(3, 24), 0.7, 1).map(([x, y]) => [x * 4, y * 4]);
    let hole1 = starPolygon(rng, rng.int(3, 12), 0.3, 0.5).map(([x, y]) => [x - 1.2, y]);
    let hole2 = starPolygon(rng, rng.int(3, 12), 0.3, 0.5).map(([x, y]) => [x + 1.2, y]);
    if (rng() < 0.5) outer = outer.reverse();
    if (rng() < 0.5) hole1 = hole1.reverse();
    if (rng() < 0.5) hole2 = hole2.reverse();
    // start anywhere on the loop, and sometimes repeat the first point at the end (as SVG tools do)
    const spin = (l) => { const s = rng.int(0, l.length - 1); const r = [...l.slice(s), ...l.slice(0, s)]; return rng() < 0.3 ? [...r, r[0]] : r; };
    const s = new Shape2(spin(outer), [spin(hole1), spin(hole2)]);
    assert.ok(area2(s.outer) > 0, 'outer is counter-clockwise');
    assert.equal(s.holes.length, 2);
    for (const h of s.holes) assert.ok(area2(h) < 0, 'hole is clockwise');
    close(s.area, Math.abs(area2(outer)) - Math.abs(area2(hole1)) - Math.abs(area2(hole2)), 1e-9, 'area = outer - holes');
    assert.equal(s.loops.length, 3);
  }
});

test('a shape is immutable and its methods return new shapes', () => {
  const s = S2.rect(2, 1);
  assert.ok(Object.isFrozen(s));
  const t = s.translate(1, 0);
  assert.notEqual(s, t);
  assert.deepEqual(s.bounds().cx, 0);
  assert.deepEqual(t.bounds().cx, 1);
});

test('rect, rrect, circle, ellipse, ngon, ring, sector, pill, star, gear: area matches the formula', () => {
  const rng = mulberry32(12);
  for (let k = 0; k < 60; k++) {
    const w = rng.range(0.2, 9), h = rng.range(0.2, 9);
    close(S2.rect(w, h).area, w * h, 1e-9, 'rect');
    near(S2.rect(w, h).perimeter, 2 * (w + h), 1e-12, 'rect perimeter');

    // rounded rectangle: the corner arcs are polygons inscribed in a quarter circle
    const seg = rng.int(2, 24);
    const r = rng.range(0, Math.min(w, h) / 2);
    const quarter = (rad) => (seg / 2) * rad * rad * Math.sin(Math.PI / 2 / seg);   // inscribed fan
    close(S2.rrect(w, h, r, seg).area, w * h - 4 * (r * r - quarter(r)), 1e-9 * w * h + 1e-12, 'rrect');
    const rs = [0, 1, 2, 3].map(() => (rng() < 0.3 ? 0 : rng.range(0, Math.min(w, h) / 2)));
    close(S2.rrect(w, h, rs, seg).area, w * h - rs.reduce((a, q) => a + q * q - quarter(q), 0), 1e-9 * w * h + 1e-12, 'rrect with four radii');
    // a radius larger than fits is clamped, never an inside-out outline
    const big = S2.rrect(w, h, 99, seg);
    assert.ok(big.area > 0 && big.area <= w * h + 1e-9);
    assert.equal(selfIntersections(big.outer), 0, 'clamped rrect does not cross itself');

    const n = rng.int(3, 96);
    const rad = rng.range(0.1, 5), rx = rng.range(0.1, 5), ry = rng.range(0.1, 5);
    const inscribed = (count) => (count / 2) * Math.sin(TAU / count);                // area of a unit n-gon
    near(S2.circle(rad, n).area, inscribed(n) * rad * rad, 1e-12, 'circle');
    near(S2.ellipse(rx, ry, n).area, inscribed(n) * rx * ry, 1e-12, 'ellipse');
    near(S2.ngon(n, rad, rng.range(0, 360)).area, inscribed(n) * rad * rad, 1e-12, 'ngon');
    near(S2.circle(rad).area, Math.PI * rad * rad, 0.003, 'default circle is within 0.3% of a true circle');

    const r2 = rad * rng.range(0.1, 0.95);
    near(S2.ring(rad, r2, n).area, inscribed(n) * (rad * rad - r2 * r2), 1e-10, 'ring');
    near(S2.ring(r2, rad, n).area, inscribed(n) * (rad * rad - r2 * r2), 1e-10, 'ring with the radii swapped');
    assert.equal(S2.ring(rad, r2, n).holes.length, 1);

    // sector: `steps` chords across the sweep
    const a0 = rng.range(-360, 360), span = rng.range(5, 355) * (rng() < 0.5 ? 1 : -1);
    const sseg = rng.int(4, 64);
    const steps = Math.max(2, Math.ceil((sseg * Math.abs(span)) / 360));
    const fan = (steps / 2) * Math.sin((Math.abs(span) * DEG) / steps);
    near(S2.sector(rad, a0, a0 + span, 0, sseg).area, fan * rad * rad, 1e-9, 'pie slice');
    near(S2.sector(rad, a0, a0 + span, r2, sseg).area, fan * (rad * rad - r2 * r2), 1e-9, 'annular sector');

    near(S2.pill(w, h, seg).area, S2.rrect(w, h, Math.min(w, h) / 2, seg).area, 1e-12, 'pill');

    const points = rng.int(3, 12), ro = rng.range(1, 3), ri = ro * rng.range(0.2, 0.9);
    near(S2.star(points, ro, ri).area, points * ro * ri * Math.sin(Math.PI / points), 1e-10, 'star');

    const teeth = rng.int(6, 40), depth = rad * rng.range(0.05, 0.4);
    const g = S2.gear(teeth, rad, depth);
    assert.ok(g.area > Math.PI * (rad - depth) ** 2 * 0.95 && g.area < Math.PI * rad * rad, 'gear area lies between its root and tip circles');
    assert.equal(g.outer.length, teeth * 5);
    assert.equal(selfIntersections(g.outer), 0, 'gear outline does not cross itself');
  }
});

test('sector handles full turns and bad angles without spikes', () => {
  // a whole turn is a disc or a ring, not a slice with a zero-width cut
  const disc = S2.sector(2, 0, 360);
  near(disc.area, S2.circle(2, 32).area, 1e-9, 'sector(r, 0, 360) is a disc');
  assert.equal(disc.holes.length, 0);
  const ring = S2.sector(2, 30, 30 + 720, 1);
  near(ring.area, S2.ring(2, 1, 32).area, 1e-9, 'a sector of two turns with an inner radius is a ring');
  assert.equal(ring.holes.length, 1);
  assert.throws(() => S2.sector(2, 10, 10), /rasm: .*sector/);
  assert.throws(() => S2.sector(0, 0, 90), /rasm: .*radius/);
});

test('translate, rotate, scale, mirror and center change area and bounds as expected', () => {
  const rng = mulberry32(13);
  for (let k = 0; k < 120; k++) {
    const s = new Shape2(starPolygon(rng, rng.int(5, 30)).map(([x, y]) => [x * 3, y * 2]), [starPolygon(rng, 7, 0.2, 0.4)]);
    const a = s.area, p = s.perimeter;
    const dx = rng.range(-9, 9), dy = rng.range(-9, 9), deg = rng.range(-720, 720);
    near(s.translate(dx, dy).area, a, 1e-9, 'translate keeps area');
    near(s.rotate(deg).area, a, 1e-9, 'rotate keeps area');
    near(s.rotate(deg).perimeter, p, 1e-9, 'rotate keeps perimeter');
    near(s.mirror().area, a, 1e-12, 'mirror keeps area');
    const sx = rng.range(0.2, 4) * (rng() < 0.3 ? -1 : 1), sy = rng.range(0.2, 4) * (rng() < 0.3 ? -1 : 1);
    near(s.scale(sx, sy).area, a * Math.abs(sx * sy), 1e-9, 'scale multiplies area');
    near(s.scale(sx).area, a * sx * sx, 1e-9, 'uniform scale');
    near(s.scale(sx).perimeter, p * Math.abs(sx), 1e-9, 'uniform scale multiplies perimeter');
    for (const t of [s.mirror(), s.scale(sx, sy), s.rotate(deg)]) {
      assert.ok(area2(t.outer) > 0, 'still counter-clockwise after the transform');
      assert.ok(area2(t.holes[0]) < 0, 'hole still clockwise after the transform');
    }
    const b = s.translate(dx, dy).bounds(), b0 = s.bounds();
    close(b.cx, b0.cx + dx, 1e-9); close(b.cy, b0.cy + dy, 1e-9); close(b.w, b0.w, 1e-9); close(b.h, b0.h, 1e-9);
    const c = s.translate(dx, dy).center().bounds();
    close(c.cx, 0, 1e-9); close(c.cy, 0, 1e-9);
    // rotate turns points counter-clockwise: [1, 0] by 90 degrees lands on [0, 1]
    const q = S2.rect(2, 2).translate(5, 0).rotate(90).bounds();
    close(q.cx, 0, 1e-9); close(q.cy, 5, 1e-9);
  }
});

test('hole() places a shape as a hole and keeps the area honest', () => {
  const plate = S2.rect(10, 6).hole(S2.circle(1, 40), 2, 1).hole(S2.rect(1, 1), -3, -1);
  near(plate.area, 60 - S2.circle(1, 40).area - 1, 1e-12);
  const b = plate.holes[0].reduce((m, [x, y]) => [Math.min(m[0], x), Math.max(m[1], x), Math.min(m[2], y), Math.max(m[3], y)], [9, -9, 9, -9]);
  close((b[0] + b[1]) / 2, 2, 1e-9); close((b[2] + b[3]) / 2, 1, 1e-9);
});

test('bad shapes throw messages that say what to fix', () => {
  assert.throws(() => new Shape2([[0, 0], [1, 0]]), /rasm: a shape needs at least 3 distinct points/);
  assert.throws(() => new Shape2([[0, 0], [1, 0], [2, 0]]), /rasm: a shape has zero area/);
  assert.throws(() => new Shape2([[0, 0], [1, 0], [NaN, 1]]), /rasm: a shape point must be two finite numbers \[x, y\], got \[NaN, 1\]/);
  assert.throws(() => new Shape2([['0', '0'], [1, 0], [0, 1]]), /got \["0", "0"\]/);
  assert.throws(() => S2.rect(0, 2), /rasm: rect.*width.*greater than 0/);
  assert.throws(() => S2.rect(2, -1), /rasm: rect.*height.*greater than 0/);
  assert.throws(() => S2.circle(-1), /rasm: .*radius.*greater than 0/);
  assert.throws(() => S2.circle(1, 2), /rasm: .*seg.*at least 3/);
  assert.throws(() => S2.ngon(2, 1), /rasm: .*at least 3/);
  assert.throws(() => S2.rrect(2, 1, NaN), /rasm: .*finite/);
  assert.throws(() => S2.star(5, 1, 0), /rasm: .*greater than 0/);
  assert.throws(() => S2.gear(2, 1), /rasm: .*teeth/);
  assert.throws(() => S2.gear(12, 1, 1.5), /rasm: .*depth/);
  assert.throws(() => S2.poly('nope'), /rasm: .*points/);
  assert.throws(() => S2.poly([[0, 0], [1, 0], 'x']), /rasm: .*point/);
  assert.throws(() => S2.rect(1, 1).hole({}), /rasm: hole\(\) needs a shape/);
  assert.throws(() => S2.rect(1, 1).scale(0), /rasm: .*scale/);
});

test('convex polygons stay convex and simple through poly()', () => {
  const rng = mulberry32(14);
  for (let k = 0; k < 100; k++) {
    const pts = convexPolygon(rng, rng.int(3, 14), rng.range(0.5, 4), rng.range(0.5, 4));
    const s = S2.poly(rng() < 0.5 ? pts : pts.slice().reverse());
    assert.equal(s.outer.length, pts.length);
    near(s.area, Math.abs(area2(pts)), 1e-12);
  }
});
