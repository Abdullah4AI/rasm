// What `rasm verify` tells the author about a figure that fails: the line must be a line of THEIR file, a figure
// that did not load must be named, and a partial run must not be stamped as a full one.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rasm, scratch, noBrowser } from './helpers.mjs';
import { lineIn, formatReport } from '../../skills/rasm/scripts/lib/verify.mjs';

test('lineIn: only a line of the figure\'s own file counts, never the engine\'s figure.js', () => {
  const origin = 'http://127.0.0.1:53211';
  const engineOnly = ['Error: rasm: figure has an unknown field "colour".\n    at figure (http://127.0.0.1:53211/__rasm/src/figure.js:98:11)\n    at new Figure (http://127.0.0.1:53211/__rasm/src/figure.js:140:35)\n    at mount (http://127.0.0.1:53211/__rasm/src/figure.js:1290:10)\n    at http://127.0.0.1:53211/__harness/index.html:63:18'];
  assert.equal(lineIn(engineOnly, 'figure.js', origin), null, 'an error thrown by the engine\'s check has no place in the author\'s file');
  const through = ['Error: rasm: f.hover() needs the id of a hero\n    at Figure.heroKey (http://127.0.0.1:53211/__rasm/src/figure.js:839:30)\n    at Object.hover (http://127.0.0.1:53211/__rasm/src/figure.js:704:60)\n    at Object.update (http://127.0.0.1:53211/figure.js:11:49)\n    at Figure.frame (http://127.0.0.1:53211/__rasm/src/figure.js:712:17)'];
  assert.equal(lineIn(through, 'figure.js', origin), 11, 'the first frame in the author\'s file, though engine frames come first');
  assert.equal(lineIn(['Uncaught TypeError: k.ball is not a function (127.0.0.1:53211/figure.js:18)'], 'figure.js', origin), 18, 'the browser driver\'s form for an uncaught error');
  assert.equal(lineIn(['Uncaught Error: rasm: bad (src/figure.js:28)'], 'figure.js', origin), null);
  assert.equal(lineIn(['    at build (http://127.0.0.1:53211/lamp.js:7:3)'], 'lamp.js', origin), 7, 'a figure module with another name');
  assert.equal(lineIn(engineOnly, 'figure.js'), null, 'also without the address');
  assert.equal(lineIn(through, 'figure.js'), 11);
});

test('formatReport: a figure that did not load is named by its folder, and a partial pass says what it left out', () => {
  const base = { result: 'fail', counts: { pass: 8, warn: 0, fail: 1, skip: 0 }, checks: [], seconds: 0.4, dir: null, sheet: null };
  assert.match(formatReport({ ...base, figure: null, name: 'e-unknown-field' }), /^rasm verify {2}e-unknown-field \(did not load\) {3}FAIL/);
  assert.match(formatReport({ ...base, figure: 'desk-lamp', name: 'lamp' }), /^rasm verify {2}desk-lamp {3}FAIL/);
  const partial = formatReport({ ...base, result: 'pass', figure: 'desk-lamp', partial: ['--styles ink: 8 of 9 styles were not looked at (spot, bits)'] });
  assert.match(partial, /A partial run: this pass is not a full verification\.\n {2}--styles ink: 8 of 9 styles were not looked at/);
  assert.match(partial, /Run `rasm verify` without that option before you call the figure done\./);
  assert.doesNotMatch(formatReport({ ...base, result: 'pass', figure: 'desk-lamp', partial: [] }), /partial run/i);
});

