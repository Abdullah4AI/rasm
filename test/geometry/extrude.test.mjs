// extrude(): closed manifolds for any outline, exact volumes, rims on the top face.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as S2 from '../../skills/rasm/engine/src/shapes.js';
import * as S3 from '../../skills/rasm/engine/src/solids.js';
import { mulberry32, close, near, area2, convexPolygon, starPolygon, selfIntersections, assertClosed, TAU } from './helpers.mjs';

const perimeter = (l) => l.reduce((s, p, i) => s + Math.hypot(l[(i + 1) % l.length][0] - p[0], l[(i + 1) % l.length][1] - p[1]), 0);
const turns = (l) => l.map((c, i) => {
  const p = l[(i + l.length - 1) % l.length], q = l[(i + 1) % l.length];
  const ax = c[0] - p[0], ay = c[1] - p[1], bx = q[0] - c[0], by = q[1] - c[1];
  return Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
});
const collapseDistance = (l) => {
  const t = turns(l);
  let best = Infinity;
  for (let i = 0; i < l.length; i++) {
    const j = (i + 1) % l.length;
    best = Math.min(best, Math.hypot(l[j][0] - l[i][0], l[j][1] - l[i][1]) / (Math.tan(t[i] / 2) + Math.tan(t[j] / 2)));
  }
  return best;
};

/** A random outline with 0 to 3 holes that are safely inside it. Returns the shape and a label. */
function randomShape(rng) {
  const kind = rng.int(0, 6);
  let shape, inner;      // inner: radius of a disc around the origin that is inside the outline
  if (kind === 0) { const w = rng.range(1, 5), h = rng.range(1, 5); shape = S2.rect(w, h); inner = Math.min(w, h) / 2; }
  else if (kind === 1) { const w = rng.range(1, 5), h = rng.range(1, 5); shape = S2.rrect(w, h, rng.range(0, 1), rng.int(1, 8)); inner = Math.min(w, h) / 2; }
  else if (kind === 2) { const r = rng.range(0.5, 3); shape = S2.circle(r, rng.int(3, 64)); inner = r * 0.5; }
  else if (kind === 3) { shape = S2.poly(starPolygon(rng, rng.int(5, 40), 0.6, 1).map(([x, y]) => [x * 3, y * 3])); inner = 1.2; }
  else if (kind === 4) { shape = S2.gear(rng.int(6, 30), 2, rng.range(0.1, 0.5)); inner = 1.2; }
  else if (kind === 5) { shape = S2.poly(convexPolygon(rng, rng.int(3, 12), 2, 2)); inner = 0; }
  else { shape = S2.pill(rng.range(2, 5), rng.range(0.5, 1.5), rng.int(2, 10)); inner = 0.25; }
  let holes = 0;
  if (inner > 0 && rng() < 0.6) {
    const layouts = [[[0, 0, 0.6]], [[-0.45, 0, 0.3], [0.45, 0, 0.3]], [[-0.5, -0.3, 0.22], [0.5, -0.3, 0.22], [0, 0.45, 0.22]]];
    for (const [x, y, r] of rng.pick(layouts)) {
      const hole = rng() < 0.5 ? S2.circle(inner * r, rng.int(3, 24)) : S2.poly(starPolygon(rng, rng.int(3, 9), 0.6, 1).map(([px, py]) => [px * inner * r, py * inner * r]));
      shape = shape.hole(hole, x * inner, y * inner);
      holes++;
    }
  }
  return { shape, holes, label: `kind ${kind} with ${holes} holes` };
}

test('a plain prism of any outline is a closed manifold of volume area * height', () => {
  const rng = mulberry32(51);
  for (let k = 0; k < 250; k++) {
    const { shape, holes, label } = randomShape(rng);
    const h = 10 ** rng.range(-1.5, 1);
    const geo = S3.extrude(shape, h);
    const { volume } = assertClosed(geo, `#${k} ${label}`, { euler: 2 - 2 * holes });
    near(volume, shape.area * h, 2e-5, `#${k} ${label}: volume`);
    assert.deepEqual(geo.rims, [], 'no rim without a fillet');
    const b = S3.geoBounds(geo), sb = shape.bounds();
    close(b.min[2], 0, 0); close(b.max[2], h, 1e-6 * h);
    close(b.min[0], sb.minX, 1e-5); close(b.max[0], sb.maxX, 1e-5); close(b.min[1], sb.minY, 1e-5); close(b.max[1], sb.maxY, 1e-5);
  }
});

