// alpha() and draw() on a group reach its children (references/api.md: a group "moves its children together").
// draw() on a group used to do nothing: the lines of the examples' rows popped in instead of being drawn.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withFigure, skip } from './helpers.mjs';
import { decodePng } from '../../skills/rasm/scripts/lib/png.mjs';

const FIGURE = `export default {
  id: 'group-draw',
  style: 'ink',
  theme: 'light',
  intro: 'none',
  hero: false,
  stage: false,
  camera: { view: 'top' },
  build(k) {
    const line = (y) => k.stroke([[-3, y, 0], [3, y, 0]]).tone('ink').weight(3);
    const direct = line(1.5).name('direct');
    const kid = line(0).name('kid');
    const grouped = k.group(kid).name('grouped');
    const deep = line(-1.5).name('deep');
    const nested = k.group(k.group(deep)).name('nested');
    const slab = k.box(1, 0.6, 0.4).name('slab');
    const tray = k.group(slab).at(0, -3, 0).name('tray');
    return { direct, grouped, nested, tray };
  },
  update(f) {
    const { direct, grouped, nested, tray } = f.refs;
    direct.draw(0.5);
    grouped.draw(0.5);
    nested.draw(0.5).alpha(0.5);
    tray.draw(0.25);
  },
};
`;

/** How many dark pixels a row band of the picture holds left and right of the middle. */
function halves(img, y0, y1) {
  let left = 0, right = 0;
  for (let y = y0; y < y1; y++) for (let x = 0; x < img.width; x++) {
    const i = (y * img.width + x) * 4;
    if (img.data[i] + img.data[i + 1] + img.data[i + 2] < 560) { if (x < img.width / 2) left++; else right++; }   // darker than the plate, also at half opacity
  }
  return [left, right];
}

test('draw() and alpha() on a group apply to its children, like on the part itself', { skip }, async () => {
  await withFigure(FIGURE, async (s, loaded) => {
    assert.ok(loaded.ok, loaded.error);
    await s.seek(1);
    const reveal = (name) => s.fig(`(() => { const p = f.named.get(${JSON.stringify(name)}); return [p.lines.material.uniforms.uReveal.value, p.lines.material.uniforms.uRevealMode.value, p.effAlpha]; })()`);
    assert.deepEqual(await reveal('direct'), [0.5, 1, 1], 'draw(0.5) on a stroke: half drawn, along its length');
    assert.deepEqual(await reveal('kid'), [0.5, 1, 1], 'draw(0.5) on its group: the same');
    assert.deepEqual(await reveal('deep'), [0.5, 1, 0.5], 'through two groups, together with alpha');
    assert.deepEqual((await reveal('slab')).slice(0, 2), [0.25, 2], 'a solid in a group is wiped across');
    assert.equal(await s.fig('f.named.get("slab").fill.material.uniforms.uMix.value'), 0, 'and its faces have no colour yet at a quarter');

    // and on the canvas: seen from above, each line runs left to right, and only its first half is there
    const img = decodePng(await s.shot());
    const rows = await s.fig('["direct", "kid", "deep"].map((n) => { const b = f.screenBox(f.named.get(n)); return Math.round((b[1] + b[3]) / 2); })');
    for (const [i, name] of ['direct', 'kid', 'deep'].entries()) {
      const [left, right] = halves(img, rows[i] - 4, rows[i] + 5);
      assert.ok(left > 150 && right < left * 0.15, `${name}: ${left} px drawn in the left half, ${right} in the right half`);
    }
    assert.equal((await s.inspect()).error, null);
  });
});
