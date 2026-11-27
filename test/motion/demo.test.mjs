// The scripted demo, without a browser: the step checker, the event list, the cursor's path and the camera turns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileDemo, demoOrbit } from '../../skills/rasm/engine/src/figure.js';
import { ORBIT } from '../../skills/rasm/engine/src/interact.js';

const OPT = { heroes: ['lid', 'dial'], duration: 12 };
const plan = (steps, opt = OPT) => compileDemo(steps, opt);
const kinds = (p) => p.events.map((e) => `${e.t}:${e.kind}:${e.id}`);

test('hover, click, leave: the same events a real pointer makes, in time order', () => {
  const p = plan([{ at: 2, hover: 'lid' }, { at: 2.6, click: 'lid' }, { at: 4, leave: true }]);
  assert.deepEqual(kinds(p), ['2:hover:lid', '2.6:click:lid', '4:leave:lid']);
  assert.equal(p.inside, false, 'the cursor has left');
  assert.equal(p.first, 2);
});

test('a click on a hero the cursor is not on hovers it first, at the same instant', () => {
  const p = plan([{ at: 3, click: 'dial' }]);
  assert.deepEqual(kinds(p), ['3:hover:dial', '3:click:dial']);
  assert.equal(p.inside, true);
});

test('moving from one hero to another leaves the first when the cursor sets off, not when it arrives', () => {
  const p = plan([{ at: 2, hover: 'lid' }, { at: 4, hover: 'dial' }]);
  assert.deepEqual(kinds(p), ['2:hover:lid', '3.4:leave:lid', '4:hover:dial']);
  assert.deepEqual(p.stops.map((s) => [s.id, s.dep, s.arrive]), [['lid', 1.25, 2], ['dial', 3.4, 4]]);
});

test('hold presses for `dur` and clicks on release; the click needs no second press', () => {
  const p = plan([{ at: 2, hold: 'lid', dur: 1.5 }]);
  assert.deepEqual(kinds(p), ['2:hover:lid', '2:down:lid', '3.5:up:lid', '3.5:click:lid']);
  assert.equal(p.events[3].pressed, true);
  assert.deepEqual(p.presses, [{ t0: 2, t1: 3.5, ring: true }]);
  assert.equal(p.busyUntil, 3.5);
  assert.equal(plan([{ at: 2, hold: 'lid' }]).busyUntil, 2.8, 'default hold is 0.8 s');
});

test('move to a point leaves the hero; move to a hero is a hover', () => {
  const p = plan([{ at: 2, hover: 'lid' }, { at: 3, move: [0.2, 0.8] }, { at: 4.5, move: 'dial' }]);
  assert.deepEqual(kinds(p), ['2:hover:lid', '2.4:leave:lid', '4.5:hover:dial']);
  assert.deepEqual(p.stops[1], { xy: [0.2, 0.8], dep: 2.4, arrive: 3 });
});

test('travel is squeezed, never overlapped, when steps are close together', () => {
  const p = plan([{ at: 2, click: 'lid' }, { at: 2.3, click: 'dial' }]);
  const [a, b] = p.stops;
  assert.equal(b.dep, 2.13, 'sets off when the first click is over (0.13 s)');
  assert.ok(b.dep >= a.arrive && b.arrive === 2.3);
  for (let i = 1; i < p.stops.length; i++) assert.ok(p.stops[i].dep >= p.stops[i - 1].arrive, 'stops never overlap');
});

test('the cursor glides in: the first travel is a little longer, and never starts before t = 0', () => {
  assert.equal(plan([{ at: 3, hover: 'lid' }]).stops[0].dep, 2.25);
  assert.equal(plan([{ at: 0.2, hover: 'lid' }]).stops[0].dep, 0);
});