test('outlines with points in a straight line, or repeated, still close (no T-junctions at the caps)', () => {
  const rng = mulberry32(52);
  const subdivide = (loop, pieces) => loop.flatMap((p, i) => {
    const q = loop[(i + 1) % loop.length];
    const n = pieces();
    return Array.from({ length: n }, (_, k) => [p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
  });
  for (let k = 0; k < 200; k++) {
    // corners on a grid of exact binary fractions, so the extra points are exactly on the edges
    const base = rng.pick([
      [[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]],                       // L
      [[0, 0], [6, 0], [6, 4], [4, 4], [4, 2], [2, 2], [2, 4], [0, 4]],       // U
      [[0, 0], [4, 0], [4, 4], [0, 4]],
      [[0, 0], [2, 0], [2, 1], [4, 1], [4, 3], [2, 3], [2, 4], [0, 4]],       // T on its side
    ]);
    const outer = subdivide(base, () => rng.int(1, 4));
    let shape = S2.poly(rng() < 0.5 ? outer : outer.slice().reverse());
    let holes = 0;
    if (rng() < 0.6) { shape = new S2.Shape2(shape.outer, [subdivide([[0.5, 0.5], [1.5, 0.5], [1.5, 1.5], [0.5, 1.5]], () => rng.int(1, 3))]); holes = 1; }
    const opts = rng() < 0.5 ? {} : { round: 0.125, roundBottom: rng() < 0.5 ? 0.125 : 0, taper: rng() < 0.5 ? 0.0625 : 0 };
    const geo = S3.extrude(shape, 1, opts);
    const { volume } = assertClosed(geo, `#${k} with ${outer.length} outline points`, { euler: 2 - 2 * holes });
    if (!opts.round) near(volume, shape.area, 2e-5);
  }
  // a half disc: the centre of the straight side lies on the line between the two arc ends
  assertClosed(S3.extrude(S2.sector(2, 0, 180), 1), 'half disc');
  assertClosed(S3.extrude(S2.sector(2, 0, 180, 1), 1), 'half ring');
  // a pill whose straight sides have a point in the middle
  assertClosed(S3.extrude(S2.poly([[-2, -1], [0, -1], [2, -1], [2, 1], [0, 1], [-2, 1]], { round: 1 }), 1), 'pill from a polygon');
});

/** Volume of a convex prism whose outline is inset by d(z), from the mitre-offset area law and Simpson's rule. */
function expectedVolume(loop, profile) {
  const A = area2(loop), P = perimeter(loop), C = turns(loop).reduce((s, t) => s + Math.tan(t / 2), 0);
  const area = (d) => A - P * d + C * d * d;
  let v = 0;
  for (let i = 0; i + 1 < profile.length; i++) {
    const [d0, z0] = profile[i], [d1, z1] = profile[i + 1];
    v += ((z1 - z0) / 6) * (area(d0) + 4 * area((d0 + d1) / 2) + area(d1));
  }
  return v;
}

/** The documented side profile of extrude(): [inset, z] from bottom to top. */
function sideProfile(h, { round = 0, roundBottom = 0, taper = 0, seg = 4 }) {
  const prof = [];
  if (roundBottom > 0) for (let i = 0; i <= seg; i++) { const a = (i / seg) * (Math.PI / 2); prof.push([roundBottom * (1 - Math.sin(a)), roundBottom * (1 - Math.cos(a))]); }
  else prof.push([0, 0]);
  if (round > 0) for (let i = 0; i <= seg; i++) { const a = (i / seg) * (Math.PI / 2); prof.push([round * (1 - Math.cos(a)), h - round + round * Math.sin(a)]); }
  else prof.push([0, h]);
  return prof.map(([d, z]) => [d + (taper * z) / h, z]);
}

test('round, roundBottom and taper on convex outlines: closed, and the volume is exactly what the profile says', () => {
  const rng = mulberry32(53);
  for (let k = 0; k < 250; k++) {
    let loop;
    do loop = convexPolygon(rng, rng.int(3, 14)).map(([x, y]) => [x * 3, y * 3]); while (turns(loop).some((t) => t > 2.4));
    const shape = S2.poly(loop);
    const h = rng.range(0.3, 4);
    const room = collapseDistance(loop) * 0.6;
    const o = { seg: rng.int(1, 8) };
    if (rng() < 0.7) o.round = Math.min(h * 0.45, room * rng.range(0.05, 0.45));
    if (rng() < 0.5) o.roundBottom = Math.min(h * 0.45, room * rng.range(0.05, 0.45));
    if (rng() < 0.5) o.taper = room * rng.range(-0.5, 0.5);
    const geo = S3.extrude(shape, h, o);
    const { volume } = assertClosed(geo, `#${k} ${JSON.stringify(o)}`);
    near(volume, expectedVolume(shape.outer, sideProfile(h, o)), 5e-5, `#${k} ${JSON.stringify(o)}: volume`);
    const b = S3.geoBounds(geo);
    close(b.min[2], 0, 0); close(b.max[2], h, 1e-6 * h);
  }
});

test('any mix of options on any outline gives a closed manifold, even when the fillets are too big to fit', () => {
  const rng = mulberry32(54);
  for (let k = 0; k < 400; k++) {
    const { shape, holes, label } = randomShape(rng);
    const h = 10 ** rng.range(-1.2, 0.8);
    const o = {};
    const size = () => (rng() < 0.3 ? rng.range(0.5, 20) : rng.range(0.005, 0.4));     // sometimes far too big
    if (rng() < 0.7) o.round = size();
    if (rng() < 0.5) o.roundBottom = size();
    if (rng() < 0.5) o.taper = size() * (rng() < 0.3 ? -0.3 : 1);
    if (rng() < 0.5) o.seg = rng.int(1, 9);
    if (rng() < 0.2) o.rim = false;
    const what = `#${k} ${label}, height ${h.toFixed(3)}, ${JSON.stringify(o)}`;
    const geo = S3.extrude(shape, h, o);
    const { volume } = assertClosed(geo, what, { euler: 2 - 2 * holes });
    const flare = Math.max(0, -(o.taper || 0));
    const sb = shape.bounds();
    const grown = (sb.w + 2 * flare) * (sb.h + 2 * flare) * h;
    assert.ok(volume < grown * 1.000001, `${what}: volume ${volume} fits its bounding box ${grown}`);
    if (!(o.taper < 0)) assert.ok(volume <= shape.area * h * (1 + 1e-5), `${what}: fillets and drafts only remove material`);
    const b = S3.geoBounds(geo);
    close(b.min[2], 0, 0, what); close(b.max[2], h, 1e-6 * h, what);
    assert.ok(b.min[0] >= sb.minX - flare * 4.2 - 1e-5 && b.max[0] <= sb.maxX + flare * 4.2 + 1e-5, `${what}: x stays inside the outline`);
    assert.ok(b.min[1] >= sb.minY - flare * 4.2 - 1e-5 && b.max[1] <= sb.maxY + flare * 4.2 + 1e-5, `${what}: y stays inside the outline`);

    // rims: one closed loop per outline loop, lying on the top face, made of mesh vertices
    if (o.round > 0 && o.rim !== false && (o.seg ?? 4) >= 2) {
      // one rim per loop; a loop whose top has shrunk to a dot under a very large fillet has none
      const gentle = o.round <= 0.02 * Math.min(sb.w, sb.h) && Math.abs(o.taper || 0) <= 0.02 * Math.min(sb.w, sb.h);
      assert.ok(geo.rims.length <= 1 + holes && (!gentle || geo.rims.length === 1 + holes), `${what}: ${geo.rims.length} rims for ${1 + holes} loops`);
      const top = [];
      for (let i = 0; i < geo.positions.length; i += 3) if (Math.abs(geo.positions[i + 2] - h) < 1e-6 * h) top.push([geo.positions[i], geo.positions[i + 1]]);
      const reach = 5e-5 * Math.hypot(sb.w + 2 * flare, sb.h + 2 * flare, h);        // vertices this close are welded into one
      geo.rims.forEach((rim, r) => {
        assert.ok(rim.length >= 3, `${what}: rim ${r} is a loop`);
        for (const p of rim) {
          close(p[2], h, 1e-9 * h + 1e-12, `${what}: rim ${r} lies on the top face`);
          assert.ok(top.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) <= reach), `${what}: rim ${r} runs through vertices of the top face`);
        }
        assert.equal(selfIntersections(rim), 0, `${what}: rim ${r} does not cross itself`);
        const first = rim[0], last = rim[rim.length - 1];
        assert.ok(Math.hypot(first[0] - last[0], first[1] - last[1]) > 0, `${what}: the closing point is not repeated`);
      });
      for (const rim of geo.rims) assert.ok(Math.abs(area2(rim)) <= Math.abs(area2(shape.outer)) * (1 + 1e-9) + (o.taper < 0 ? Infinity : 0), `${what}: a rim is no bigger than the outline`);
    } else assert.deepEqual(geo.rims, [], `${what}: no rim`);
  }
});