describe('verify, in the browser', { skip: noBrowser }, () => {
  const figure = (dir, name, source) => { mkdirSync(join(dir, name)); writeFileSync(join(dir, name, 'figure.js'), source); };
  const HEAD = `export default {\n  id: 'lamp',\n  style: 'spot',\n`;
  const BUILD = `  build(k) {\n    const body = k.box(3, 2, 1, { r: 0.2 }).name('body');\n    const knob = k.cylinder(0.5, 0.6).on(body, 0.6, 0).name('knob').hero();\n    return { knob };\n  },\n`;

  test('an error thrown by the engine\'s check of the definition gets no "Where: figure.js line N" of the engine', (t) => {
    const dir = scratch(t);
    figure(dir, 'e-unknown-field', `${HEAD}  colour: '#f00',\n${BUILD}};\n`);
    figure(dir, 'u-no-id', `${HEAD}${BUILD}  update(f) {\n    f.refs.knob.offset(0, 0, 0.05 * f.hover());\n  },\n};\n`);
    const r = rasm(['verify', 'e-unknown-field', 'u-no-id', '--quick'], { cwd: dir });
    assert.equal(r.code, 1, r.out + r.err);
    const [first, second] = r.out.split(/\n(?=rasm verify {2})/);
    assert.match(first, /^rasm verify {2}e-unknown-field \(did not load\) {3}FAIL/, 'the folder is in the header');
    assert.match(first, /rasm: figure has an unknown field "colour"/);
    assert.doesNotMatch(first, /Where:/, 'the file is ten lines long; the old report said "Where: figure.js line 28", a line of the engine');
    assert.match(second, /^rasm verify {2}lamp {3}FAIL/);
    assert.match(second, /rasm: f\.hover\(\) needs the id of a hero/);
    assert.match(second, /Where: figure\.js line 10\./, 'the call is on line 10 of the author\'s file (the engine line that threw is 800 lines further down)');
  });

  test('no hero, and update() asks about one: the report names the cause once, not the error it led to', (t) => {
    const dir = scratch(t);
    figure(dir, 'no-hero', `${HEAD}${BUILD.replace(".name('knob').hero()", ".name('knob')")}  update(f) {\n    f.refs.knob.offset(0, 0, 0.05 * f.hover('knob'));\n  },\n};\n`);
    const r = rasm(['verify', 'no-hero', '--quick'], { cwd: dir });
    assert.equal(r.code, 1, r.out + r.err);
    assert.match(r.out, /FAIL {2}No hero part {3}\(structure\.hero\)/);
    assert.match(r.out, /rasm: f\.hover\("knob"\): there is no hero "knob".*Heroes of this figure: none \(call \.hero\(\) on a part in build\(k\)\)/);
    assert.match(r.out, /Fix: Call \.hero\(\) on that part/);
    assert.match(r.out, / 1 failures/);
    assert.doesNotMatch(r.out, /structure\.update/);
  });

  test('a run with --styles is stamped as partial, and a full run is not', (t) => {
    const dir = scratch(t);
    assert.equal(rasm(['new', 'fig'], { cwd: dir }).code, 0);
    const some = rasm(['verify', 'fig', '--quick', '--styles', 'ink'], { cwd: dir });
    assert.equal(some.code, 0, some.out + some.err);
    assert.match(some.out, /A partial run: this pass is not a full verification\./);
    assert.match(some.out, /--styles ink: 8 of 9 styles were not looked at \(spot, bits, duo, tint, block, xray, dots, sketch\)/);
    const stamp = JSON.parse(readFileSync(join(dir, 'fig', 'rasm.verify.json'), 'utf8'));
    assert.equal(stamp.result, 'pass');
    assert.equal(stamp.partial.length, 2, 'both --quick and --styles are recorded');
    assert.match(stamp.partial[0], /^--quick: the interaction stage/);
    assert.match(stamp.partial[1], /^--styles ink: 8 of 9 styles were not looked at/);
    const all = rasm(['verify', 'fig', '--styles', 'all'], { cwd: dir });
    assert.equal(all.code, 0, all.out + all.err);
    assert.doesNotMatch(all.out, /partial run/i);
    assert.ok(!('partial' in JSON.parse(readFileSync(join(dir, 'fig', 'rasm.verify.json'), 'utf8'))), 'the stamp of a full run keeps its shape');
  });
});
