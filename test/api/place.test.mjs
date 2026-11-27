// .on() and .add() together (references/api.md, "Placing" and "Tree"). Following the documents literally used to
// put a knob at twice its height (on, then add) or on top of itself (add, then on).
// These run in Node: parts build their real geometry and bounds, nothing is drawn.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nodeKit, box, thrown } from './helpers.mjs';

const close = (a, b, eps = 1e-9) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= eps);

test('on, then add: a part stood on its future parent stays where it stands', () => {
  const { k } = nodeKit();
  const body = k.box(3, 2, 2);
  const lid = k.box(3, 2, 0.3).on(body);
  const knob = k.cylinder(0.2, 0.2).on(lid);
  assert.deepEqual(box(knob), [-0.2, -0.2, 2.3, 0.2, 0.2, 2.5]);
  lid.add(knob);
  assert.deepEqual(box(knob), [-0.2, -0.2, 2.3, 0.2, 0.2, 2.5], 'add() did not move it (it used to end at z 4.3)');
  assert.ok(close(knob.pos, [0, 0, 0.3], 1e-6), `its position is now counted from the lid: ${knob.pos}`);
  assert.equal(knob.parent, lid);
});

test('add, then on: a child is stood on its parent, which is measured without the child', () => {
  const { k } = nodeKit();
  const plate = k.box(3, 2, 0.3).at(0, 0, 1);
  const post = k.cylinder(0.2, 2);                  // taller than the plate: its own top must not count
  plate.add(post);
  post.on(plate, 1, 0);
  assert.deepEqual(box(post), [0.8, -0.2, 1.3, 1.2, 0.2, 3.3], 'bottom on the top of the plate (it used to stand at z 3.0)');
  post.on(plate, 1, 0);
  assert.deepEqual(box(post), [0.8, -0.2, 1.3, 1.2, 0.2, 3.3], 'standing it again changes nothing');
});

test('a second child stands on the parent itself, not at the height of the first child', () => {
  const { k } = nodeKit();
  const lid = k.box(3, 2, 0.3).at(0, 0, 2);
  const knob = k.cylinder(0.2, 0.5).on(lid);
  lid.add(knob);
  const latch = k.box(0.4, 0.2, 0.1).on(lid, 1, 0);             // on, then add
  lid.add(latch);
  const hinge = k.box(0.4, 0.2, 0.1);
  lid.add(hinge);                                                // add, then on
  hinge.on(lid, -1, 0);
  for (const part of [latch, hinge]) assert.ok(close(box(part).slice(2, 3), [2.3], 1e-6), `stands on the lid at z 2.3, not on the knob at 2.8: ${box(part)}`);
  // a group has no shape of its own: it is measured by what is in it
  const pile = k.group(k.box(1, 1, 1).at(5, 0, 0), k.box(0.5, 0.5, 0.5).at(5, 0, 1));
  assert.ok(close(box(k.box(0.2, 0.2, 0.2).on(pile)), [4.9, -0.1, 1.5, 5.1, 0.1, 1.7], 1e-6));
});

test('both orders give the same child, also with a shift, a move and a deeper tree', () => {
  const make = (order) => {
    const { k } = nodeKit();
    const base = k.box(4, 4, 0.5).at(1, -2, 0);
    const lid = k.box(2, 2, 0.4).on(base, 0.5, 0.25);
    const grip = k.box(0.6, 0.3, 0.3);
    const mark = k.box(0.1, 0.1, 0.1);
    if (order === 'on first') { grip.on(lid, 0.3, -0.2).move(0, 0, 0.05); mark.on(grip); lid.add(grip); grip.add(mark); }
    else { lid.add(grip); grip.add(mark); grip.on(lid, 0.3, -0.2).move(0, 0, 0.05); mark.on(grip); }
    return { grip: box(grip), mark: box(mark), pos: [...grip.pos, ...mark.pos] };
  };
  const a = make('on first'), b = make('add first');
  assert.ok(close(a.grip, b.grip) && close(a.mark, b.mark) && close(a.pos, b.pos), JSON.stringify({ a, b }));
  assert.ok(close(a.mark, [1.75, -2, 1.25, 1.85, -1.9, 1.35], 1e-6), JSON.stringify(a.mark));
});

test('a child given coordinates with at() is still read in its parent\'s space', () => {
  const { k } = nodeKit();
  const head = k.group().at(5, 0, 2);
  const motor = k.box(1, 1, 1).at(1, 0, 0);
  head.add(motor);
  assert.deepEqual(box(motor), [5.5, -0.5, 2, 6.5, 0.5, 3], 'the documented way to build a group in its own coordinates');
  // ... and at() after on() is the last word
  const late = k.box(1, 1, 1).on(head).at(0, 2, 0);
  head.add(late);
  assert.deepEqual(box(late), [4.5, 1.5, 2, 5.5, 2.5, 3]);
});