test('fillet details: a quarter circle of `seg` steps, seg 1 is a chamfer, equal top and bottom fillets meet cleanly', () => {
  const ringsOf = (geo) => [...new Set(Array.from({ length: geo.positions.length / 3 }, (_, i) => geo.positions[3 * i + 2]))].sort((a, b) => a - b);
  const sq = S2.rect(4, 4);
  assert.equal(ringsOf(S3.extrude(sq, 2)).length, 2);
  assert.equal(ringsOf(S3.extrude(sq, 2, { round: 0.5 })).length, 6, 'default fillet: 4 steps');
  assert.equal(ringsOf(S3.extrude(sq, 2, { round: 0.5, seg: 1 })).length, 3, 'seg 1: one flat bevel');
  assert.equal(ringsOf(S3.extrude(sq, 2, { round: 0.5, roundBottom: 0.5, seg: 3 })).length, 8);
  // top and bottom fillets that use the whole height share the middle ring instead of doubling it
  const full = S3.extrude(sq, 2, { round: 1, roundBottom: 1, seg: 4 });
  assert.equal(ringsOf(full).length, 9);
  assertClosed(full, 'full-height fillets');
  // the fillet is a true quarter circle: points on the +x wall lie on a circle of radius r centred r below the top and r in from the wall
  const geo = S3.extrude(S2.poly([[-2, -2], [2, -2], [2, -1], [2, 0], [2, 1], [2, 2], [-2, 2]]), 2, { round: 0.5, seg: 8 });
  let onFillet = 0;
  for (let i = 0; i < geo.positions.length; i += 3) {
    const [x, y, z] = geo.positions.subarray(i, i + 3);
    if (Math.abs(y) < 1.4 && z >= 1.5 - 1e-6 && x >= 1.5 - 1e-6) { close(Math.hypot(x - 1.5, z - 1.5), 0.5, 1e-6, 'on the fillet'); onFillet++; }
  }
  assert.ok(onFillet >= 27, `fillet points checked: ${onFillet}`);
  // a chamfer shows as two hard edges, so it needs no rim; a fillet is smooth and gets a rim line where it meets the top
  assert.equal(S3.extrude(sq, 2, { round: 0.5, seg: 1 }).rims.length, 0);
  assert.equal(S3.extrude(sq, 2, { round: 0.5, seg: 2 }).rims.length, 1);
  assert.equal(S3.extrude(sq, 2, { round: 0.5, rim: false }).rims.length, 0);
  assert.equal(S3.extrude(S2.circle(1), 3, { round: 1 }).rims.length, 0, 'a fully rounded top (a bullet) has no dot of a rim');
  // the rim is the top ring: for a square of 4 with a 0.5 fillet it is the square of 3
  const rim = S3.extrude(sq, 2, { round: 0.5 }).rims[0];
  close(area2(rim), 9, 1e-9);
  assert.ok(rim.every((p) => p[2] === 2));
  // taper: the top is the outline moved in by `taper`; a negative taper flares
  close(S3.geoBounds(S3.extrude(sq, 2, { taper: 0.5 })).max[0], 2, 1e-6);
  const topOf = (g) => { let m = 0; for (let i = 0; i < g.positions.length; i += 3) if (g.positions[i + 2] === 2) m = Math.max(m, g.positions[i]); return m; };
  close(topOf(S3.extrude(sq, 2, { taper: 0.5 })), 1.5, 1e-6);
  close(topOf(S3.extrude(sq, 2, { taper: -0.5 })), 2.5, 1e-6);
});

