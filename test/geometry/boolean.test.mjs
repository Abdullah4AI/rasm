// join, cut and clip of flat shapes. The promise: a clean outline that is exactly the area asked for, or an error
// in words. Checked on the cases authors write (flush edges, notches, keyholes) and on a few thousand seeded pairs.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as S2 from '../../skills/rasm/engine/src/shapes.js';
import * as S3 from '../../skills/rasm/engine/src/solids.js';
import { mulberry32, starPolygon, convexPolygon, assertClosed, close } from './helpers.mjs';

const inShape = (p, s) => S2.pointInLoop(p, s.outer) && !s.holes.some((h) => S2.pointInLoop(p, h));
const pts = (s, digits = 6) => s.outer.map((p) => p.map((v) => Math.round(v * 10 ** digits) / 10 ** digits + 0));   // + 0: no negative zero
/** The same corners, whichever one the list starts at. */
const sameLoop = (got, want) => {
  const key = (p) => p.join(',');
  const i = got.findIndex((p) => key(p) === key(want[0]));
  assert.ok(i >= 0, `corner ${want[0]} is missing from ${JSON.stringify(got)}`);
  assert.deepEqual([...got.slice(i), ...got.slice(0, i)], want);
};
const thrown = (fn) => { try { fn(); return null; } catch (e) { return e.message; } };
/** A plate with n holes through it is a closed solid of genus n: Euler characteristic 2 - 2n. */
const sound = (shape, label, h = 0.3) => assertClosed(S3.extrude(shape, h), label, { euler: 2 - 2 * shape.holes.length });

test('join: flush edges disappear, overlaps merge, and the corners are the ones that were written', () => {
  sameLoop(pts(S2.rect(2, 2).join(S2.rect(2, 2), 2, 0)), [[-1, -1], [3, -1], [3, 1], [-1, 1]]);
  sameLoop(pts(S2.rect(2, 2).join(S2.rect(2, 2), 1, 0.5)), [[-1, -1], [1, -1], [1, -0.5], [2, -0.5], [2, 1.5], [0, 1.5], [0, 1], [-1, 1]]);
  // an L from two bars that share a corner region
  const L = S2.rect(3, 1).join(S2.rect(1, 3), -1, 1);
  close(L.area, 3 + 3 - 1, 1e-9);
  assert.equal(L.outer.length, 6);
  // a keyhole: a circle on a bar
  const key = S2.circle(1, 48).join(S2.rect(0.8, 2), 0, -1.4);
  assert.ok(key.area > S2.circle(1, 48).area && key.area < S2.circle(1, 48).area + 1.6);
  sound(key, 'keyhole');
  // one shape inside the other changes nothing; the order does not matter
  close(S2.rect(4, 4).join(S2.circle(1, 24)).area, 16, 1e-9);
  close(S2.circle(1, 24).join(S2.rect(4, 4)).area, 16, 1e-9);
});

test('join: a ring keeps its hole where the other shape does not fill it, and two outlines can close a gap between them', () => {
  const ring = S2.ring(1.5, 1, 48);
  const tab = ring.join(S2.rect(1, 0.6), 1.8, 0);              // a tab on the outside: the hole is untouched
  assert.equal(tab.holes.length, 1);
  close(tab.holes[0].length, 48, 0);
  const spoke = ring.join(S2.rect(3.4, 0.3));                  // a bar right across: the hole becomes two
  assert.equal(spoke.holes.length, 2);
  close(spoke.area, ring.area + 2 * 0.3 * (Math.sqrt(1 - 0.15 * 0.15)) + 0.4 * 0.3, 0.02);
  sound(spoke, 'ring with a spoke');
  // two C shapes that close into a frame: the gap between them is a hole nobody drew
  const c = S2.poly([[0, 0], [3, 0], [3, 1], [1, 1], [1, 2], [3, 2], [3, 3], [0, 3]]);
  const frame = c.join(S2.rect(1, 3), 3.2, 1.5);
  assert.equal(frame.holes.length, 1);
  close(Math.abs(S2.signedArea(frame.holes[0])), 1.7 * 1, 1e-9);   // from the back of the C (x = 1) to the bar (x = 2.7)
});

