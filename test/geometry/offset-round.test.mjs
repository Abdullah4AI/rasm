// insetLoop / Shape2.offset and roundCorners / poly({ round }).

import test from 'node:test';
import assert from 'node:assert/strict';
import * as S2 from '../../skills/rasm/engine/src/shapes.js';
import { mulberry32, close, near, area2, convexPolygon, starPolygon, selfIntersections, isConvex, TAU } from './helpers.mjs';

const perimeter = (l) => l.reduce((s, p, i) => s + Math.hypot(l[(i + 1) % l.length][0] - p[0], l[(i + 1) % l.length][1] - p[1]), 0);
/** Exterior (turning) angle at every vertex of a closed loop, in radians, positive for a left turn. */
const turns = (l) => l.map((c, i) => {
  const p = l[(i + l.length - 1) % l.length], q = l[(i + 1) % l.length];
  const ax = c[0] - p[0], ay = c[1] - p[1], bx = q[0] - c[0], by = q[1] - c[1];
  return Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
});
const inside = (p, loop, eps) => {   // p is inside a CONVEX counter-clockwise loop, or within eps of its edge
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / len < -eps) return false;
  }
  return true;
};
/** How far an inset can go before the first edge of a convex polygon shrinks to nothing. */
const collapseDistance = (l) => {
  const t = turns(l);
  let best = Infinity;
  for (let i = 0; i < l.length; i++) {
    const j = (i + 1) % l.length;
    const len = Math.hypot(l[j][0] - l[i][0], l[j][1] - l[i][1]);
    best = Math.min(best, len / (Math.tan(t[i] / 2) + Math.tan(t[j] / 2)));
  }
  return best;
};

test('insetLoop of a convex polygon: area shrinks by perimeter * d (exactly, with the corner term)', () => {
  const rng = mulberry32(21);
  for (let k = 0; k < 300; k++) {
    const loop = convexPolygon(rng, rng.int(3, 16)).map(([x, y]) => [x * 3, y * 3]);
    const d = collapseDistance(loop) * rng.range(0.02, 0.6);
    const out = S2.insetLoop(loop, d);
    const A = area2(loop), P = perimeter(loop);
    const corner = turns(loop).reduce((s, t) => s + Math.tan(t / 2), 0);
    assert.equal(out.length, loop.length);
    near(area2(out), A - P * d + d * d * corner, 1e-9, 'inset area');
    assert.ok(area2(out) >= A - P * d - 1e-12 && area2(out) < A, 'the area lost is at most perimeter * d');
    // for a small d the corner term vanishes: the area lost is perimeter * d to within a few percent
    const tiny = collapseDistance(loop) * 0.01;
    near(A - area2(S2.insetLoop(loop, tiny)), P * tiny, 0.05, 'area lost by a small inset');
    // every edge stays parallel to the one it came from, d away
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length], q = out[i];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      close(((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0])) / len, d, 1e-9, 'distance of the inset vertex from its edge');
    }
    // growing: the same law with the sign of d flipped, except that a spike sharper than ~29 degrees is blunted
    const grown = S2.insetLoop(loop, -d);
    const sharp = turns(loop).some((t) => t > 2.6);
    if (!sharp) near(area2(grown), A + P * d + d * d * corner, 1e-9, 'outset area');
    assert.ok(area2(grown) > A + P * d * 0.5 && area2(grown) <= A + P * d + d * d * corner + 1e-9, 'a blunted outset is a little smaller than the true one');
    for (let i = 0; i < loop.length; i++) assert.ok(Math.hypot(grown[i][0] - loop[i][0], grown[i][1] - loop[i][1]) <= 4 * d + 1e-9, 'no spike reaches further than 4 d');
  }
});

test('insetLoop never leaves the polygon, even at needle-sharp corners', () => {
  const rng = mulberry32(22);
  for (let k = 0; k < 300; k++) {
    // thin triangles and kites: corners as sharp as 2 degrees
    const w = rng.range(0.02, 0.6), h = rng.range(1, 4);
    const loop = rng() < 0.5 ? [[-w, 0], [w, 0], [rng.range(-w, w), h]] : [[0, -h], [w, 0], [0, h], [-w, 0]];
    const spin = rng.range(0, TAU), c = Math.cos(spin), s = Math.sin(spin);
    const turned = loop.map(([x, y]) => [x * c - y * s, x * s + y * c]);
    const d = collapseDistance(turned) * rng.range(0.05, 0.5);
    const out = S2.insetLoop(turned, d);
    for (const p of out) {
      assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]));
      assert.ok(inside(p, turned, 1e-9), `inset vertex ${p} left the polygon (w ${w}, h ${h}, d ${d})`);
    }
    assert.ok(area2(out) > 0, 'the inset loop keeps its winding');
    assert.equal(selfIntersections(out), 0);
  }
  // a true hairpin (the outline doubles back on itself) gives finite points
  for (const p of S2.insetLoop([[0, 0], [2, 0], [0, 0], [0, 2]], 0.1)) assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]));
});

