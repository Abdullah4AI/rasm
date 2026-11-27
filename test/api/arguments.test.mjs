// An argument that is written but undefined (a misspelt property) used to be taken for 0 by every placing call:
// .at(0, 0, body.height) put the part inside the body, without a word. f.on() without an id read 0 for ever.
// Each now says which call and which argument, and what a part really offers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nodeKit, box, thrown, withFigure, skip } from './helpers.mjs';

test('placing calls refuse an undefined, non-numeric or surplus argument, and name it', () => {
  const { k } = nodeKit();
  const body = k.box(3, 2, 1).name('body');
  const part = () => k.box(0.5, 0.5, 0.5);
  const HINT = /A property that does not exist reads undefined: a part has \.top, \.center and \.size .* it has no \.height, \.width or \.center\.x\./;
  // the reviewer's cases
  assert.match(thrown(() => part().at(0, 0, body.height)), /^rasm: \.at\(\) z must be a finite number, got undefined\./);
  assert.match(thrown(() => part().at(0, 0, body.height)), HINT);
  assert.match(thrown(() => part().at(body.right, 0, body.top)), /^rasm: \.at\(\) x must be a finite number, got undefined\./);
  assert.match(thrown(() => part().on(body, body.width / 4, 0)), /^rasm: \.on\(\) dx must be a finite number, got NaN\./);
  assert.match(thrown(() => part().at(0, 1, 0).sit(body.topZ)), /^rasm: \.sit\(\) z must be a finite number, got undefined\./);
  assert.match(thrown(() => part().on(body).move(0, 0, body.height)), /^rasm: \.move\(\) dz must be a finite number, got undefined\./);
  assert.match(thrown(() => part().at(body.center.x, body.bounds().min.y - 0.1, body.size.z)), /^rasm: \.at\(\) x must be a finite number, got undefined\..*part\.center\[0\]/);
  // the kind of value is shown, so "90" cannot pass for 90
  assert.match(thrown(() => part().at('1', 0, 1)), /^rasm: \.at\(\) x must be a finite number, got the string "1"\. Write the number without quotes\./);
  assert.match(thrown(() => part().rot('90', 0, 0)), /^rasm: \.rot\(\) rx must be a finite number, got the string "90"\./);
  assert.match(thrown(() => part().at([0, 0, 1])), /^rasm: \.at\(\) x must be a finite number, got the list \[0,0,1\]\. Pass the numbers one by one; a list can be spread: \.at\(\.\.\.body\.center\)\./);
  assert.match(thrown(() => part().at(body)), /^rasm: \.at\(\) x must be a finite number, got the part "body"\./);
  assert.match(thrown(() => part().pivot(0, NaN, 0)), /^rasm: \.pivot\(\) y must be a finite number, got NaN\./);
  assert.match(thrown(() => part().move(Infinity)), /^rasm: \.move\(\) dx must be a finite number, got Infinity\./);
  assert.match(thrown(() => part().at(1, 2, 3, 4)), /^rasm: \.at\(\) takes at most 3 numbers \(x, y, z\), got 4\./);
  assert.match(thrown(() => part().scale(0)), /^rasm: \.scale\(\) cannot be 0 \(got 0, 0, 0\).*\.hide\(\)/);
  assert.match(thrown(() => part().scale(1, 0, 1)), /^rasm: \.scale\(\) cannot be 0/);
  assert.match(thrown(() => part().scale(NaN)), /^rasm: \.scale\(\) s must be a finite number, got NaN\./);
  assert.match(thrown(() => part().scale(1, undefined, 1)), /^rasm: \.scale\(\) sy must be a finite number, got undefined\./);
});

test('the forms that leave arguments out still mean what they did', () => {
  const { k } = nodeKit();
  const b = () => k.box(1, 1, 1);
  assert.deepEqual(b().at().pos, [0, 0, 0]);
  assert.deepEqual(b().at(1).pos, [1, 0, 0]);
  assert.deepEqual(b().at(1, 2).pos, [1, 2, 0]);
  assert.deepEqual(b().at(1, 2, 3).move(1).move(0, 1).move(0, 0, 1).pos, [2, 3, 4]);
  assert.deepEqual(b().rot(90).rotation, [90, 0, 0]);
  assert.deepEqual(b().scale(2).scl, [2, 2, 2]);
  assert.deepEqual(b().scale(1, 2, 3).scl, [1, 2, 3]);
  assert.deepEqual(b().scale(2, 3).scl, [2, 3, 2]);
  assert.deepEqual(b().scale(-1, 1, 1).scl, [-1, 1, 1], 'a mirror');
  assert.deepEqual(b().pivot(0, 0.5).piv, [0, 0.5, 0]);
  assert.deepEqual(box(b().at(0, 0, 5).sit()), [-0.5, -0.5, 0, 0.5, 0.5, 1]);
  assert.deepEqual(box(b().sit(2)), [-0.5, -0.5, 2, 0.5, 0.5, 3]);
});