test('turn drags from a resting point; two turns in a row carry on from where the first ended', () => {
  const p = plan([{ at: 2, hover: 'lid' }, { at: 4, turn: [-30, 8], dur: 1 }, { at: 6, turn: [10, 0] }]);
  assert.deepEqual(kinds(p), ['2:hover:lid', '3.4:leave:lid']);
  assert.equal(p.stops.length, 2, 'one stop for both drags');
  assert.deepEqual(p.stops[1].xy, [0.5, 0.86], 'the default spot, low in the frame');
  assert.deepEqual(p.stops[1].drags, [{ t0: 4, t1: 5, az: -30, el: 8 }, { t0: 6, t1: 6.9, az: 10, el: 0 }]);
  assert.deepEqual(p.turns, [{ t0: 4, t1: 5, stay: 0.7, az: -30, el: 8 }, { t0: 6, t1: 6.9, stay: 0.7, az: 10, el: 0 }]);
  assert.deepEqual(p.presses.map((q) => q.ring), [false, false], 'a drag shows no click ring');
  const q = plan([{ at: 2, move: [0.3, 0.7] }, { at: 3, turn: [20, 0] }]);
  assert.equal(q.stops.length, 1, 'a turn after a move starts where the cursor already is');
  const r = plan([{ at: 2, move: [0.3, 0.7] }, { at: 3.5, turn: [20, 0], from: [0.6, 0.6] }]);
  assert.deepEqual(r.stops.map((s) => s.xy), [[0.3, 0.7], [0.6, 0.6]], '`from` moves the cursor first');
});

test('demoOrbit: eases out, stays, eases back to exactly 0; is a pure function of t', () => {
  const turns = plan([{ at: 4, turn: [-30, 8], dur: 1, stay: 0.5 }]).turns;
  assert.deepEqual(demoOrbit(turns, 3.99), [0, 0]);
  assert.deepEqual(demoOrbit(turns, 4.5), [-15, 4]);
  assert.deepEqual(demoOrbit(turns, 5), [-30, 8]);
  assert.deepEqual(demoOrbit(turns, 5.5), [-30, 8], 'still there after `stay`');
  const mid = demoOrbit(turns, 5.95);
  assert.ok(mid[0] < 0 && mid[0] > -30, 'on the way back');
  assert.deepEqual(demoOrbit(turns, 6.4), [0, 0], 'home 0.9 s after the stay');
  assert.deepEqual(demoOrbit(turns, 99), [0, 0]);
  const again = [3.99, 4.5, 5.95].map((t) => demoOrbit(turns, t));
  assert.deepEqual(again, [[0, 0], [-15, 4], mid]);
  // overlapping turns can never push the camera past what a real drag allows
  const two = [{ t0: 1, t1: 2, stay: 5, az: 30, el: 20 }, { t0: 2, t1: 3, stay: 5, az: 30, el: 20 }];
  assert.deepEqual(demoOrbit(two, 4), [ORBIT.az, ORBIT.up]);
});

test('exit(t) takes the cursor out and lets go of the hero; it is what closes a loop the author left open', () => {
  const p = plan([{ at: 2, hover: 'lid' }]);
  assert.equal(p.inside, true);
  p.exit(9);
  assert.deepEqual(kinds(p), ['2:hover:lid', '9:leave:lid']);
  assert.deepEqual(p.stops[1], { exit: true, dep: 9, arrive: 9.55 });
  assert.equal(p.inside, false);
});

test('steps may be written in any order; the input list is not changed', () => {
  const steps = [{ at: 4, leave: true }, { at: 2.6, click: 'lid' }, { at: 2, hover: 'lid' }];
  const copy = JSON.parse(JSON.stringify(steps));
  assert.deepEqual(kinds(plan(steps)), ['2:hover:lid', '2.6:click:lid', '4:leave:lid']);
  assert.deepEqual(steps, copy);
});

