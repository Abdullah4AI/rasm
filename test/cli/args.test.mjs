// Bad arguments: every one must exit 2 before a browser is started, and say what to do instead.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { rasm, scratch, ROOT } from './helpers.mjs';

const FIG = join(ROOT, 'examples', 'retro-terminal');
// A browser path that cannot work: if a case got as far as launching one, the message would be about the browser.
const env = { RASM_CHROME: join(ROOT, 'no-such-browser') };

const CASES = [
  [['shot', FIG], /needs an output file.*-o out\.png/s],
  [['shot', FIG, '-o'], /-o\) needs a value/],
  [['shot', FIG, '-o', 'x.jpg'], /writes a PNG.*-o x\.png/s],
  [['shot', FIG, '-o', 'x.png', '--size', 'banana'], /--size must be WIDTHxHEIGHT.*1200x900/s],
  [['shot', FIG, '-o', 'x.png', '--dpr', 'abc'], /--dpr must be a number between 1 and 4/],
  [['shot', FIG, '-o', 'x.png', '--t', 'soon'], /--t must be a number/],
  [['shot', FIG, '-o', 'x.png', '--theem', 'dark'], /Unknown option --theem.*Did you mean --theme\?/s],
  [['shot', FIG, '-o', 'x.png', '--theme', 'purple'], /no theme "purple".*light, dark, auto/s],
  [['shot', FIG, '-o', 'x.png', '--style', 'bit'], /no style "bit".*Did you mean bits\?/s],
  [['shot', FIG, '-o', 'x.png', '--accent'], /--accent needs a value.*without it/s],
  [['shot', FIG, '-o', 'x.png', '--accent', 'zzz'], /--accent must be a colour/],
  [['shot', FIG, '-o', 'x.png', '--demo', 'maybe'], /one argument too many/],
  [['shot', FIG, '-x'], /Unknown option -x/],
  [['shot', join(ROOT, 'no-such-figure'), '-o', 'x.png'], /There is nothing at/],
  [['shot', ROOT, '-o', 'x.png'], /has no figure\.js/],
  [['sheet', FIG], /needs an output file/],
  [['sheet', FIG, '-o', 's.png', '--themes', 'purple'], /no theme "purple"/],
  [['sheet', FIG, '-o', 's.png', '--styles', 'ink,nope'], /no style "nope"/],
  [['sheet', FIG, '-o', 's.png', '--cols', '0'], /--cols must be a whole number/],
  [['video', FIG], /needs an output.*--frames/s],
  [['video', FIG, '-o', 'a.avi'], /Cannot tell the video format.*\.mp4, \.webm, \.mov or \.gif/s],
  [['video', FIG, '-o', 'a.mp4', '--format', 'webm'], /Name it a\.webm/],
  [['video', FIG, '-o', 'a.mp4', '--format', 'mkv'], /no video format "mkv"/],
  [['video', FIG, '-o', 'a.mp4', '--transparent'], /mp4 cannot hold a transparent background.*webm/s],
  [['video', FIG, '-o', 'a.gif', '--transparent'], /gif cannot hold a transparent background/],
  [['video', FIG, '-o', 'a.mp4', '--dpr', '2'], /no --dpr.*--scale/s],
  [['video', FIG, '--frames', 'f', '--size', '1080x1920', '--scale', '1.7'], /not a whole number of layout pixels.*--scale 1, 1\.5, 2, 3 or 4/s],
  [['video', FIG, '--frames', 'f', '--fps', '0'], /--fps must be a number between 1 and 120/],
  [['video', FIG, '--frames', 'f', '--loops', '1.5'], /--loops must be a whole number/],
  [['video', FIG, '--frames', 'f', '--hold', '-1'], /--hold must be a number/],
  [['new'], /new needs a folder/],
  [['new', 'a', 'b'], /one argument too many/],
  [['new', 'x', '--style', 'nope'], /no style "nope"/],
  [['serve', FIG, '--port', 'abc'], /--port must be a whole number/],
  [['verify', join(ROOT, 'no-such-figure')], /There is nothing at/],
  [['verify', '--all', join(ROOT, 'no-such-folder')], /--all needs a folder/],
  [['verify', FIG, '--styles', 'ink,nope'], /no style "nope"/],
  [['doctor', 'now'], /takes no arguments/],
];

for (const [args, expect] of CASES) {
  test(`rasm ${args.map((a) => a.replace(ROOT, '.')).join(' ')}`, (t) => {
    const r = rasm(args, { cwd: scratch(t), env });
    assert.equal(r.code, 2, r.err);
    assert.equal(r.out, '', 'nothing on stdout');
    assert.match(r.err, /^rasm: /, 'the message is the tool speaking, not a stack trace');
    assert.doesNotMatch(r.err, /unexpected error|^\s+at /m);
    assert.match(r.err, expect);
  });
}

test('video without ffmpeg says how to get it, and how to do without', (t) => {
  const r = rasm(['video', FIG, '-o', 'a.mp4'], { cwd: scratch(t), env: { ...env, RASM_FFMPEG: join(ROOT, 'no-such-ffmpeg') } });
  assert.equal(r.code, 2);
  assert.match(r.err, /ffmpeg was not found/);
  assert.match(r.err, /brew install ffmpeg/);
  assert.match(r.err, /--frames <folder>/);
});

test('a missing browser is a tool error with the way out', (t) => {
  const r = rasm(['shot', FIG, '-o', 'x.png'], { cwd: scratch(t), env });
  assert.equal(r.code, 2);
  assert.match(r.err, /^rasm: RASM_CHROME is set to ".*no-such-browser", but there is no file there\. Point it at the browser executable/);
});

test('verify -o refuses a folder that holds other files', (t) => {
  const dir = scratch(t);
  mkdirSync(join(dir, 'precious'));
  writeFileSync(join(dir, 'precious', 'notes.txt'), 'keep me');
  const r = rasm(['verify', FIG, '-o', join(dir, 'precious')], { env });
  assert.equal(r.code, 2);
  assert.match(r.err, /holds other files \(notes\.txt\)/);
  assert.ok(existsSync(join(dir, 'precious', 'notes.txt')), 'the folder was left alone');
});

test('verify --all needs at least one figure in the folder', (t) => {
  const r = rasm(['verify', '--all', scratch(t)], { env });
  assert.equal(r.code, 2);
  assert.match(r.err, /No sub-folder of .* holds a figure\.js/);
});