test('a part that stands somewhere keeps its place inside a turned, scaled or mirrored parent', () => {
  const { k } = nodeKit();
  const base = k.box(6, 6, 0.4);
  for (const pose of [(p) => p.rot(0, 0, 30), (p) => p.rot(20, -35, 110), (p) => p.scale(2), (p) => p.scale(-1, 1, 1).rot(0, 0, 40), (p) => p.pivot(0.4, -0.3, 0.2).rot(15, 25, 35).scale(1.5)]) {
    const lid = pose(k.box(2, 1.4, 0.3).at(0.5, 0.3, 1));
    const knob = k.box(0.5, 0.3, 0.2).pivot(0.1, 0, 0.05).rot(0, 0, 25).on(base, 1, -1);
    const before = box(knob);
    lid.add(knob);
    assert.ok(close(box(knob), before, 1e-6), `${pose}: ${box(knob)} is not ${before}`);
    assert.equal(knob.parent, lid);
  }
  // a parent stretched unevenly: fine for a child that is square to it
  const wide = k.box(2, 1.4, 0.3).at(0.5, 0.3, 1).scale(1, 2, 0.5);
  const peg = k.box(0.5, 0.3, 0.2).pivot(0.1, 0, 0.05).on(base, 1, -1);
  const stood = box(peg);
  wide.add(peg);
  assert.ok(close(box(peg), stood, 1e-6), `${box(peg)} is not ${stood}`);
  assert.ok(close(peg.scl, [1, 0.5, 2]), `the child is scaled back by its parent's stretch: ${peg.scl}`);
  // sit() stands a part too
  const tilted = k.group().at(3, 3, 1).rot(0, 0, 45);
  const wheel = k.cylinder(0.5, 0.3, { axis: 'y' }).at(-2, 2, 0).sit();
  const was = box(wheel);
  tilted.add(wheel);
  assert.ok(close(box(wheel), was, 1e-6));
});

test('once it is a child it rides with its parent', () => {
  const { k } = nodeKit();
  const body = k.box(3, 2, 2);
  const lid = k.box(3, 2, 0.3).on(body);
  const knob = k.cylinder(0.2, 0.2).on(lid, 1, 0);
  lid.add(knob);
  lid.move(0, 0, 1);
  assert.deepEqual(box(knob), [0.8, -0.2, 3.3, 1.2, 0.2, 3.5]);
  lid.rot(0, 0, 90);
  assert.ok(close(box(knob), [-0.2, 0.8, 3.3, 0.2, 1.2, 3.5], 1e-9), String(box(knob)));
});

test('on() and add() refuse what cannot work, and say what to write instead', () => {
  const { k } = nodeKit();
  const lid = k.box(3, 2, 0.3).name('lid');
  const knob = k.cylinder(0.2, 0.2).name('knob');
  lid.add(knob);
  assert.match(thrown(() => knob.on('lid')), /^rasm: \.on\(\) needs the part to stand on, as in knob\.on\(lid\), got the string "lid"\./);
  assert.match(thrown(() => knob.on()), /^rasm: \.on\(\) needs the part to stand on.*got undefined/);
  assert.match(thrown(() => knob.on(knob)), /^rasm: \.on\(\) cannot stand "knob" on itself/);
  assert.match(thrown(() => lid.on(knob)), /^rasm: \.on\(\) cannot stand "lid" on "knob", which is inside it.*child\.on\(parent\)/);
  assert.match(thrown(() => lid.add(lid)), /^rasm: add\(\) cannot put "lid" inside itself/);
  assert.match(thrown(() => knob.add(lid)), /^rasm: add\(\) cannot put "lid" inside "knob", which is one of its own children/);
  assert.match(thrown(() => lid.add('knob')), /^rasm: add\(\) takes parts, got the string "knob"/);
  // inside a parent that is stretched unevenly, a part turned against its axes could only stay put by being skewed
  const odd = k.group().rot(0, 0, 30).scale(1, 3, 1).name('odd');
  const peg = k.box(1, 1, 1).on(lid).name('peg');
  assert.match(thrown(() => odd.add(peg)), /^rasm: add\(\) cannot keep "peg" where it stands inside "odd": that parent is stretched unevenly.*\.at\(\)/);
});

test('an empty group stands on things by its origin, and a group can be stood on', () => {
  const { k } = nodeKit();
  const body = k.box(2, 2, 1).at(3, 0, 0);
  const g = k.group().on(body);
  assert.deepEqual(g.pos, [3, 0, 1]);
  const inner = k.group().at(1, 1, 1);
  g.add(inner);
  assert.deepEqual(inner.bounds(), { min: [4, 1, 2], max: [4, 1, 2], empty: true }, 'the origin of an empty group, in the world');
  const cap = k.box(1, 1, 0.2).on(inner);
  assert.deepEqual(box(cap), [3.5, 0.5, 2, 4.5, 1.5, 2.2]);
});
