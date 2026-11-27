// Loops that touch without crossing: holes flush with the outline, kissing holes, outlines that fold back on
// themselves. Each one would give an open or non-manifold solid, so checkShape must refuse it and name the place.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as S2 from '../../skills/rasm/engine/src/shapes.js';
import * as S3 from '../../skills/rasm/engine/src/solids.js';
import { mulberry32, starPolygon, assertClosed } from './helpers.mjs';

const prism = (shape) => S3.extrude(shape, 0.3);

test('a hole that touches the outline is refused with a hint to put the notch in the outline', () => {
  const cases = {
    'square hole sharing an edge': S2.rect(4, 2).hole(S2.rect(1, 1), 1.5, 0),
    'round hole as wide as the plate': S2.rect(4, 2).hole(S2.circle(1, 48)),
    'diamond hole with a corner on the edge': S2.rect(4, 2).hole(S2.ngon(4, 1)),
    'hole corner on an outline corner': S2.rect(2, 2).hole(S2.poly([[1, 1], [0, 0.5], [0.5, 0]])),
    'hole exactly the outline': S2.rect(4, 2).hole(S2.rect(4, 2)),
  };
  for (const [name, s] of Object.entries(cases)) {
    assert.throws(() => prism(s), /rasm: .*a hole touches the outline .*near \[.*notch in the outline/, name);
  }
});

test('holes that touch each other, or the same hole twice, are refused', () => {
  const kiss = S2.rect(4, 2).hole(S2.circle(0.5, 32), -0.5, 0).hole(S2.circle(0.5, 32), 0.5, 0);
  assert.throws(() => prism(kiss), /rasm: .*two holes of its shape touch near \[/);
  const twice = S2.rect(4, 2).hole(S2.circle(0.5, 32)).hole(S2.circle(0.5, 32));
  assert.throws(() => prism(twice), /rasm: .*two holes .*touch.*same hole is there twice/);
  const corners = S2.rect(4, 2).hole(S2.rect(0.5, 0.5), -0.25, -0.25).hole(S2.rect(0.5, 0.5), 0.25, 0.25);
  assert.throws(() => prism(corners), /rasm: .*two holes of its shape touch near \[0, 0\]/);
});

test('an outline that touches or folds back on itself is refused', () => {
  const cases = {
    'pinch at a shared corner': [[0, 0], [1, 1], [2, 0], [2, 2], [1, 1], [0, 2]],
    'corner resting on an edge': [[0, 0], [4, 0], [4, 2], [2, 0], [0, 2]],
    'zero-width slit': [[-2, -2], [2, -2], [2, 2], [0, 2], [0, 0], [0, 2], [-2, 2]],
    'whisker out and back': [[0, 0], [2, 0], [2, 1], [3, 1], [2, 1], [2, 2], [0, 2]],
  };
  for (const [name, pts] of Object.entries(cases)) {
    let s;
    try { s = S2.poly(pts); } catch (e) { assert.match(e.message, /^rasm: /, name); continue; }
    assert.throws(() => prism(s), /rasm: .*outline of its shape touches itself near \[/, name);
  }
});

test('sound shapes with holes close to (but clear of) the outline and of each other still build', () => {
  const rng = mulberry32(41);
  for (let k = 0; k < 120; k++) {
    const gap = rng.pick([1e-3, 1e-2, 0.1]);
    let s = S2.rect(4, 2);
    s = s.hole(S2.rect(1, 1), 1.5 - gap, 0);                 // right edge of the hole gap away from the outline
    s = s.hole(S2.circle(0.4, rng.int(8, 40)), -1.2, 0);
    s = s.hole(S2.circle(0.4, rng.int(8, 40)), -0.4 + gap, 0); // the two round holes gap apart
    assertClosed(prism(s), `gap ${gap}`, { euler: -4 });
  }
  // random star outlines with random holes inside: nothing that is sound is refused
  for (let k = 0; k < 150; k++) {
    const outer = starPolygon(rng, rng.int(5, 30), 0.85, 1).map(([x, y]) => [x * 3, y * 3]);
    const hole = starPolygon(rng, rng.int(3, 12), 0.3, 0.5);
    S2.checkShape(S2.poly(outer).hole(S2.poly(hole)), 'random shape');
  }
});

test('findTouch reports the corner that touches, and nothing for loops that only share their own corners', () => {
  assert.equal(S2.findTouch([S2.rect(2, 2).outer]), null);
  assert.equal(S2.findTouch(S2.rrect(3, 2, [0, 0.4, 0, 0.4]).loops), null);        // straight runs, repeated corners
  const hit = S2.findTouch([S2.rect(4, 2).outer, S2.rect(1, 1).translate(1.5, 0).outer]);
  assert.ok(hit && hit.at[0] === 2, 'the hole corner on x = 2');
  // far from the origin, the rounding of the coordinates does not count as a touch
  const far = S2.rect(4, 2).translate(1e6, 1e6).hole(S2.circle(0.5, 40), 1e6, 1e6);
  assert.equal(S2.findTouch(far.loops), null);
});
