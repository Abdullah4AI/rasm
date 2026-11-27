// "How long ago was this set?": the clock a one-shot sequence runs on (a rocket that lifts off when clicked).
// Pure Node: no browser, no wall clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { States } from '../../skills/rasm/engine/src/anim.js';

test('since: Infinity until the state is set, then the seconds since the latest set', () => {
  const st = new States({ go: { mode: 'step' } });
  assert.equal(st.since('go', 3), Infinity, 'never set');
  assert.equal(st.since('no-such-state', 3), Infinity, 'a state that does not exist was never set');
  st.now = 2; st.handle().add('go', 1);
  assert.equal(st.since('go', 2), 0);
  assert.equal(st.since('go', 2.5), 0.5);
  assert.equal(st.since('go', 1), Infinity, 'asked about a time before the event: it has not happened yet');
  st.now = 4; st.handle().add('go', 1);
  assert.equal(st.since('go', 4.25), 0.25, 'the latest set counts');
  assert.equal(st.since('go', 3), 1, 'seeking back between the two sets reads the first');
});

test('since: a kick does not count as a set, a toggle and a tap do', () => {
  const st = new States({ sway: { value: 0 }, open: { value: 0 }, blink: { value: 0 } });
  st.now = 1; st.handle().kick('sway', 5);
  assert.equal(st.since('sway', 2), Infinity);
  st.now = 1.5; st.handle().toggle('open');
  assert.equal(st.since('open', 2), 0.5);
  st.now = 3; st.handle().tap('blink', 1, 0.2);          // goes to 1 at 3 and back at 3.2
  assert.ok(Math.abs(st.since('blink', 3.1) - 0.1) < 1e-9);
  assert.ok(Math.abs(st.since('blink', 3.5) - 0.3) < 1e-9, 'the return of a tap is a set too');
});

test('since: survives the folding of old events and a rewind', () => {
  const st = new States({ go: { mode: 'step' } });
  for (const t of [1, 2, 3, 4]) { st.now = t; st.handle().add('go', 1); }
  st.channel('go').fold(2);                               // the sets at 1 and 2 are baked
  assert.equal(st.since('go', 2.5), 0.5, 'the baked state remembers when it was last set');
  assert.equal(st.since('go', 4.5), 0.5);
  st.truncate(2.5);                                       // the clock went back: what was decided later is forgotten
  assert.equal(st.since('go', 5), 3);
});