test('extrude rejects bad input with a message that says what to pass', () => {
  assert.throws(() => S3.extrude([[0, 0], [1, 0], [1, 1]], 1), /rasm: .*needs a shape made with k\.rect/);
  assert.throws(() => S3.extrude(S2.rect(1, 1), 0), /rasm: .*height must be greater than 0/);
  assert.throws(() => S3.extrude(S2.rect(1, 1), -2), /rasm: .*height must be greater than 0/);
  assert.throws(() => S3.extrude(S2.rect(1, 1), NaN), /rasm: .*height must be a finite number/);
  assert.throws(() => S3.extrude(S2.rect(1, 1), 1, { round: NaN }), /rasm: .*round must be a finite number/);
  assert.throws(() => S3.extrude(S2.rect(1, 1), 1, { round: -0.1 }), /rasm: .*round must not be negative/);
  assert.throws(() => S3.extrude(S2.rect(1, 1), 1, { roundBottom: -0.1 }), /rasm: .*roundBottom must not be negative/);
  assert.throws(() => S3.extrude(S2.rect(1, 1), 1, { taper: Infinity }), /rasm: .*taper must be a finite number/);
  assert.throws(() => S3.extrude(S2.rect(1, 1), 1, { seg: 0 }), /rasm: .*seg/);
  // a hole that pokes out of the outline cannot be capped, and the error says which thing to check
  assert.throws(() => S3.extrude(S2.rect(2, 2).hole(S2.circle(0.5), 1, 0), 1), /rasm: .*hole/);
  assert.throws(() => S3.extrude(new S2.Shape2([[0, 0], [2, 2], [2, 0], [0, 1.5]]), 1), /rasm: .*crosses itself/);
});