test('cut: a hole inside, a notch across the edge, and a hole that grows where the cutter reaches it', () => {
  sameLoop(pts(S2.rect(4, 2).cut(S2.rect(1, 1), 0, 0.5)), [[-2, -1], [2, -1], [2, 1], [0.5, 1], [0.5, 0], [-0.5, 0], [-0.5, 1], [-2, 1]]);
  const hole = S2.rect(4, 2).cut(S2.circle(0.5, 24));
  assert.deepEqual([hole.outer.length, hole.holes.length], [4, 1]);
  // a corner bitten off, and a slot open to one side
  close(S2.rect(4, 2).cut(S2.circle(1, 48), 2, 1).area, 8 - S2.circle(1, 48).area / 4, 1e-6);
  close(S2.rect(4, 2).cut(S2.rect(3, 0.4), 1.5, 0).area, 8 - 2 * 0.4, 1e-9);     // the slot covers x 0..3, the plate ends at 2
  // a slot that runs into an existing hole: one opening
  const plate = S2.rect(6, 3).hole(S2.circle(0.6, 32), -1, 0);
  const slot = plate.cut(S2.rect(2, 0.4), 0, 0);
  assert.equal(slot.holes.length, 1);
  assert.ok(Math.abs(S2.signedArea(slot.holes[0])) > S2.circle(0.6, 32).area + 0.3);
  // a slot from the hole out through the edge: the hole is gone and the outline has a keyhole notch
  const open = plate.cut(S2.rect(3, 0.4), -2.5, 0);
  assert.equal(open.holes.length, 0);
  assert.ok(open.area < plate.area && open.outer.length > 20);
  for (const s of [hole, slot, open]) sound(s, 'cut plate');
});

test('clip: what lies inside the other outline, holes included', () => {
  sameLoop(pts(S2.circle(1, 8).clip(S2.rect(2, 2), 1, 0), 3), [[0, -1], [0.707, -0.707], [1, 0], [0.707, 0.707], [0, 1]]);
  const half = S2.ring(2, 1, 48).clip(S2.rect(4, 2), 0, 1);     // the upper half of a ring: its hole becomes a notch
  assert.equal(half.holes.length, 0);
  close(half.area, S2.ring(2, 1, 48).area / 2, 1e-6);
  assert.equal(S2.rect(1, 1).clip(S2.rect(4, 4)).outer.length, 4, 'wholly inside: unchanged');
});

test('what cannot be one shape is refused in words', () => {
  assert.match(thrown(() => S2.rect(2, 2).join(S2.rect(2, 2), 5, 0)), /^rasm: join\(\) needs two shapes that overlap or share an edge/);
  assert.match(thrown(() => S2.ring(3, 2).join(S2.rect(1, 1))), /^rasm: join\(\): one shape lies inside a hole of the other/);
  assert.match(thrown(() => S2.rect(4, 1).cut(S2.rect(1, 3))), /^rasm: cut\(\) would split the shape into 2 pieces/);
  assert.match(thrown(() => S2.rect(1, 1).cut(S2.rect(3, 3))), /^rasm: cut\(\) would remove the whole shape/);
  assert.match(thrown(() => S2.rect(1, 1).cut(S2.rect(1, 1), 5, 0)), /^rasm: cut\(\): the cutter does not reach the shape/);
  assert.match(thrown(() => S2.rect(4, 4).cut(S2.ring(1, 0.5))), /^rasm: cut\(\) needs a cutter without holes/);
  assert.match(thrown(() => S2.rect(1, 1).clip(S2.rect(1, 1), 5, 0)), /^rasm: clip\(\): the two shapes do not overlap/);
  assert.match(thrown(() => S2.rect(1, 1).join('circle')), /^rasm: join\(\) needs a shape/);
  assert.match(thrown(() => S2.rect(1, 1).cut(S2.rect(1, 1), NaN)), /^rasm: cut x must be a finite number/);
  // the old trap now points at the new way
  assert.match(thrown(() => S3.extrude(S2.rect(4, 2).hole(S2.rect(1, 1), 1.5, 0), 1)), /use plate\.cut\(shape, x, y\) instead of hole\(\)/);
});

