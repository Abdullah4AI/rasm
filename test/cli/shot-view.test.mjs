// `rasm shot`: a close look at one part, and another point of view, without editing the figure.
// Trial agents spent a dozen calls each cropping stills by hand and copying figures to try a camera angle.

import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rasm, scratch, drop, png, noBrowser } from './helpers.mjs';
import { diffCount } from '../../skills/rasm/scripts/lib/pixels.mjs';

describe('shot: --part and the camera options', { skip: noBrowser }, () => {
  let dir;
  before(() => {
    dir = scratch();
    writeFileSync(join(dir, 'figure.js'), `export default {
  id: 'view', style: 'spot', intro: 'none', duration: 4,
  build(k) {
    const body = k.box(4, 2, 0.8).name('body');
    k.cylinder(0.3, 0.3).on(body, 1.2, 0).name('knob').hero();
    k.box(0.4, 0.4, 1.6).on(body, -1.4, 0);
  },
};\n`);
  });
  after(() => drop(dir));
  const shot = (name, ...args) => {
    const out = join(dir, name);
    const r = rasm(['shot', dir, '-o', out, '--size', '400x300', ...args]);
    return { ...r, file: out };
  };

  test('--part writes only that part and some air round it, enlarged four times', () => {
    const whole = shot('whole.png', '--dpr', '1');
    assert.equal(whole.code, 0, whole.err);
    const part = shot('knob.png', '--part', 'knob');
    assert.equal(part.code, 0, part.err);
    assert.match(part.out, /the part "knob" at 4x/);
    const img = png(part.file);
    assert.ok(img.width < 400 * 4 * 0.5 && img.height < 300 * 4 * 0.6, `a close look is a part of the frame, got ${img.width} x ${img.height}`);
    assert.ok(img.width > 100 && img.height > 100, `enlarged enough to see, got ${img.width} x ${img.height}`);
    let accent = 0;
    for (let i = 0; i < img.data.length; i += 4) if (img.data[i] > 200 && img.data[i + 1] > 90 && img.data[i + 1] < 170 && img.data[i + 2] < 90) accent++;
    assert.ok(accent > img.width * img.height * 0.08, 'the accent-coloured knob fills a good share of the close look');
  });

  test('--part with a name the figure does not have lists the names it has', () => {
    const r = shot('x.png', '--part', 'knub');
    assert.equal(r.code, 2);
    assert.match(r.err, /no part named "knub"/);
    assert.match(r.err, /body, knob/);
  });

  test('--azimuth and --elevation show another side, and the figure is not changed', () => {
    const a = shot('a.png', '--dpr', '1');
    const b = shot('b.png', '--dpr', '1', '--azimuth', '-100', '--elevation', '15');
    const c = shot('c.png', '--dpr', '1');
    assert.equal(b.code, 0, b.err);
    assert.ok(diffCount(png(a.file), png(b.file), 24) > 2000, 'the other view is another picture');
    assert.equal(diffCount(png(a.file), png(c.file), 0), 0, 'the default view is what it was');
    const bad = shot('d.png', '--elevation', '120');
    assert.equal(bad.code, 2);
    assert.match(bad.err, /elevation/);
  });

  test('--t past the end of the loop still draws, and says so', () => {
    const r = shot('late.png', '--dpr', '1', '--t', '30');
    assert.equal(r.code, 0, r.err);
    assert.match(r.out + r.err, /past the end of this figure's loop \(4 s\)/);
  });
});
