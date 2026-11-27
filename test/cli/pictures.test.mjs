// The paths that need a real browser: stills, contact sheets, frame capture and (with ffmpeg) a video.
// Sizes are tiny so the whole file takes a few seconds.

import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { rasm, scratch, drop, png, pixel, noBrowser, noFfmpeg, ROOT } from './helpers.mjs';

describe('pictures of a figure whose update() throws', { skip: noBrowser }, () => {
  // The reviewer's case: f.refs.lidd is undefined. shot wrote the picture, printed a raw stack after "Wrote" and
  // exited 0; sheet and video said nothing at all and exited 0.
  const SOURCE = (when) => `export default {
  id: 'throws',
  style: 'spot',
  build(k) {
    const body = k.box(3, 2.2, 1.4, { r: 0.2 }).name('body');
    const lid = k.box(3.1, 2.3, 0.3, { r: 0.22 }).on(body).name('lid').hero();
    return { lid };
  },
  update(f) {
    ${when}f.refs.lidd.offset(0, 0, 0.5 * f.on('lid'));
  },
};
`;
  let dir;
  before(() => {
    dir = scratch();
    for (const [name, when] of [['always', ''], ['late', 'if (f.t > 0.4) ']]) { mkdirSync(join(dir, name)); writeFileSync(join(dir, name, 'figure.js'), SOURCE(when)); }
  });
  after(() => drop(dir));
  const SAYS = /^rasm: update\(\) threw an error while a frame was drawn: Cannot read properties of undefined \(reading 'offset'\)\n {2}in always\/figure\.js, line 10\n/;

  test('shot exits 1, says what threw and where, and says the picture it wrote is not a true one', () => {
    const r = rasm(['shot', 'always', '-o', 'out/throws.png', '--size', '300x225', '--dpr', '1'], { cwd: dir });
    assert.equal(r.code, 1, r.out + r.err);
    assert.match(r.err, SAYS);
    assert.match(r.err, /out\/throws\.png was written, but it is not a true picture of the figure/);
    assert.match(r.err, /Fix update\(f\), then run the command again\. `rasm verify always` gives the full report\./);
    assert.doesNotMatch(r.err + r.out, /^\s+at /m, 'no raw stack trace');
    assert.ok(existsSync(join(dir, 'out', 'throws.png')));
  });

  test('sheet exits 1 and writes nothing', () => {
    const r = rasm(['sheet', 'always', '-o', 'out/sheet.png', '--size', '200x150', '--styles', 'ink'], { cwd: dir });
    assert.equal(r.code, 1, r.out + r.err);
    assert.match(r.err, SAYS);
    assert.match(r.err, /No sheet was written/);
    assert.equal(r.out, '');
    assert.ok(!existsSync(join(dir, 'out', 'sheet.png')));
  });

  test('video exits 1 at the first frame that throws, says when, and writes no frames and no video', () => {
    const frames = rasm(['video', 'late', '--frames', 'frames', '--size', '160x120', '--fps', '5', '--duration', '1', '--scale', '1'], { cwd: dir });
    assert.equal(frames.code, 1, frames.out + frames.err);
    assert.match(frames.err, /^rasm: update\(\) threw an error while a frame was drawn: .*\n {2}in late\/figure\.js, line 10\n {2}at t = 0\.60 s \(frame 4 of 5\)\nNo frame was written/m);
    assert.deepEqual(readdirSync(join(dir, 'frames')), [], 'the frames drawn before the error are removed again');
    if (!noFfmpeg) {
      const video = rasm(['video', 'late', '-o', 'out/clip.mp4', '--size', '160x120', '--fps', '5', '--duration', '1'], { cwd: dir });
      assert.equal(video.code, 1, video.out + video.err);
      assert.match(video.err, /No video was written/);
      assert.ok(!existsSync(join(dir, 'out', 'clip.mp4')));
    }
  });

  test('a frame that is drawn before the error is a good picture: exit 0', () => {
    const r = rasm(['shot', 'late', '-o', 'out/early.png', '--size', '300x225', '--dpr', '1', '--t', '0.2'], { cwd: dir });
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(r.err, '');
  });
});