/** A random shape of a kind authors use, somewhere near the origin. */
function randomShape(rng) {
  const kind = Math.floor(rng() * 6);
  const s = kind === 0 ? S2.rect(0.6 + rng() * 2, 0.6 + rng() * 2)
    : kind === 1 ? S2.circle(0.5 + rng(), 8 + Math.floor(rng() * 40))
    : kind === 2 ? S2.ngon(3 + Math.floor(rng() * 5), 0.6 + rng())
    : kind === 3 ? S2.rrect(1 + rng() * 2, 1 + rng(), 0.1 + rng() * 0.3)
    : kind === 4 ? new S2.Shape2(starPolygon(rng, 5 + Math.floor(rng() * 8)).map(([x, y]) => [x * 1.3, y * 1.3]))
    : new S2.Shape2(convexPolygon(rng, 3 + Math.floor(rng() * 9), 1.2, 0.9));
  return s.rotate(rng() * 360).translate((rng() - 0.5) * 2.4, (rng() - 0.5) * 2.4);
}

test('600 seeded pairs: every result has exactly the area it should, and builds a closed solid', () => {
  const rng = mulberry32(20261128);
  let joined = 0, cut = 0, clipped = 0, refused = 0;
  for (let n = 0; n < 600; n++) {
    const A = randomShape(rng), B = randomShape(rng);
    const ops = { join: () => A.join(B), cut: () => A.cut(B), clip: () => A.clip(B) };
    const got = {};
    for (const [name, f] of Object.entries(ops)) { try { got[name] = f(); } catch (e) { assert.match(e.message, /^rasm: /, `pair ${n} ${name}: ${e.message}`); refused++; } }
    // membership: 300 points, each must be in the result exactly when the definition says so
    const box = [-3.5, 3.5];
    for (let k = 0; k < 300; k++) {
      const p = [box[0] + rng() * 7, box[0] + rng() * 7];
      const a = inShape(p, A), b = inShape(p, B);
      // a point within a hair of an outline may fall either way: leave those out
      const nearEdge = [A, B].some((s) => s.outer.some((q, i) => { const r = s.outer[(i + 1) % s.outer.length]; return S2.pointSegment(p, q, r).d < 1e-5; }));
      if (nearEdge) continue;
      if (got.join) assert.equal(inShape(p, got.join), a || b, `pair ${n}: join is wrong at ${p}`);
      if (got.cut) assert.equal(inShape(p, got.cut), a && !b, `pair ${n}: cut is wrong at ${p}`);
      if (got.clip) assert.equal(inShape(p, got.clip), a && b, `pair ${n}: clip is wrong at ${p}`);
    }
    // areas add up where all three exist: |A| = |A - B| + |A and B|, |A or B| = |A| + |B| - |A and B|
    if (got.cut && got.clip) close(got.cut.area + got.clip.area, A.area, 1e-5 * A.area, `pair ${n}: cut + clip`);
    if (got.join && got.clip) close(got.join.area + got.clip.area, A.area + B.area, 1e-5 * (A.area + B.area), `pair ${n}: join + clip`);
    for (const [name, s] of Object.entries(got)) {
      assert.equal(S2.findCrossing(s.loops), null, `pair ${n}: ${name} crosses itself`);
      assert.equal(S2.findTouch(s.loops), null, `pair ${n}: ${name} touches itself`);
      if (n % 3 === 0) sound(s, `pair ${n} ${name}`);
    }
    joined += !!got.join; cut += !!got.cut; clipped += !!got.clip;
  }
  // most pairs overlap, so most operations must succeed: a method that refused everything would pass the checks above
  assert.ok(joined > 380 && cut > 250 && clipped > 380, `joined ${joined}, cut ${cut}, clipped ${clipped}, refused ${refused}`);
});

test('120 seeded chains: shapes stay sound through several operations in a row', () => {
  const rng = mulberry32(77);
  let done = 0;
  for (let n = 0; n < 120; n++) {
    let s = S2.rect(4, 3);
    for (let k = 0; k < 4; k++) {
      const b = (rng() < 0.5 ? S2.circle(0.3 + rng() * 0.5, 16 + Math.floor(rng() * 16)) : S2.rect(0.4 + rng(), 0.3 + rng() * 0.6).rotate(rng() * 90));
      const x = (rng() - 0.5) * 4.4, y = (rng() - 0.5) * 3.4;
      try { s = rng() < 0.65 ? s.cut(b, x, y) : s.join(b, x, y); done++; } catch (e) { assert.match(e.message, /^rasm: /); }
      assert.equal(S2.findCrossing(s.loops), null); assert.equal(S2.findTouch(s.loops), null);
    }
    sound(s, `chain ${n}`, 0.25);
  }
  assert.ok(done > 300, `only ${done} of 480 operations went through`);
});
