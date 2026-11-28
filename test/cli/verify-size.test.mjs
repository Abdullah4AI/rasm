// The frame a figure is verified and pictured in: its own `aspect`, or the size asked for.
// A trial that made a 9:16 video found that verify only ever looked at 4:3, where its figure had room it did not
// have in the video.

import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rasm, scratch, drop, png, noBrowser } from './helpers.mjs';

// A tall post with a hero that slides far to the side when clicked: in a wide frame there is air beside the post
// for it; in a tall frame there is none.
const SLIDER = (aspect) => `export default {
  id: 'slider', style: 'spot', intro: 'none',${aspect ? ` aspect: '${aspect}',` : ''}
  build(k) {
    const base = k.box(1.6, 1.6, 0.3).name('base');
    const post = k.box(0.5, 0.5, 5).on(base).name('post');
    k.box(0.9, 0.9, 0.5).on(post).name('cap').hero();
    k.cylinder(0.2, 0.3).on(base, 0.5, -0.5).name('foot');
    k.cylinder(0.2, 0.3).on(base, -0.5, -0.5).name('foot-2');
  },
  update(f) { f.parts.cap.offset(2.6 * f.on('cap'), 2.6 * f.on('cap'), 0); },   // +x and +y together: straight to the right of the picture
  demo: [{ at: 1, click: 'cap' }, { at: 3.2, leave: true }],
};\n`;

describe('the frame of verify, shot and sheet', { skip: noBrowser }, () => {
  let dir;
  before(() => {
    dir = scratch();
    for (const [name, aspect] of [['plain', null], ['tall', '9 / 16'], ['square', '1 / 1']]) { mkdirSync(join(dir, name)); writeFileSync(join(dir, name, 'figure.js'), SLIDER(aspect)); }
  });
  after(() => drop(dir));
  const verify = (name, ...args) => {
    const out = join(dir, `${name}-${args.join('').replace(/\W/g, '') || 'default'}-out`);
    const r = rasm(['verify', join(dir, name), '--quick', '-o', out, ...args]);
    let report = null;
    try { report = JSON.parse(readFileSync(join(out, 'report.json'), 'utf8')); } catch { /* the tool did not run */ }
    return { ...r, report, folder: out };
  };

  test('verify: a figure with no aspect is looked at in 900 x 675, where the sliding cap has room', () => {
    const r = verify('plain');
    assert.equal(r.code, 0, r.out + r.err);
    assert.deepEqual([r.report.frame.width, r.report.frame.height, r.report.frame.from], [900, 675, 'the default']);
    assert.doesNotMatch(r.out, /^Frame:/m, 'the default frame is not announced');
  });

  test('verify --size: the same figure in a tall frame fails, and the report says which frame it was', () => {
    const r = verify('plain', '--size', '540x960');
    assert.equal(r.code, 1, 'the cap slides out of a 9:16 frame');
    assert.match(r.out, /^Frame: 540 x 960 px \(the size asked for\)$/m);
    assert.ok(r.report.checks.some((c) => c.status === 'fail' && /in-frame/.test(c.id) && /cap/.test(c.title + c.detail)), 'the failing check names the cap');
    const sheet = png(join(r.folder, 'sheet.png'));
    assert.ok(sheet.height > sheet.width, 'the sheet is made of tall frames');
  });

  test('verify: a figure that names its aspect is verified in that shape without being asked', () => {
    const tall = verify('tall');
    assert.equal(tall.code, 1, 'in its own 9:16 frame the cap leaves the picture');
    assert.match(tall.out, /^Frame: 585 x 1040 px \(the figure's aspect 9 \/ 16\)$/m);
    const square = verify('square');
    assert.match(square.out, /^Frame: 779 x 779 px \(the figure's aspect 1 \/ 1\)$/m);
    // a size that is asked for wins over the figure's own
    assert.match(verify('tall', '--size', '900x675').out, /^Frame: 900 x 675 px \(the size asked for\)$/m);
  });

  test('verify --size refuses a frame it cannot judge in', () => {
    const r = rasm(['verify', join(dir, 'plain'), '--size', '100x100']);
    assert.equal(r.code, 2);
    assert.match(r.err, /--size 100x100 is outside what verify looks at/);
  });

  test('shot and sheet take the figure\'s own shape when no size is given', () => {
    const a = rasm(['shot', join(dir, 'tall'), '-o', join(dir, 'tall.png'), '--dpr', '1']);
    assert.equal(a.code, 0, a.err);
    const img = png(join(dir, 'tall.png'));
    assert.ok(Math.abs(img.width / img.height - 9 / 16) < 0.01, `a 9:16 picture, got ${img.width} x ${img.height}`);
    assert.ok(Math.abs(img.width * img.height - 1200 * 900) < 1200 * 900 * 0.02, 'with about as many pixels as the default');
    const b = rasm(['shot', join(dir, 'tall'), '-o', join(dir, 'wide.png'), '--dpr', '1', '--size', '400x300']);
    assert.deepEqual([png(join(dir, 'wide.png')).width, png(join(dir, 'wide.png')).height], [400, 300], 'a size that is asked for wins');
    assert.equal(b.code, 0);
    const c = rasm(['sheet', join(dir, 'square'), '-o', join(dir, 'sheet.png'), '--styles', 'ink,spot', '--themes', 'light']);
    assert.equal(c.code, 0, c.err);
    const sheet = png(join(dir, 'sheet.png'));
    assert.ok(Math.abs(sheet.width / sheet.height - 2) < 0.06, `two square cells side by side, got ${sheet.width} x ${sheet.height}`);
  });
});
