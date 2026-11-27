// k.ringOf and k.grid (references/api.md, "Tree"). ringOf used to place nothing (four parts stacked in one spot),
// and grid placed twice when the callback used the x and y it is handed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nodeKit, box, thrown } from './helpers.mjs';

const mid = (part) => { const b = box(part); return [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2].map((v) => Math.round(v * 1e4) / 1e4 + 0); };

test('ringOf turns each part about the vertical axis by its angle: parts built in one place come out round a circle', () => {
  const { k } = nodeKit();
  const parts = [], angles = [];
  const ring = k.ringOf(4, (i, angle) => { angles.push(angle); const p = k.box(0.4, 0.4, 1).at(2, 0, 0); parts.push(p); return p; });
  assert.deepEqual(angles, [0, 90, 180, 270], 'the angle is handed over in degrees');
  assert.deepEqual(parts.map(mid), [[2, 0, 0.5], [0, 2, 0.5], [-2, 0, 0.5], [0, -2, 0.5]], 'they used to be four boxes at 2, 0');
  assert.equal(ring.kind, 'group');

  const six = [];
  k.ringOf(6, (i) => { const p = k.box(0.2, 0.6, 0.2).at(3, 0, 1); six.push(p); return p; });
  six.forEach((p, i) => {
    const a = (i / 6) * Math.PI * 2, [x, y, z] = mid(p);
    assert.ok(Math.abs(x - 3 * Math.cos(a)) < 1e-4 && Math.abs(y - 3 * Math.sin(a)) < 1e-4 && z === 1.1, `part ${i} at ${[x, y, z]}`);
  });
  // each part is turned as well as moved: the long side of the second box (a quarter turn) now runs along x
  const b = box(six[0]), q = box(k.ringOf(4, () => k.box(0.2, 0.6, 0.2).at(3, 0, 0)).children[1].children[0]);
  assert.deepEqual([b[3] - b[0], b[4] - b[1]].map((v) => Math.round(v * 100) / 100), [0.2, 0.6]);
  assert.deepEqual([q[3] - q[0], q[4] - q[1]].map((v) => Math.round(v * 100) / 100), [0.6, 0.2]);
});

test('a ring keeps each part\'s own rotation, moves as one group, and may have gaps', () => {
  const { k } = nodeKit();
  // the same pose made by hand: a part in a group that is turned about z
  const byHand = box(k.group(k.box(0.2, 1, 0.2).rot(30, 0, 0).at(2, 0, 0.5)).rot(0, 0, 120));
  const made = [];
  const ring = k.ringOf(3, () => { const p = k.box(0.2, 1, 0.2).rot(30, 0, 0).at(2, 0, 0.5); made.push(p); return p; });
  assert.deepEqual(box(made[1]), byHand);
  assert.deepEqual(made[1].rotation, [30, 0, 0], 'the part\'s own rotation is untouched, so update() can turn it as usual');
  const before = box(made[0]);
  ring.at(10, 0, 0);
  assert.deepEqual(box(made[0]), before.map((v, i) => (i % 3 === 0 ? Math.round((v + 10) * 1e4) / 1e4 : v)), 'the ring moves as one group');
  const some = [];
  k.ringOf(4, (i) => (i === 2 ? null : (some.push(i), k.box(0.2, 0.2, 0.2).at(1, 0, 0))));
  assert.deepEqual(some, [0, 1, 3], 'null leaves a place empty');
  // a part that was stood on something is turned round the axis all the same
  const base = k.cylinder(3, 0.2);
  const pegs = [];
  k.ringOf(4, () => { const p = k.cylinder(0.1, 0.5).on(base, 2, 0); pegs.push(p); return p; });
  assert.deepEqual(pegs.map((p) => mid(p).map((v) => Math.round(v * 100) / 100)), [[2, 0, 0.45], [0, 2, 0.45], [-2, 0, 0.45], [0, -2, 0.45]]);
});