/** A rectilinear outline on a 0.1 grid: columns side by side, so it has necks, steps and edges in line. */
function skyline(rng) {
  const cols = rng.int(2, 7), xs = [0], top = [], bot = [];
  for (let i = 0; i < cols; i++) xs.push(Math.round((xs[i] + rng.pick([0.2, 0.3, 0.4, 0.5, 1, 1.5])) * 10) / 10);
  for (let i = 0; i < cols; i++) { bot.push(rng.pick([0, 0, 0.1, 0.3, 0.5])); top.push(Math.round((bot[i] + rng.pick([0.2, 0.4, 0.5, 1, 1.3, 2])) * 10) / 10); }
  for (let i = 1; i < cols; i++) {
    if (Math.min(top[i], top[i - 1]) - Math.max(bot[i], bot[i - 1]) < 0.15) { bot[i] = bot[i - 1]; top[i] = Math.max(Math.round((top[i - 1] + 0.2) * 10) / 10, bot[i] + 0.4); }
  }
  const pts = [];
  for (let i = 0; i < cols; i++) pts.push([xs[i], bot[i]], [xs[i + 1], bot[i]]);
  for (let i = cols - 1; i >= 0; i--) pts.push([xs[i + 1], top[i]], [xs[i], top[i]]);
  return S2.poly(pts);
}