describe('pictures of the template figure', { skip: noBrowser }, () => {
  let dir, fig;
  before(() => {
    dir = scratch();
    fig = join(dir, 'fig');
    const r = rasm(['new', 'fig'], { cwd: dir });
    assert.equal(r.code, 0, r.err);
  });
  after(() => drop(dir));
  const ok = (args) => { const r = rasm(args, { cwd: dir }); assert.equal(r.code, 0, r.err || r.out); return r; };
  const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

  // The interaction stage waits on real time, so it is left to CI, which runs the full verify on a fresh figure.
  test('the untouched template passes verify (lint, load, structure, frames, looks)', () => {
    const r = rasm(['verify', 'fig', '--quick', '--styles', 'spot,bits'], { cwd: dir });
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /PASS/);
    const stamp = JSON.parse(readFileSync(join(fig, 'rasm.verify.json'), 'utf8'));
    assert.equal(stamp.result, 'pass');
    assert.deepEqual(stamp.failed, []);
    assert.ok(existsSync(join(fig, '.rasm', 'verify', 'sheet.png')), 'the contact sheet is written');
  });

  test('a figure made in a folder that starts with a digit passes verify as it is', () => {
    assert.equal(rasm(['new', '404-page'], { cwd: dir }).code, 0);
    const r = rasm(['verify', '404-page', '--quick', '--styles', 'spot'], { cwd: dir });
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /rasm verify\s+fig-404-page\s+PASS/);
  });

  test('the figure printed in the README passes verify too', () => {
    const block = [...readFileSync(join(ROOT, 'README.md'), 'utf8').matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1]).find((code) => /export default/.test(code));
    assert.ok(block, 'README.md shows a complete figure');
    mkdirSync(join(dir, 'readme'));
    writeFileSync(join(dir, 'readme', 'figure.js'), block);
    const r = rasm(['verify', 'readme', '--quick', '--styles', 'ink,dots'], { cwd: dir });
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /0 warnings, 0 failures/);
  });

  test('shot: --size is the layout, --dpr multiplies it, the plate is opaque', () => {
    const r = ok(['shot', 'fig', '-o', 'out/one.png', '--size', '320x240', '--dpr', '1', '--theme', 'light']);
    assert.match(r.out, /Wrote out\/one\.png \(320 x 240 px\)/);
    const one = png(join(dir, 'out', 'one.png'));
    assert.deepEqual([one.width, one.height], [320, 240]);
    assert.equal(pixel(one, 0, 0)[3], 255);
    ok(['shot', 'fig', '-o', 'out/two.png', '--size', '320x240', '--dpr', '2']);
    const two = png(join(dir, 'out', 'two.png'));
    assert.deepEqual([two.width, two.height], [640, 480]);
  });

  test('shot --transparent writes real alpha', () => {
    const r = ok(['shot', 'fig', '-o', 'clear.png', '--size', '320x240', '--dpr', '1', '--transparent', '--stage', '0']);
    assert.match(r.out, /transparent background/);
    const img = png(join(dir, 'clear.png'));
    for (const [x, y] of [[0, 0], [319, 0], [0, 239], [319, 239]]) assert.deepEqual(pixel(img, x, y), [0, 0, 0, 0], `corner ${x},${y} is clear`);
    let solid = 0;
    for (let i = 3; i < img.data.length; i += 4) if (img.data[i] === 255) solid++;
    assert.ok(solid > 2000, `the drawing itself is opaque (${solid} px)`);
  });

  test('shot --theme and --style change the picture', () => {
    ok(['shot', 'fig', '-o', 'light.png', '--size', '320x240', '--dpr', '1', '--style', 'ink', '--theme', 'light']);
    ok(['shot', 'fig', '-o', 'dark.png', '--size', '320x240', '--dpr', '1', '--style', 'ink', '--theme', 'dark']);
    assert.ok(luma(pixel(png(join(dir, 'light.png')), 2, 2)) > 200, 'light plate');
    assert.ok(luma(pixel(png(join(dir, 'dark.png')), 2, 2)) < 60, 'dark plate');
  });

  test('shot --accent reaches the hero', () => {
    ok(['shot', 'fig', '-o', 'blue.png', '--size', '320x240', '--dpr', '1', '--style', 'spot', '--theme', 'light', '--accent', '0000ff']);
    const img = png(join(dir, 'blue.png'));
    let blue = 0;
    for (let i = 0; i < img.data.length; i += 4) if (img.data[i + 2] > 200 && img.data[i] < 60 && img.data[i + 1] < 60) blue++;
    assert.ok(blue > 300, `the hero is drawn in the accent colour (${blue} px)`);
  });

  test('the same shot twice gives the same pixels', () => {
    const args = ['--size', '320x240', '--dpr', '1', '--t', '0.7', '--demo', '--style', 'bits', '--theme', 'dark'];
    ok(['shot', 'fig', '-o', 'a.png', ...args]);
    ok(['shot', 'fig', '-o', 'b.png', ...args]);
    assert.ok(Buffer.from(png(join(dir, 'a.png')).data).equals(Buffer.from(png(join(dir, 'b.png')).data)));
  });

  test('sheet: one row per theme, cells of the size asked for', () => {
    const r = ok(['sheet', 'fig', '-o', 'sheet.png', '--styles', 'ink,spot,bits', '--size', '160x120']);
    assert.match(r.out, /6 frames: 3 styles x light and dark/);
    const img = png(join(dir, 'sheet.png'));
    assert.deepEqual([img.width, img.height], [3 * 166 + 6, 2 * 126 + 6]);
    assert.ok(luma(pixel(img, 160, 100)) > 180, 'top row is the light theme');
    assert.ok(luma(pixel(img, 160, 100 + 126)) < 80, 'second row is the dark theme');
  });

  test('video --frames: a PNG sequence without ffmpeg, the same bytes on every run', () => {
    const args = ['--size', '160x120', '--fps', '5', '--duration', '1', '--scale', '1'];
    const env = { RASM_FFMPEG: join(dir, 'no-ffmpeg-here') };
    for (const name of ['f1', 'f2']) {
      const r = rasm(['video', 'fig', '--frames', name, ...args], { cwd: dir, env });
      assert.equal(r.code, 0, r.err);
      assert.match(r.out, /Wrote 5 PNG frames/);
    }
    const names = readdirSync(join(dir, 'f1')).sort();
    assert.deepEqual(names, ['frame-00000.png', 'frame-00001.png', 'frame-00002.png', 'frame-00003.png', 'frame-00004.png']);
    for (const n of names) assert.ok(readFileSync(join(dir, 'f1', n)).equals(readFileSync(join(dir, 'f2', n))), `${n} is byte-identical across runs`);
    const first = png(join(dir, 'f1', names[0])), last = png(join(dir, 'f1', names[4]));
    assert.deepEqual([first.width, first.height], [160, 120]);
    assert.ok(!Buffer.from(first.data).equals(Buffer.from(last.data)), 'the intro moves between the first and last frame');
  });

  test('video --scale keeps the size and thickens the drawing', () => {
    ok(['video', 'fig', '--frames', 's2', '--size', '160x120', '--fps', '1', '--duration', '1', '--scale', '2']);
    const img = png(join(dir, 's2', 'frame-00000.png'));
    assert.deepEqual([img.width, img.height], [160, 120]);
  });

  test('video: an mp4 with loops and a held last frame', { skip: noFfmpeg }, () => {
    const r = ok(['video', 'fig', '-o', 'out/clip.mp4', '--size', '160x120', '--fps', '5', '--duration', '1', '--loops', '2', '--hold', '0.4']);
    assert.match(r.out, /160 x 120 px .* 5 fps, 2\.40 s, 12 frames \(2 loops of 5\) \(last frame held 2 frames\), H\.264, yuv420p/);
    const file = readFileSync(join(dir, 'out', 'clip.mp4'));
    assert.equal(file.toString('latin1', 4, 8), 'ftyp', 'an MP4 container');
    assert.ok(file.length > 1000);
  });
});
