// Build-time calls set the rest pose and the look, once; frame-time calls pose one frame. Used in the wrong place
// they used to work silently and wrongly: .at() in update() changed the rest pose for good (the frame then jumped
// after a resize), .offset() in build() was forgotten at the first frame. Now each says where it belongs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nodeKit, thrown, withFigure, skip } from './helpers.mjs';

const BUILD_TIME = {
  at: (p) => p.at(0, 0, 1), move: (p) => p.move(0, 0, 1), rot: (p) => p.rot(0, 0, 10), scale: (p) => p.scale(2), pivot: (p) => p.pivot(0, 0, 1),
  sit: (p) => p.sit(), on: (p, q) => p.on(q), name: (p) => p.name('x'), hero: (p) => p.hero('x'), accent: (p) => p.accent(), fillWith: (p) => p.fillWith('ink'),
  ghost: (p) => p.ghost(), tone: (p) => p.tone('detail'), dash: (p) => p.dash(), weight: (p) => p.weight(2), pattern: (p) => p.pattern(false),
  intro: (p) => p.intro('pop'), hide: (p) => p.hide(), add: (p, q) => p.add(q), clone: (p) => p.clone(),
};
const FRAME_TIME = { offset: (p) => p.offset(0, 0, 1), turn: (p) => p.turn(0, 0, 10), grow: (p) => p.grow(2), alpha: (p) => p.alpha(0.5), draw: (p) => p.draw(0.5) };

test('every build-time call is refused inside update() and inside a handler, with what to use instead', () => {
  const { k, fig } = nodeKit();
  const a = k.box(1, 1, 1).name('a'), b = k.box(1, 1, 1);
  for (const [name, call] of Object.entries(BUILD_TIME)) {
    fig.phase = 'build';
    assert.equal(thrown(() => call(k.box(1, 1, 1), b)), null, `.${name}() is fine in build()`);
    fig.phase = 'update';
    const inUpdate = thrown(() => call(a, b));
    assert.match(inUpdate, new RegExp(`^rasm: \\.${name}\\(\\) cannot be used inside update\\(f\\): `), name);
    assert.match(inUpdate, /In update\(f\)|in update\(f\)/, `${name}: says what update() may do`);
    fig.phase = 'on.click';
    assert.match(thrown(() => call(a, b)), new RegExp(`^rasm: \\.${name}\\(\\) cannot be used inside an event handler \\(on\\.click\\): .*s\\.set`), name);
  }
  fig.phase = 'update';
  assert.match(thrown(() => a.at(0, 0, 1)), /\.offset\(dx, dy, dz\), counted from the rest position/);
  assert.match(thrown(() => a.rot(0, 0, 1)), /\.turn\(rx, ry, rz\)/);
  assert.match(thrown(() => a.scale(2)), /\.grow\(s\)/);
  assert.match(thrown(() => a.hide(false)), /\.alpha\(0\.\.1\)/);
  assert.match(thrown(() => k.box(1, 1, 1)), /^rasm: a part cannot be made inside update\(f\).*build\(k\).*\.hide\(\)/);
  assert.deepEqual(a.pos, [0, 0, 0], 'a refused call changed nothing');
});

test('every frame-time call is refused in build() and in a handler, and works in update()', () => {
  const { k, fig } = nodeKit();
  const a = k.box(1, 1, 1).name('a');
  const instead = { offset: /\.at\(x, y, z\) or \.move\(dx, dy, dz\)/, turn: /\.rot\(rx, ry, rz\)/, grow: /\.scale\(s\)/, alpha: /\.hide\(\)/, draw: /\.intro\('trace'\)/ };
  for (const [name, call] of Object.entries(FRAME_TIME)) {
    fig.phase = 'build';
    const inBuild = thrown(() => call(a));
    assert.match(inBuild, new RegExp(`^rasm: \\.${name}\\(\\) has no lasting effect in build\\(k\\): `), name);
    assert.match(inBuild, instead[name], name);
    fig.phase = 'on.hover';
    assert.match(thrown(() => call(a)), new RegExp(`^rasm: \\.${name}\\(\\) cannot be used inside an event handler \\(on\\.hover\\)`), name);
    fig.phase = 'update';
    assert.equal(thrown(() => call(a)), null, `.${name}() is fine in update()`);
  }
});

const figure = (body) => `export default {
  id: 'phases',
  style: 'spot',
  intro: 'none',
  ${body}
};
`;
const BUILD = `build(k) {
    const body = k.box(3, 2.2, 1.4, { r: 0.2 }).name('body');
    const lid = k.box(3.1, 2.3, 0.3, { r: 0.22 }).on(body).name('lid').hero();
    k.box(0.5, 0.5, 0.2).at(0, -1.4, 0).name('foot');
    return { lid };
  },`;

test('the figure tells its parts which function is running: update(), a handler, build()', { skip }, async () => {
  // the reviewer's case: a lid raised with at() in update() used to shrink the frame to 42% after a resize
  await withFigure(figure(`${BUILD}\n  update(f) { f.refs.lid.at(0, 0, 1.4 + 6 * f.ramp(f.t, 0, 3, 'linear')); },`), async (s, loaded) => {
    assert.ok(loaded.ok, loaded.error);
    await s.seek(3);
    const info = await s.inspect();
    assert.match(info.error, /^rasm: \.at\(\) cannot be used inside update\(f\): it changes the rest pose for good.*In update\(f\), move a part with \.offset\(dx, dy, dz\)/);
    assert.deepEqual(await s.fig('f.named.get("lid").pos.map((v) => Math.round(v * 1000) / 1000)'), [0, 0, 1.4], 'the rest pose was not touched');
  });
  // the same motion with offset(): the frame is the same before and after a resize
  await withFigure(figure(`${BUILD}\n  update(f) { f.refs.lid.offset(0, 0, 6 * f.ramp(f.t, 0, 3, 'linear')); },`), async (s, loaded) => {
    assert.ok(loaded.ok, loaded.error);
    await s.seek(3);
    const before = await s.fig('f.fitTarget.viewH');
    await s.page.setViewport(500, 450, 1);
    await s.seek(3);
    const after = await s.fig('f.fitTarget.viewH');
    assert.ok(after / before < 1.05, `the frame is fitted to the same rest pose after a resize (with at() it grew 2.4 times): ${before} then ${after}`);
    assert.equal((await s.inspect()).error, null);
  });
  // a handler that poses a part: refused when the event fires (here: the scripted click, as the demo is loaded)
  const handler = `let theLid = null;\n${figure(`${BUILD.replace('return { lid };', 'theLid = lid;\n    return { lid };')}\n  on: { click(id, s) { theLid.rot(0, 0, 30); } },\n  demo: [{ at: 1, click: 'lid' }],`)}`;
  await withFigure(handler, async (s, loaded) => {
    assert.equal(loaded.ok, false);
    assert.match(loaded.error, /^rasm: \.rot\(\) cannot be used inside an event handler \(on\.click\): .*A handler only changes states/);
  }, { params: { t: 0, demo: 1 } });
  // a frame-time call in build()
  await withFigure(figure(BUILD.replace(".name('foot');", ".name('foot').turn(0, 0, 45);")), async (s, loaded) => {
    assert.equal(loaded.ok, false);
    assert.match(loaded.error, /^rasm: \.turn\(\) has no lasting effect in build\(k\): .*\.rot\(rx, ry, rz\)/);
  });
});
