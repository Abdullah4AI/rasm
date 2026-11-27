// "Bad arguments throw rasm: ... with what to pass instead" (references/shapes.md). These part-level values used to
// be taken without a word and then ignored: fillWith('red'), a misspelt option, plane: 'zx', a dash option, a
// pattern type that does not exist.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nodeKit, thrown } from './helpers.mjs';

test('fillWith takes its five modes or a #colour, and nothing else', () => {
  const { k } = nodeKit();
  const b = () => k.box(1, 1, 1);
  for (const mode of ['auto', 'plate', 'none', 'ink', 'shade', 'accent', '#7c3aed', '#F80']) assert.equal(thrown(() => b().fillWith(mode)), null, mode);
  assert.match(thrown(() => b().fillWith('red')), /^rasm: fillWith\("red"\) is not a fill\. Fills: 'auto' \(the style decides\), 'plate', 'none', 'ink', 'shade', 'accent', or one fixed colour written '#rrggbb'\./);
  assert.match(thrown(() => b().fillWith('acent')), /^rasm: fillWith\("acent"\) is not a fill\. Did you mean 'accent'\?/);
  assert.match(thrown(() => b().fillWith('#12')), /^rasm: fillWith\("#12"\) is not a fill/);
  assert.match(thrown(() => b().fillWith('7c3aed')), /^rasm: fillWith\("7c3aed"\) is not a fill/, 'a colour needs its #: without it the engine would not paint it');
  assert.match(thrown(() => b().fillWith()), /^rasm: fillWith\(undefined\) is not a fill/);
  assert.match(thrown(() => b().fillWith(true)), /^rasm: fillWith\(true\) is not a fill/);
  // a stroke has no faces to fill, but a look applied to every part of a figure must not stop it
  assert.equal(thrown(() => k.stroke([[0, 0, 0], [1, 0, 0]]).fillWith('ink')), null);
  const glass = b().fillWith('none');
  assert.equal(glass.occlude, false);
  assert.equal(glass.fillWith('plate').occlude, true, 'faces that come back hide what is behind them again');
});

test('tone, dash and weight: as a call and as an option of the stroke makers', () => {
  const { k } = nodeKit();
  const line = (opts) => k.stroke([[0, 0, 0], [1, 0, 0]], opts);
  assert.match(thrown(() => line({ tone: 'bold' })), /^rasm: the tone option: there is no tone "bold"\. Tones: contour, crease, detail, guide, accent, ink\./);
  assert.match(thrown(() => k.box(1, 1, 1).tone('acent')), /^rasm: there is no tone "acent"\. Did you mean "accent"\? Tones: /);
  assert.equal(line({ tone: 'crease' }).toneForce, 'crease');
  const round = (pair) => pair.map((v) => Math.round(v * 100) / 100);
  assert.deepEqual(round(line({ dash: 6 }).dashes), [6, 4.8], 'a dash length (it used to be stored as a bare number and never drawn)');
  assert.deepEqual(line({ dash: [6, 5] }).dashes, [6, 5]);
  assert.deepEqual(round(line({ dash: true }).dashes), [6, 4.8]);
  assert.equal(line({ dash: false }).dashes, null);
  assert.match(thrown(() => line({ dash: 'long' })), /^rasm: the dash option: the dash length must be a number of CSS px.*got the string "long"\./);
  assert.deepEqual(round(k.box(1, 1, 1).dash().dashes), [6, 4.8]);
  assert.deepEqual(k.box(1, 1, 1).dash(4, 2).dashes, [4, 2]);
  assert.equal(k.box(1, 1, 1).dash(4).dash(0).dashes, null, 'dash(0) makes the lines solid again');
  assert.match(thrown(() => k.box(1, 1, 1).dash(-3)), /^rasm: \.dash\(\): the dash length must be a number of CSS px, zero or more .*got -3\./);
  assert.match(thrown(() => k.box(1, 1, 1).dash(4, 0)), /^rasm: \.dash\(\): the gap between dashes must be a number of CSS px above 0, got 0\./);
  assert.match(thrown(() => k.box(1, 1, 1).weight('bold')), /^rasm: \.weight\(\) takes a number above 0 .*got the string "bold"\./);
  assert.match(thrown(() => k.box(1, 1, 1).weight(0)), /^rasm: \.weight\(\) takes a number above 0/);
  assert.equal(k.box(1, 1, 1).weight(1.5).widthScale, 1.5);
});