test('fillets and drafts are reduced to fit where a neck, a wall or a gap between holes is too narrow', () => {
  const H = S2.poly([[0, 0], [1, 0], [1, 1.3], [2, 1.3], [2, 0], [3, 0], [3, 3], [2, 3], [2, 1.7], [1, 1.7], [1, 3], [0, 3]]);   // crossbar 0.4
  const dumbbell = S2.poly([[0, 0], [1, 0], [1, 0.3], [2, 0.3], [2, 0], [3, 0], [3, 1], [2, 1], [2, 0.7], [1, 0.7], [1, 1], [0, 1]]);
  const bolt = S2.poly([[0.2, 1.5], [-0.6, 0.1], [-0.05, 0.1], [-0.4, -1.5], [0.7, 0.4], [0.1, 0.4], [0.6, 1.5]]);
  const cases = [
    ['H round 0.3', H, 0.6, { round: 0.3 }, 0], ['H round 0.21', H, 0.6, { round: 0.21 }, 0], ['H taper 0.25', H, 0.6, { taper: 0.25 }, 0],
    ['dumbbell round 0.25', dumbbell, 0.5, { round: 0.25 }, 0], ['dumbbell top and bottom 0.2', dumbbell, 0.5, { round: 0.2, roundBottom: 0.2 }, 0],
    ['window 0.4 from the edge, round 0.2', S2.rect(4, 2).hole(S2.rect(1, 1.2)), 0.5, { round: 0.2 }, 1],
    ['two holes 0.4 apart, round 0.2', S2.rect(4, 2).hole(S2.rect(1, 1), -0.7, 0).hole(S2.rect(1, 1), 0.7, 0), 0.5, { round: 0.2 }, 2],
    ['two holes 0.4 apart, round 0.25', S2.rect(4, 2).hole(S2.rect(1, 1), -0.7, 0).hole(S2.rect(1, 1), 0.7, 0), 0.5, { round: 0.25 }, 2],
    ['lightning bolt round 0.15', bolt, 0.4, { round: 0.15 }, 0],
    ['thin star round 0.46', S2.star(5, 1, 0.22), 1, { round: 0.46 }, 0], ['thin star taper 0.2', S2.star(5, 1, 0.22), 1, { taper: 0.2 }, 0],
  ];
  for (const [name, shape, h, o, holes] of cases) assertClosed(S3.extrude(shape, h, o), name, { euler: 2 - 2 * holes });
  // a fillet that fits is kept as asked
  const fits = S3.extrude(H, 0.6, { round: 0.15 }), top = (g) => { let m = Infinity; for (let i = 0; i < g.positions.length; i += 3) if (g.positions[i + 2] > 0.6 - 1e-6) m = Math.min(m, g.positions[i]); return m; };
  close(top(fits), 0.15, 1e-6, 'the top face starts 0.15 in');
  // random rectilinear outlines, with and without holes, and every option
  const rng = mulberry32(71);
  for (let k = 0; k < 300; k++) {
    let shape = skyline(rng), holes = 0;
    if (rng() < 0.3) {
      shape = S2.rect(4, 2);
      holes = rng.int(1, 3);
      for (let i = 0; i < holes; i++) shape = shape.hole(S2.rect(rng.pick([0.4, 0.6]), rng.pick([0.4, 0.8, 1.2])), -1.2 + i * 1.2 + rng.pick([0, 0.1, -0.1]), rng.pick([0, 0.1, -0.2]));
    }
    const o = {};
    const amount = () => rng.pick([0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.5]);
    if (rng() < 0.7) o.round = amount();
    if (rng() < 0.4) o.roundBottom = amount();
    if (rng() < 0.4) o.taper = amount() * (rng() < 0.3 ? -1 : 1);
    if (rng() < 0.3) o.seg = rng.int(1, 6);
    const h = rng.pick([0.3, 0.5, 0.6, 1, 2]);
    assertClosed(S3.extrude(shape, h, o), `#${k} ${JSON.stringify(shape.outer)} holes ${holes} h ${h} ${JSON.stringify(o)}`, { euler: 2 - 2 * holes });
  }
});

test('offset() refuses a distance the shape is too narrow for, instead of folding it', () => {
  const H = S2.poly([[0, 0], [1, 0], [1, 1.3], [2, 1.3], [2, 0], [3, 0], [3, 3], [2, 3], [2, 1.7], [1, 1.7], [1, 3], [0, 3]]);
  assert.ok(H.offset(-0.19).area > 0, 'a distance that fits is fine');
  assert.throws(() => H.offset(-0.21), /rasm: offset\(-0\.21\) is more than this shape can take: .*narrower than 0\.42/);
  assert.throws(() => H.offset(-0.3), /rasm: offset\(-0\.3\) .*fold over itself/);
  const plate = S2.rect(4, 2).hole(S2.rect(1, 1), -0.7, 0).hole(S2.rect(1, 1), 0.7, 0);
  assert.ok(plate.offset(-0.15).area > 0);
  assert.throws(() => plate.offset(-0.25), /rasm: offset\(-0\.25\) is more than this shape can take/);
});
