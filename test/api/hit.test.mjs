// Hit areas: `.hit(id)` makes a solid an invisible pointer target of a hero.
// Two trial agents wanted one: a bicycle should answer anywhere, and a wheel in the gaps between its spokes. Their
// workaround, a plate-coloured disc, hid the parts behind it and showed on a transparent page.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nodeKit, box, thrown, withFigure, skip } from './helpers.mjs';
import { decodePng } from '../../skills/rasm/scripts/lib/png.mjs';
import { diffCount } from '../../skills/rasm/scripts/lib/pixels.mjs';
import { lint } from '../../skills/rasm/scripts/lib/lint.mjs';

test('hit(): a solid joins the hero as a target only; anything else is refused in words', () => {
  const { k, fig } = nodeKit();
  const ring = k.torus(1, 0.1).name('ring').hero('wheel');
  const disc = k.cylinder(1, 0.2).name('target').hit('wheel');
  assert.deepEqual([disc.hitOnly, disc.heroId, disc.accented, disc.occlude], [true, 'wheel', false, false]);
  assert.deepEqual(fig.heroes.get('wheel'), [ring, disc], 'the hit area is in the hero family');
  // it does not shape the frame: a figure is measured without it
  const far = k.box(40, 40, 40).hit('wheel');
  const seen = [];
  fig.root.eachPoint((x) => seen.push(Math.abs(x)), { skipGuides: true });
  assert.ok(Math.max(...seen) < 2, 'the frame is measured from what is drawn');
  assert.deepEqual(box(far), [-20, -20, 0, 20, 20, 40], 'its own bounds are still there, for placing it');
  // inside a hero group it stays what it is, and a copy of it is a hit area too
  const g = k.group(k.box(1, 1, 1)).name('lid').hero();
  const pad = k.box(2, 2, 2).hit('lid');
  g.add(pad);
  assert.deepEqual([pad.hitOnly, pad.accented], [true, false]);
  assert.equal(pad.clone().hitOnly, true);

  assert.match(thrown(() => k.box(1, 1, 1).hit()), /^rasm: hit\(\) takes the id of the hero it stands for/);
  assert.match(thrown(() => k.stroke([[0, 0, 0], [1, 0, 0]]).hit('wheel')), /^rasm: a part cannot be a hit area: \.hit\(\) is for a solid .* this is a stroke/);
  assert.match(thrown(() => k.group().hit('wheel')), /this is a group/);
  assert.match(thrown(() => ring.hit('wheel')), /^rasm: "ring" is already the hero "wheel"\. A hit area is a separate, invisible solid/);
});

test('lint: a hero id that only a hit area declares is known', () => {
  const src = `export default { id: 'x', build(k) { k.box(1, 1, 1).name('body'); k.box(2, 2, 2).hit('whole'); }, update(f) { f.parts.body.offset(0, 0, f.hover('whole')); } };\n`;
  assert.deepEqual(lint(src).filter((c) => c.status !== 'pass').map((c) => c.id), []);
});

const FIGURE = (withHit) => `export default { id: 'gap', style: 'spot', intro: 'none', stage: false,
  build(k) {
    k.box(4, 3, 0.3).name('base');
    k.torus(1, 0.08).at(0, 0, 1.6).rot(90, 0, 0).name('ring').hero('wheel');
    k.cylinder(0.1, 0.5).at(1.5, 1, 0.3).name('far');
    ${withHit ? "k.cylinder(1, 0.16, { axis: 'y' }).at(0, 0, 1.6).name('target').hit('wheel');" : ''}
  },
};\n`;

test('a hit area answers the pointer where nothing is drawn, and draws nothing itself', { skip }, async () => {
  const shots = {};
  for (const withHit of [false, true]) {
    await withFigure(FIGURE(withHit), async (s, r) => {
      assert.ok(r.ok, r.error);
      shots[withHit] = decodePng(await s.shot());
      // the middle of the ring: empty air
      const mid = await s.fig('f.project(0, 0, 1.6)');
      const got = await s.fig(`f.pick(${mid[0]}, ${mid[1]})`);
      assert.equal(got, withHit ? 'wheel' : null, withHit ? 'the gap inside the ring answers as the hero' : 'without a hit area the gap answers nothing');
      const info = await s.inspect();
      assert.ok(!info.parts.some((p) => p.name === 'target'), 'a hit area is not listed among the drawn parts');
      assert.equal(info.heroes.find((h) => h.id === 'wheel').parts, withHit ? 2 : 1);
      if (withHit) {
        // a real pointer in the gap: hover and click reach the hero
        await s.page.mouse.move(mid[0], mid[1]);
        await s.page.waitFor('window.__figure.pointer.hover === "wheel"', { what: 'hover through the hit area' });
        await s.page.mouse.press(); await s.page.mouse.release();
        await s.page.waitFor('window.__figure.states.channels.get("clicks:wheel")?.targetAt(Infinity) === 1', { what: 'the click' });
      }
    });
  }
  assert.equal(diffCount(shots.false, shots.true, 0), 0, 'the picture with a hit area is the picture without it, pixel for pixel');
});