test('pattern takes false or known settings', () => {
  const { k } = nodeKit();
  const b = () => k.box(2, 2, 0.6);
  assert.equal(b().pattern(false).patternOpt, false);
  assert.equal(b().pattern(false).pattern(true).patternOpt, undefined, 'true: back to the style\'s own');
  assert.deepEqual(b().pattern({ band: [0.05, 0.25], type: 'digits', density: 0.3 }).patternOpt, { band: [0.05, 0.25], type: 'digits', density: 0.3 });
  assert.equal(thrown(() => b().pattern({ spacing: 6, angle: 30, width: 1.1, jitter: 0 })), null);
  assert.match(thrown(() => b().pattern('off')), /^rasm: \.pattern\(\) takes false \(no print or hatching on this part\) or settings such as .*got the string "off"\./);
  assert.match(thrown(() => b().pattern({ typ: 'cells' })), /^rasm: \.pattern\(\) has an unknown setting "typ"\. Did you mean "type"\? Settings: type, band, cell, /);
  assert.match(thrown(() => b().pattern({ type: 'stripes' })), /^rasm: there is no pattern type "stripes"\. Types: bits, digits, cells, dots .* and hatch/);
  assert.match(thrown(() => b().pattern({ band: [0.3, 0.1] })), /^rasm: \.pattern\(\) band must be \[z0, z1\], two heights in the part's own space with z1 above z0, got the list \[0\.3,0\.1\]\./);
  assert.match(thrown(() => b().pattern({ density: 3 })), /^rasm: \.pattern\(\) density must be a number from 0 to 1, got 3\./);
  assert.match(thrown(() => b().pattern({ cell: 0 })), /^rasm: \.pattern\(\) cell must be a number above 0, got 0\./);
});

test('the stroke makers check their points, their shape, their plane and their option names', () => {
  const { k } = nodeKit();
  assert.match(thrown(() => k.stroke([[0, 0, 1.01], [NaN, 0, 1.01]])), /^rasm: stroke\(\): point 2 must be \[x, y, z\] with finite numbers, got the list \[null,0,1\.01\]\./);
  assert.match(thrown(() => k.stroke([[0, 0, 0]])), /^rasm: stroke\(\) needs at least 2 points \[x, y, z\], got 1\./);
  assert.match(thrown(() => k.stroke([0, 0, 0], [1, 0, 0])), /^rasm: stroke\(\) takes its options as an object|^rasm: stroke\(\): point 1 must be \[x, y, z\]/);
  assert.match(thrown(() => k.stroke([[0, 0, 0], [1, 0, 0]], { close: true })), /^rasm: stroke\(\) has no option "close"\. Did you mean "closed"\? Options: closed, tone, dash\./);
  assert.equal(thrown(() => k.stroke([[0, 0], [1, 0]], { closed: true })), null, 'a point without z lies on the ground');
  assert.match(thrown(() => k.outline(k.rect(1, 0.5), { plane: 'zx' })), /^rasm: outline\(\) plane must be 'xy' \(lying flat, facing up\), 'xz' \(upright, facing the front\) or 'yz' \(upright, facing right\), got "zx"\./);
  assert.match(thrown(() => k.outline(k.rect(1, 0.5), { plane: 'front' })), /got "front"\./);
  assert.match(thrown(() => k.outline(k.rect(1, 0.5), { plan: 'xz' })), /^rasm: outline\(\) has no option "plan"\. Did you mean "plane"\?/);
  assert.match(thrown(() => k.outline([[0, 0], [1, 0], [1, 1]])), /^rasm: outline\(\) needs a 2D shape made with k\.rect, k\.rrect, k\.circle, k\.poly, k\.path/);
  for (const plane of ['xy', 'xz', 'yz']) assert.equal(k.outline(k.rect(1, 0.5), { plane }).kind, 'stroke');
  assert.match(thrown(() => k.strokes([[[0, 0, 0], [1, 0, 'x']]])), /^rasm: strokes\(\): stroke 1 of strokes\(\): point 2 must be \[x, y, z\]/);
  assert.match(thrown(() => k.strokes([])), /^rasm: strokes\(\) needs a list of strokes/);
  assert.equal(k.strokes([[[0, 0, 0], [1, 0, 0]], { points: [[0, 1, 0], [1, 1, 0]], closed: true }], { tone: 'guide' }).stats.segments, 3);
});

test('hero() and name() take a proper id', () => {
  const { k } = nodeKit();
  assert.match(thrown(() => k.box(1, 1, 1).hero(5)), /^rasm: hero\(\) takes an id such as "lid" or "key-2" .*got 5\./);
  assert.match(thrown(() => k.box(1, 1, 1).hero(k.box(1, 1, 1))), /^rasm: hero\(\) takes an id .*got a part\./);
  assert.match(thrown(() => k.box(1, 1, 1).name('1st')), /^rasm: a part name must start with a letter and then use only letters, digits and dashes \(for example "lid" or "key-2"\), got the string "1st"\./);
  assert.match(thrown(() => k.box(1, 1, 1).name('left_leg')), /^rasm: a part name must start with a letter/);
  assert.equal(k.box(1, 1, 1).hero('key-10').heroId, 'key-10');
});