test('offset(d) then offset(-d) returns to the start; holes move the other way', () => {
  const rng = mulberry32(23);
  for (let k = 0; k < 200; k++) {
    let loop;
    do loop = convexPolygon(rng, rng.int(4, 14)).map(([x, y]) => [x * 2, y * 2]); while (turns(loop).some((t) => t > 2.4));
    const s = S2.poly(loop);
    const d = collapseDistance(loop) * rng.range(0.05, 0.5) * (rng() < 0.5 ? 1 : -1);
    const back = s.offset(d).offset(-d);
    assert.equal(back.outer.length, s.outer.length);
    for (let i = 0; i < loop.length; i++) { close(back.outer[i][0], s.outer[i][0], 1e-9); close(back.outer[i][1], s.outer[i][1], 1e-9); }
    assert.ok(d > 0 ? s.offset(d).area > s.area : s.offset(d).area < s.area, 'offset(d > 0) grows the outline');
  }
  // growing a ring makes the outside bigger and the hole smaller
  const ring = S2.ring(2, 1, 64), grown = ring.offset(0.1);
  near(Math.abs(area2(grown.outer)), S2.circle(2.1, 64).area, 2e-3);
  near(Math.abs(area2(grown.holes[0])), S2.circle(0.9, 64).area, 2e-3);
  assert.ok(area2(grown.holes[0]) < 0 && area2(grown.outer) > 0);
  assert.deepEqual(S2.rect(2, 2).offset(0).outer, S2.rect(2, 2).outer);
  assert.throws(() => S2.rect(2, 2).offset(NaN), /rasm: .*offset.*finite/);
});

test('poly({ round }) on convex input: stays inside, stays convex, no crossings, no spikes', () => {
  const rng = mulberry32(24);
  for (let k = 0; k < 300; k++) {
    const pts = convexPolygon(rng, rng.int(3, 12), rng.range(0.5, 3), rng.range(0.5, 3));
    const raw = S2.poly(pts);
    // from a gentle fillet to a radius far too big for the shortest edge
    const r = rng() < 0.4 ? rng.range(5, 50) : rng.range(0.01, 0.6);
    const seg = rng.int(1, 12);
    const s = S2.poly(rng() < 0.5 ? pts : pts.slice().reverse(), { round: r, seg });
    for (const p of s.outer) {
      assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]), 'no NaN');
      assert.ok(inside(p, raw.outer, 1e-9), 'a rounded corner never pokes outside the polygon');
    }
    assert.ok(isConvex(s.outer), 'still convex');
    assert.equal(selfIntersections(s.outer), 0, 'no self-intersection');
    assert.ok(s.area > 0 && s.area <= raw.area + 1e-12, 'rounding only removes material from a convex shape');
    const b = s.bounds(), b0 = raw.bounds();
    assert.ok(b.minX >= b0.minX - 1e-9 && b.maxX <= b0.maxX + 1e-9 && b.minY >= b0.minY - 1e-9 && b.maxY <= b0.maxY + 1e-9, 'inside the bounds');
    // no spikes: no corner of the result is sharper than the sharpest corner it replaced
    const before = Math.max(...turns(raw.outer)), after = Math.max(...turns(s.outer).map(Math.abs));
    assert.ok(after <= before + 1e-9, `sharpest turn after rounding ${after} vs ${before} before`);
    // consecutive points never coincide
    for (let i = 0; i < s.outer.length; i++) {
      const q = s.outer[(i + 1) % s.outer.length];
      assert.ok(Math.hypot(q[0] - s.outer[i][0], q[1] - s.outer[i][1]) > 1e-9, 'no repeated points');
    }
  }
});