test('compiling is deterministic: the same list gives the same plan', () => {
  const steps = [{ at: 2, hover: 'lid' }, { at: 2.6, hold: 'lid', dur: 1 }, { at: 5, move: [0.1, 0.9] }, { at: 5.5, turn: [12, -4] }, { at: 9, leave: true }];
  const a = plan(steps), b = plan(steps);
  for (const key of ['events', 'stops', 'presses', 'turns', 'busyUntil', 'first']) assert.deepEqual(a[key], b[key], key);
});

test('every wrong step is refused with a message that says what to write instead', () => {
  const bad = [
    [['x'], /step 1 must be an object like \{ at: 2, click: "lid" \}/],
    [[{ hover: 'lid' }], /needs a time in seconds/],
    [[{ at: -1, hover: 'lid' }], /needs a time in seconds/],
    [[{ at: '2', hover: 'lid' }], /needs a time in seconds/],
    [[{ at: 2 }], /does nothing\. Add one of: hover, click, hold, move, leave, turn/],
    [[{ at: 2, hover: 'lid', click: 'lid' }], /does hover and click at once\. Write one step for each/],
    [[{ at: 2, clik: 'lid' }], /unknown key "clik"/],
    [[{ at: 2, click: 'knob' }], /refers to hero "knob", but the heroes are: "lid", "dial"/],
    [[{ at: 2, click: 7 }], /click takes a hero id \("lid", "dial"\)/],
    [[{ at: 2, move: 'knob' }], /refers to hero "knob"/],
    [[{ at: 2, move: [2, 0.5] }], /must be \[x, y\] between 0 and 1/],
    [[{ at: 2, move: [0.5] }], /must be \[x, y\] between 0 and 1/],
    [[{ at: 2, leave: false }], /write leave: true/],
    [[{ at: 2, leave: true }], /the cursor is not in the frame at that point/],
    [[{ at: 2, turn: 30 }], /turn takes \[azimuth, elevation\] in degrees/],
    [[{ at: 2, turn: [60, 0] }], /further than a drag can go\. Azimuth is limited to -38\.\.38 degrees and elevation to -16\.\.22/],
    [[{ at: 2, turn: [0, 30] }], /further than a drag can go/],
    [[{ at: 2, turn: [10, 0], from: [3, 3] }], /from must be \[x, y\] between 0 and 1/],
    [[{ at: 2, turn: [10, 0], stay: -1 }], /stay must be zero or more seconds/],
    [[{ at: 2, click: 'lid', dur: 1 }], /dur only applies to hold and turn, not to click/],
    [[{ at: 2, hold: 'lid', dur: 0 }], /dur must be a positive number of seconds/],
    [[{ at: 2, hover: 'lid', stay: 1 }], /stay and from only apply to turn, not to hover/],
    [[{ at: 13, hover: 'lid' }], /runs past the end of the loop \(duration 12s\)\. Set duration to at least 14/],
    [[{ at: 11.5, hold: 'lid', dur: 1 }], /runs past the end of the loop/],
    [[{ at: 2, hold: 'lid', dur: 2 }, { at: 3, click: 'dial' }], /step at 3s \(click\) starts before the step before it has finished \(at 4s\)\. Move it to 4s or later/],
    [[{ at: 2, hover: 'lid' }, { at: 3, leave: true }, { at: 3.2, hover: 'lid' }], /starts before the step before it has finished \(at 3\.55s\)/],
  ];
  for (const [steps, pattern] of bad) assert.throws(() => plan(steps), pattern, JSON.stringify(steps));
  assert.throws(() => plan([{ at: 2, click: 'x' }], { heroes: [], duration: 5 }), /the heroes are: \(none: call \.hero\(\) on a part\)/);
});

test('every message starts with "rasm:" so it can be told apart from a browser error', () => {
  for (const steps of [[{ at: 2 }], [{ at: 2, click: 'nope' }], [{ at: 99, hover: 'lid' }]]) {
    assert.throws(() => plan(steps), (e) => e.message.startsWith('rasm: '));
  }
});