test('grid puts each part on its cell once, whether or not the callback used the x and y it is handed', () => {
  const { k } = nodeKit();
  const cells = (make) => { const parts = []; k.grid(2, 2, 1, 1, (i, j, x, y) => { const p = make(i, j, x, y); parts.push(p); return p; }); return parts.map((p) => mid(p).slice(0, 2)); };
  const WANT = [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]];
  assert.deepEqual(cells(() => k.box(0.5, 0.5, 0.5)), WANT, 'a part built at the origin');
  assert.deepEqual(cells((i, j, x, y) => k.box(0.5, 0.5, 0.5).at(x, y, 0)), WANT, 'a part placed with the x and y of its cell (it used to land at +-1)');
  // the height, rotation and scale the callback gave are kept
  const tall = [];
  const pad = k.grid(3, 2, 2, 3, (i, j) => { const p = k.box(1, 1, 0.5).at(0, 0, 0.4).rot(0, 0, 45); tall.push(p); return p; });
  assert.deepEqual(tall.map((p) => p.pos), [[-2, -1.5, 0.4], [0, -1.5, 0.4], [2, -1.5, 0.4], [-2, 1.5, 0.4], [0, 1.5, 0.4], [2, 1.5, 0.4]]);
  assert.deepEqual(tall[0].rotation, [0, 0, 45]);
  pad.at(10, 0, 0);
  assert.deepEqual(mid(tall[1]).slice(0, 2), [10, -1.5]);
  // parts stood on a body keep that height
  const body = k.box(4, 4, 0.6);
  const keys = [];
  k.grid(2, 1, 1, 1, () => { const p = k.box(0.5, 0.5, 0.2).on(body); keys.push(p); return p; });
  assert.deepEqual(keys.map((p) => box(p).map((v) => Math.round(v * 100) / 100)), [[-0.75, -0.25, 0.6, -0.25, 0.25, 0.8], [0.25, -0.25, 0.6, 0.75, 0.25, 0.8]]);
});

test('grid and ringOf refuse a callback that returns nothing, and bad counts', () => {
  const { k } = nodeKit();
  assert.match(thrown(() => k.grid(2, 2, 1, 1, (i, j) => { k.box(0.5, 0.5, 0.5); })), /^rasm: grid\(\): the function must return the part it makes \(it returned undefined for cell 0, 0\)\. Write \(i, j\) => k\.box\(\.\.\.\), or end the function with `return part;`\. Return null to leave a place empty\./);
  assert.match(thrown(() => k.ringOf(3, () => { k.box(1, 1, 1); })), /^rasm: ringOf\(\): the function must return the part it makes \(it returned undefined for part 0\)/);
  assert.match(thrown(() => k.grid(2, 2, 1, 1, () => 'key')), /it returned the string "key" for cell 0, 0/);
  const skipped = [];
  k.grid(2, 2, 1, 1, (i, j) => (i === j ? null : (skipped.push([i, j]), k.box(0.2, 0.2, 0.2))));
  assert.deepEqual(skipped, [[1, 0], [0, 1]], 'null leaves a cell empty');
  assert.match(thrown(() => k.grid(2.5, 2, 1, 1, () => k.box(1, 1, 1))), /^rasm: grid\(\) nx must be a whole number of cells, 1 or more, got 2\.5\./);
  assert.match(thrown(() => k.grid(2, 2, 1, undefined, () => k.box(1, 1, 1))), /^rasm: grid\(\) dy must be a finite number, got undefined\./);
  assert.match(thrown(() => k.grid(2, 2, 1, 1)), /^rasm: grid\(\) needs a function that makes the part of one cell/);
  assert.match(thrown(() => k.ringOf(0, () => k.box(1, 1, 1))), /^rasm: ringOf\(\) needs the number of parts, a whole number of 1 or more, got 0\./);
  assert.match(thrown(() => k.ringOf(4)), /^rasm: ringOf\(\) needs a function that makes one part/);
});
