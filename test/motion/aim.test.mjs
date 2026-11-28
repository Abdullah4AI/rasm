// Demo steps can aim the drawn cursor at one named part of a hero.
// A trial figure had one hero over two wheels and a crank: the cursor arrived on a wheel, was on a pedal for the
// click and back on the wheel a moment later, and nothing the author could write decided where it went.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileDemo } from '../../skills/rasm/engine/src/figure.js';
import { openSession } from '../../skills/rasm/scripts/lib/session.mjs';
import { findChrome } from '../../skills/rasm/scripts/lib/cdp.mjs';

const skip = findChrome() ? false : 'no Chromium-family browser found';
// left and right are parts of the hero "pair"; knob is its own hero; lamp answers as nothing
const heroOf = (name) => ({ left: 'pair', right: 'pair', knob: 'knob', lamp: null })[name];
const OPT = { heroes: ['pair', 'knob'], duration: 12, heroOf };
const kinds = (p) => p.events.map((e) => `${e.t}:${e.kind}:${e.id}`);
const thrown = (steps) => { try { compileDemo(steps, OPT); return null; } catch (e) { return e.message; } };

test('aim: the stop carries the part; going from one part of a hero to another moves the cursor and fires nothing', () => {
  const p = compileDemo([{ at: 2, hover: 'pair', aim: 'left' }, { at: 2.6, click: 'pair', aim: 'left' }, { at: 4, click: 'pair', aim: 'right' }, { at: 6, leave: true }], OPT);
  assert.deepEqual(kinds(p), ['2:hover:pair', '2.6:click:pair', '4:click:pair', '6:leave:pair'], 'one hover, no leave in between: it is the same hero');
  assert.deepEqual(p.stops.map((s) => [s.id || 'exit', s.aim || null]), [['pair', 'left'], ['pair', 'right'], ['exit', null]]);
  assert.ok(p.stops[1].dep >= 2.6 + 0.13 - 1e-9 && p.stops[1].arrive === 4, 'it sets off after the first click and is there for the second');
  // the same aim twice in a row is one stop; a step without aim after one with aim goes to the hero as a whole
  const q = compileDemo([{ at: 2, click: 'pair', aim: 'left' }, { at: 3, click: 'pair', aim: 'left' }, { at: 5, click: 'pair' }], OPT);
  assert.deepEqual(q.stops.map((s) => s.aim || null), ['left', null]);
});

test('aim: only on a step that goes to a hero, and only at a part of that hero', () => {
  assert.match(thrown([{ at: 1, hover: 'pair' }, { at: 2, leave: true, aim: 'left' }]), /^rasm: demo step at 2s: aim names a part of the hero the cursor goes to, so it only applies to hover, click, hold and move with a hero id, not to leave/);
  assert.match(thrown([{ at: 2, move: [0.5, 0.5], aim: 'left' }]), /not to move to a point/);
  assert.match(thrown([{ at: 2, click: 'pair', aim: 7 }]), /^rasm: demo step at 2s: aim takes the name of a part of the hero "pair", like aim: "pedal", got 7/);
  assert.match(thrown([{ at: 2, click: 'pair', aim: 'lefft' }]), /^rasm: demo step at 2s aims at "lefft", but no part has that name/);
  assert.match(thrown([{ at: 2, click: 'pair', aim: 'knob' }]), /^rasm: demo step at 2s aims at "knob", which belongs to the hero "knob", not to "pair"/);
  assert.match(thrown([{ at: 2, click: 'pair', aim: 'lamp' }]), /which is not part of a hero, not to "pair"/);
  assert.match(thrown([{ at: 2, click: 'pair', aimm: 'left' }]), /unknown key "aimm".*a step on a hero takes aim/);
});

test('aim: the drawn cursor is on the part it was sent to', { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rasm-aim-'));
  writeFileSync(join(dir, 'figure.js'), `export default { id: 'aim', style: 'spot', intro: 'none', duration: 7,
  build(k) {
    const base = k.box(6, 2.4, 0.3).name('base');
    k.cylinder(0.5, 0.5).on(base, -2.2, 0).name('left').hero('pair');
    k.cylinder(0.5, 0.5).on(base, 2.2, 0).name('right').hero('pair');
    k.box(0.5, 0.5, 0.2).on(base, 0, 0.6).name('lamp');
    k.box(0.3, 0.3, 0.3).on(base, 0, -0.7).name('post');
  },
  demo: [{ at: 1.5, hover: 'pair', aim: 'left' }, { at: 2.2, click: 'pair', aim: 'left' }, { at: 3.6, click: 'pair', aim: 'right' }, { at: 5, leave: true }],
};\n`);
  const s = await openSession(dir, { width: 600, height: 450 });
  try {
    const r = await s.load({ demo: 1, t: 0 });
    assert.ok(r.ok, r.error);
    const cursorAt = async (t) => {
      await s.seek(t);
      return s.fig(`(() => { const m = /translate\\(([-\\d.]+)px, ([-\\d.]+)px\\)/.exec(f.cursor.rasm.pointer.style.transform); return [+m[1], +m[2]]; })()`);
    };
    const boxOf = (name) => s.fig(`f.screenBox(f.named.get('${name}'))`);
    const inBox = ([x, y], b) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
    const left = await boxOf('left'), right = await boxOf('right');
    assert.ok(inBox(await cursorAt(2.2), left), 'at the first click the cursor is on the left part');
    assert.ok(inBox(await cursorAt(3.6), right), 'at the second click it is on the right part');
    const mid = await cursorAt(3.3);                       // half-way through the 0.6 s it takes to cross
    assert.ok(!inBox(mid, left) && !inBox(mid, right) && mid[0] > left[0] && mid[0] < right[2], `in between it is on its way across, got ${mid}`);
  } finally { await s.close(); rmSync(dir, { recursive: true, force: true }); }
});