test('poly({ round }): an unclamped fillet removes r^2 (tan(a/2) - a/2) at each corner', () => {
  const rng = mulberry32(25);
  for (let k = 0; k < 100; k++) {
    let pts;
    do pts = convexPolygon(rng, rng.int(4, 9)).map(([x, y]) => [x * 4, y * 4]); while (turns(pts).some((t) => t > 2.2));
    const shortest = Math.min(...pts.map((p, i) => Math.hypot(pts[(i + 1) % pts.length][0] - p[0], pts[(i + 1) % pts.length][1] - p[1])));
    const worst = Math.max(...turns(pts).map((t) => Math.tan(t / 2)));
    const r = (shortest * 0.45) / worst * rng.range(0.2, 1);   // tangent length r tan(a/2) stays under half of every edge
    const s = S2.poly(pts, { round: r, seg: 24 });
    const expected = area2(pts) - turns(pts).reduce((sum, t) => sum + r * r * (Math.tan(t / 2) - t / 2), 0);
    near(s.area, expected, 2e-4, 'rounded area');
    // every corner now turns at most half as much as the corner it replaced
    assert.ok(Math.max(...turns(s.outer)) <= Math.max(...turns(pts)) / 2 + 1e-9, 'fillets halve the sharpest turn');
    // the arcs really have radius r: every new point is at distance r from one fillet centre
    const centres = pts.map((c, i) => {
      const t = turns(pts)[i];
      const p = pts[(i + pts.length - 1) % pts.length], q = pts[(i + 1) % pts.length];
      const ux = (p[0] - c[0]), uy = (p[1] - c[1]), vx = q[0] - c[0], vy = q[1] - c[1];
      const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
      const bx = ux / lu + vx / lv, by = uy / lu + vy / lv, lb = Math.hypot(bx, by);
      const dist = r / Math.cos(t / 2);
      return [c[0] + (bx / lb) * dist, c[1] + (by / lb) * dist];
    });
    for (const p of s.outer) {
      const nearest = Math.min(...centres.map((c) => Math.abs(Math.hypot(p[0] - c[0], p[1] - c[1]) - r)));
      close(nearest, 0, 1e-9, 'a rounded point lies on a circle of radius r');
    }
  }
});

test('poly({ round: [...] }): each radius belongs to its own point, whichever way the points wind', () => {
  const sq = [[0, 0], [4, 0], [4, 4], [0, 4]];
  for (const pts of [sq, sq.slice().reverse()]) {
    const radii = pts.map((p) => (p[0] === 0 && p[1] === 0 ? 1 : 0));   // round only the corner at the origin
    const s = S2.poly(pts, { round: radii, seg: 8 });
    const has = (x, y) => s.outer.some((p) => Math.hypot(p[0] - x, p[1] - y) < 1e-9);
    assert.ok(!has(0, 0), 'the corner at the origin is rounded away');
    assert.ok(has(4, 0) && has(4, 4) && has(0, 4), 'the other three corners are kept sharp');
    assert.ok(has(1, 0) && has(0, 1), 'the fillet starts one radius from the corner');
    near(s.area, 16 - (1 - Math.PI / 4), 2e-3);
  }
  // repeated points in the input do not shift the radii onto the wrong corners
  const s = S2.poly([[0, 0], [0, 0], [4, 0], [4, 4], [0, 4], [0, 0]], { round: [1, 1, 0, 0, 0, 1], seg: 8 });
  assert.ok(s.outer.some((p) => Math.hypot(p[0] - 4, p[1]) < 1e-9), 'corner [4, 0] stays sharp');
  assert.ok(!s.outer.some((p) => Math.hypot(p[0], p[1]) < 1e-9), 'corner [0, 0] is rounded');
  assert.throws(() => S2.poly(sq, { round: [1, 1] }), /rasm: .*round.*one radius per point/);
  assert.throws(() => S2.poly(sq, { round: -1 }), /rasm: .*round/);
});

test('roundCorners on concave outlines: finite, inside the bounds, reflex corners are filleted too', () => {
  const rng = mulberry32(26);
  for (let k = 0; k < 200; k++) {
    const pts = starPolygon(rng, rng.int(5, 20), 0.6, 1).map(([x, y]) => [x * 3, y * 3]);
    const raw = S2.poly(pts);
    const s = S2.poly(pts, { round: rng.range(0.02, 3), seg: rng.int(1, 8) });
    const b = s.bounds(), b0 = raw.bounds();
    for (const p of s.outer) assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]));
    assert.ok(b.minX >= b0.minX - 1e-9 && b.maxX <= b0.maxX + 1e-9 && b.minY >= b0.minY - 1e-9 && b.maxY <= b0.maxY + 1e-9, 'inside the bounds');
    assert.ok(s.area > 0);
    assert.ok(Math.max(...turns(s.outer).map(Math.abs)) <= Math.max(...turns(raw.outer).map(Math.abs)) + 1e-9, 'no corner gets sharper');
  }
  // an L: the inner (reflex) corner gains material, the outer corners lose it
  const L = [[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]];
  const only = (i) => S2.poly(L, { round: L.map((_, j) => (j === i ? 0.5 : 0)), seg: 16 }).area;
  assert.ok(only(3) > 12, 'filleting the inside corner adds material');
  assert.ok(only(0) < 12, 'filleting an outside corner removes material');
  // direct calls with a messy loop (repeated points, three on a line) still give finite points
  for (const p of S2.roundCorners([[0, 0], [1, 0], [1, 0], [2, 0], [2, 2], [0, 2]], 0.3)) assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]));
});
