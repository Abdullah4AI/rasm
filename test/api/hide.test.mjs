// .hide() in build means "not there at rest"; .alpha(a) in update is what shows it (references/api.md).
// Before the fix a hidden part stayed at opacity 0 whatever update() did.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withFigure, skip } from './helpers.mjs';
import { decodePng } from '../../skills/rasm/scripts/lib/png.mjs';

const FIGURE = `export default {
  id: 'hide-and-show',
  style: 'spot',
  accent: '#f5821f',
  intro: 'none',
  hero: false,
  stage: false,
  states: { one: { value: 1, mode: 'step' }, half: { value: 0.5, mode: 'step' } },
  build(k) {
    k.box(7, 2.4, 0.4).name('base');
    const number = k.box(0.8, 0.8, 0.8).at(-2.6, 0, 0.4).hide().name('shown-by-number');
    const state = k.box(0.8, 0.8, 0.8).at(-1.3, 0, 0.4).hide().name('shown-by-state');
    const never = k.box(0.8, 0.8, 0.8).at(0, 0, 0.4).hide().name('never-shown');
    const half = k.box(0.8, 0.8, 0.8).at(1.3, 0, 0.4).hide().name('half-shown');
    const lamp = k.box(0.8, 0.8, 0.8).name('lamp').accent();
    const late = k.group(lamp).at(2.6, 0, 0.4).hide().name('late');     // a hidden group hides its children
    return { number, state, never, half, late };
  },
  update(f) {
    const { number, state, half, late } = f.refs;
    number.alpha(1);
    state.alpha(f.s.one);
    half.alpha(f.s.half);
    late.alpha(f.t >= 1 ? 1 : 0);          // appears after one second
  },
};
`;

const orange = (png) => {
  const img = decodePng(png);
  let n = 0;
  for (let i = 0; i < img.data.length; i += 4) if (img.data[i] > 200 && img.data[i + 1] > 90 && img.data[i + 1] < 175 && img.data[i + 2] < 90) n++;
  return n;
};

test('a part hidden in build is shown by alpha() in update, and stays hidden without it', { skip }, async () => {
  await withFigure(FIGURE, async (s, loaded) => {
    assert.ok(loaded.ok, loaded.error);
    const part = async (name) => (await s.inspect()).parts.find((p) => p.name === name);
    await s.seek(0.5);
    assert.deepEqual([(await part('shown-by-number')).alpha, (await part('shown-by-number')).visible], [1, true], 'alpha(1) shows a hidden part');
    assert.deepEqual([(await part('shown-by-state')).alpha, (await part('shown-by-state')).visible], [1, true], 'alpha(state) shows a hidden part');
    assert.equal((await part('half-shown')).alpha, 0.5, 'the opacity is the one update() gave');
    assert.deepEqual([(await part('never-shown')).alpha, (await part('never-shown')).visible], [0, false], 'no alpha() call: still hidden');
    assert.deepEqual([(await part('lamp')).alpha, (await part('lamp')).visible], [0, false], 'a child of a hidden group is hidden with it');
    assert.ok(orange(await s.shot()) < 20, 'nothing of the hidden accent part is drawn at t = 0.5');

    await s.seek(1.5);
    assert.deepEqual([(await part('lamp')).alpha, (await part('lamp')).visible], [1, true], 'alpha() on the hidden group shows its children');
    assert.ok(orange(await s.shot()) > 400, 'and the accent part is really on the canvas');
    assert.equal((await s.inspect()).error, null);
    assert.deepEqual(s.page.errors, []);
  });
});