test('frame-time calls refuse the same, and name the part', () => {
  const { k, fig } = nodeKit();
  const body = k.box(3, 2, 1).name('body');
  const kid = k.box(0.5, 0.5, 0.5).name('gear-big');
  fig.phase = 'update';
  assert.match(thrown(() => kid.offset(0, 0, body.height)), /^rasm: offset\(\) on part "gear-big" was given undefined; it needs finite numbers\. A property that does not exist reads undefined/);
  assert.match(thrown(() => kid.turn(0, 0, 0 / 0)), /^rasm: turn\(\) on part "gear-big" was given NaN; it needs finite numbers\. Check the values in update\(f\)/);
  assert.match(thrown(() => kid.grow(undefined)), /^rasm: grow\(\) on part "gear-big" was given undefined/);
  assert.match(thrown(() => kid.alpha()), /^rasm: alpha\(\) on part "gear-big" was given undefined/);
  assert.match(thrown(() => kid.draw('1')), /^rasm: draw\(\) on part "gear-big" was given the string "1"/);
  assert.match(thrown(() => kid.offset(1, 2, 3, 4)), /^rasm: offset\(\) on part "gear-big" takes at most 3 numbers, got 4\./);
  kid.resetFrame();
  kid.offset(1).offset(0, 2).turn(0, 0, 30).grow(2).grow(1, 0.5, 1);
  assert.deepEqual([kid._d.x, kid._d.y, kid._d.z, kid._d.rz, kid._d.sx, kid._d.sy, kid._d.sz], [1, 2, 0, 30, 2, 1, 2]);
});

const FIGURE = (update) => `export default {
  id: 'u-no-id',
  style: 'spot',
  intro: 'none',
  build(k) {
    const body = k.box(3, 2, 1, { r: 0.2 }).name('body');
    const knob = k.cylinder(0.5, 0.6).on(body, 0.6, 0).name('knob').hero();
    return { knob };
  },
  update(f) { ${update} },
};
`;

test('f.hover, f.press, f.on and f.clicks refuse anything that is not the id of a hero', { skip }, async () => {
  // the reviewer's figure: update() that never moves, because the id was left out
  await withFigure(FIGURE("f.refs.knob.offset(0, 0, 0.05 * f.hover() - 0.3 * f.on());"), async (s, loaded) => {
    assert.ok(loaded.ok, loaded.error);
    assert.match((await s.inspect()).error, /^rasm: f\.hover\(\) needs the id of a hero, as in f\.hover\("knob"\)\. Heroes of this figure: "knob"\./);
  });
  await withFigure(FIGURE("f.refs.knob.offset(0, 0, 0.05 * f.hover('knob') - 0.3 * f.on('knob') + 0 * f.press('knob') + 0 * f.clicks('knob'));"), async (s, loaded) => {
    assert.ok(loaded.ok, loaded.error);
    assert.equal((await s.inspect()).error, null, 'the id of a hero is fine');
    const ask = (expr) => s.fig(`(() => { try { ${expr}; return null; } catch (e) { return e.message; } })()`);
    assert.match(await ask('f.heroKey("on", f.named.get("knob"))'), /^rasm: f\.on\(\) takes the id of a hero \(a string\), not the part itself\. Write f\.on\("knob"\)\./);
    assert.match(await ask('f.heroKey("press", "knb")'), /^rasm: f\.press\("knb"\): there is no hero "knb", so it would read 0 for ever\. Did you mean "knob"\? Heroes of this figure: "knob"\./);
    assert.match(await ask('f.heroKey("clicks", "body")'), /^rasm: f\.clicks\("body"\): there is no hero "body".*Heroes of this figure: "knob"\./);
    assert.match(await ask('f.heroKey("hover", 3)'), /^rasm: f\.hover\(3\): there is no hero 3/);
  });
});

test('f.since(id) counts the seconds since the hero was last clicked, and takes only the id of a hero', { skip }, async () => {
  const source = FIGURE("f.refs.knob.offset(0, 0, Math.min(1, f.since('knob')));").replace("update(f)", "demo: [{ at: 2, click: 'knob' }, { at: 4, click: 'knob' }],\n  duration: 8,\n  update(f)");
  await withFigure(source, async (s, loaded) => {
    assert.ok(loaded.ok, loaded.error);
    const lift = async (t) => { await s.seek(t); return Math.round((await s.fig('f.named.get("knob")._d.z')) * 1000) / 1000; };
    assert.equal(await lift(1), 1, 'before the first click: Infinity, here capped at 1');
    assert.equal(await lift(2.25), 0.25);
    assert.equal(await lift(3.5), 1);
    assert.equal(await lift(4.5), 0.5, 'the latest click counts');
    assert.equal(await lift(2.25), 0.25, 'seeking back reads the click before');
    assert.equal((await s.inspect()).error, null);
    assert.match(await s.fig('(() => { try { f.heroKey("since", undefined); } catch (e) { return e.message; } })()'), /^rasm: f\.since\(\) needs the id of a hero, as in f\.since\("knob"\)/);
  }, { params: { t: 0, demo: 1 } });
});
