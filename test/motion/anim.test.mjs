// anim.js is pure, so everything here runs in plain Node: no browser, no clock, no sleeps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EASE, cubicBezier, ramp, pulse, springStep, Channel, States, introPose, INTRO_TYPES, clamp, lerp } from '../../skills/rasm/engine/src/anim.js';

/** Seeded PRNG, so "random" inputs are the same on every run. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Reference: integrate x'' = -k (x - target) - c x' with classic RK4 in small steps. */
function rk4(x, v, target, k, c, T, h = 1 / 4000) {
  const acc = (px, pv) => -k * (px - target) - c * pv;
  const n = Math.max(1, Math.ceil(T / h));
  const dt = T / n;
  for (let i = 0; i < n; i++) {
    const k1x = v, k1v = acc(x, v);
    const k2x = v + 0.5 * dt * k1v, k2v = acc(x + 0.5 * dt * k1x, v + 0.5 * dt * k1v);
    const k3x = v + 0.5 * dt * k2v, k3v = acc(x + 0.5 * dt * k2x, v + 0.5 * dt * k2v);
    const k4x = v + dt * k3v, k4v = acc(x + dt * k3x, v + dt * k3v);
    x += (dt / 6) * (k1x + 2 * k2x + 2 * k3x + k4x);
    v += (dt / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);
  }
  return [x, v];
}

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: got ${a}, expected ${b} (tolerance ${tol})`);

// ---------------------------------------------------------------- easing

test('every EASE maps 0 to 0 and 1 to 1 exactly', () => {
  for (const [name, f] of Object.entries(EASE)) {
    assert.equal(f(0), 0, `${name}(0)`);
    assert.equal(f(1), 1, `${name}(1)`);
  }
});

test('every EASE is finite on [0, 1] and never produces NaN', () => {
  for (const [name, f] of Object.entries(EASE)) {
    for (let i = 0; i <= 200; i++) assert.ok(Number.isFinite(f(i / 200)), `${name}(${i / 200})`);
  }
});

test('monotone eases never go backwards', () => {
  for (const name of ['linear', 'inQuad', 'outQuad', 'inOutQuad', 'inCubic', 'outCubic', 'inOutCubic', 'outQuart', 'outExpo', 'soft']) {
    let prev = -Infinity;
    for (let i = 0; i <= 500; i++) { const y = EASE[name](i / 500); assert.ok(y >= prev - 1e-12, `${name} at ${i / 500}`); prev = y; }
  }
});

test('cubicBezier matches the values a browser computes for the CSS keywords', () => {
  // Read from Chrome 5 digits deep (Web Animations: opacity 0 -> 1 with the easing, paused, currentTime set to x).
  const known = [
    // ease = cubic-bezier(0.25, 0.1, 0.25, 1)
    [0.25, 0.1, 0.25, 1, 0.25, 0.40851], [0.25, 0.1, 0.25, 1, 0.5, 0.80240], [0.25, 0.1, 0.25, 1, 0.75, 0.96046],
    // ease-in = cubic-bezier(0.42, 0, 1, 1)
    [0.42, 0, 1, 1, 0.25, 0.09346], [0.42, 0, 1, 1, 0.5, 0.31536], [0.42, 0, 1, 1, 0.75, 0.62186],
    // ease-out = cubic-bezier(0, 0, 0.58, 1)
    [0, 0, 0.58, 1, 0.25, 0.37814], [0, 0, 0.58, 1, 0.5, 0.68464], [0, 0, 0.58, 1, 0.75, 0.90653],
    // ease-in-out = cubic-bezier(0.42, 0, 0.58, 1)
    [0.42, 0, 0.58, 1, 0.25, 0.12916], [0.42, 0, 0.58, 1, 0.5, 0.5], [0.42, 0, 0.58, 1, 0.75, 0.87084],
    // the house curve, EASE.soft
    [0.32, 0.72, 0, 1, 0.25, 0.77913], [0.32, 0.72, 0, 1, 0.5, 0.95481], [0.32, 0.72, 0, 1, 0.75, 0.99235],
  ];
  for (const [x1, y1, x2, y2, x, y] of known) near(cubicBezier(x1, y1, x2, y2, x), y, 2e-5, `cubic-bezier(${x1}, ${y1}, ${x2}, ${y2}) at ${x}`);
  near(EASE.soft(0.5), 0.95481, 2e-5, 'EASE.soft is cubic-bezier(0.32, 0.72, 0, 1)');
});

test('cubicBezier: linear control points give the identity, ends are exact, symmetric curves are symmetric', () => {
  for (let i = 0; i <= 100; i++) near(cubicBezier(1 / 3, 1 / 3, 2 / 3, 2 / 3, i / 100), i / 100, 1e-7, 'identity');
  assert.equal(cubicBezier(0.3, 2, 0.1, -1, 0), 0);
  assert.equal(cubicBezier(0.3, 2, 0.1, -1, 1), 1);
  assert.equal(cubicBezier(0.3, 2, 0.1, -1, -5), 0);
  assert.equal(cubicBezier(0.3, 2, 0.1, -1, 5), 1);
  for (let i = 0; i <= 50; i++) {
    const x = i / 50;
    near(cubicBezier(0.42, 0, 0.58, 1, x) + cubicBezier(0.42, 0, 0.58, 1, 1 - x), 1, 1e-6, `symmetry at ${x}`);
  }
});

test('cubicBezier solves x to 1e-7 even where the curve is steep or flat', () => {
  const rnd = mulberry32(11);
  for (let n = 0; n < 300; n++) {
    const x1 = rnd(), y1 = rnd() * 3 - 1, x2 = rnd(), y2 = rnd() * 3 - 1, x = rnd();
    // independent reference: 60 rounds of bisection on the x polynomial
    const bx = (u) => 3 * (1 - u) * (1 - u) * u * x1 + 3 * (1 - u) * u * u * x2 + u * u * u;
    const by = (u) => 3 * (1 - u) * (1 - u) * u * y1 + 3 * (1 - u) * u * u * y2 + u * u * u;
    let lo = 0, hi = 1;
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (bx(m) < x) lo = m; else hi = m; }
    near(cubicBezier(x1, y1, x2, y2, x), by((lo + hi) / 2), 2e-6, `cubic-bezier(${x1}, ${y1}, ${x2}, ${y2}) at ${x}`);
  }
});

// ---------------------------------------------------------------- ramp, pulse

test('ramp: 0 before, 1 after, eased between, accepts a function', () => {
  assert.equal(ramp(0.9, 1, 2), 0);
  assert.equal(ramp(1, 1, 2), 0);
  assert.equal(ramp(2, 1, 2), 1);
  assert.equal(ramp(7, 1, 2), 1);
  assert.equal(ramp(1.5, 1, 2, 'linear'), 0.5);
  assert.equal(ramp(1.5, 1, 2, (x) => x * x), 0.25);
  assert.equal(ramp(-Infinity, 1, 2), 0);
  assert.equal(ramp(Infinity, 1, 2), 1);
});

test('ramp: t0 === t1 is a step that is on from t0, and a reversed window behaves the same', () => {
  assert.equal(ramp(0.999, 1, 1), 0);
  assert.equal(ramp(1, 1, 1), 1);
  assert.equal(ramp(1.001, 1, 1), 1);
  assert.equal(ramp(1.5, 2, 1), 0);   // t1 < t0: a step at t0
  assert.equal(ramp(2, 2, 1), 1);
  assert.ok(!Number.isNaN(ramp(1, 1, 1, 'outBack')));
});

test('ramp: an unknown ease name is an error that lists the names', () => {
  assert.throws(() => ramp(0.5, 0, 1, 'bouncy'), /no ease "bouncy".*linear/s);
});

test('pulse: rises, holds, falls; degenerate windows are steps', () => {
  assert.equal(pulse(0, 1, 2, 3, 4), 0);
  assert.equal(pulse(2.5, 1, 2, 3, 4), 1);
  assert.equal(pulse(4, 1, 2, 3, 4), 0);
  assert.equal(pulse(9, 1, 2, 3, 4), 0);
  assert.equal(pulse(1.5, 1, 2, 3, 4, 'linear'), 0.5);
  assert.equal(pulse(3.5, 1, 2, 3, 4, 'linear'), 0.5);
  // square pulse: on in [1, 3)
  assert.equal(pulse(0.99, 1, 1, 3, 3), 0);
  assert.equal(pulse(1, 1, 1, 3, 3), 1);
  assert.equal(pulse(2.99, 1, 1, 3, 3), 1);
  assert.equal(pulse(3, 1, 1, 3, 3), 0);
  // everything at one instant: never on
  assert.equal(pulse(1, 1, 1, 1, 1), 0);
  assert.equal(pulse(0.5, 1, 1, 1, 1), 0);
  assert.equal(pulse(1.5, 1, 1, 1, 1), 0);
});

test('clamp and lerp', () => {
  assert.equal(clamp(-1), 0); assert.equal(clamp(2), 1); assert.equal(clamp(0.3), 0.3); assert.equal(clamp(5, 2, 4), 4);
  assert.equal(lerp(2, 4, 0.5), 3); assert.equal(lerp(2, 4, 0), 2); assert.equal(lerp(2, 4, 1), 4);
});

// ---------------------------------------------------------------- springs

test('springStep: closed form equals RK4 for 400 seeded springs in every damping regime', () => {
  const rnd = mulberry32(2026);
  const regimes = { under: 0, critical: 0, over: 0 };
  for (let n = 0; n < 400; n++) {
    const k = 5 + rnd() * 900;
    const w0 = Math.sqrt(k);
    const pick = n % 4;
    // zeta: under-damped, exactly critical, a hair either side of critical, over-damped
    const zeta = pick === 0 ? 0.02 + rnd() * 0.95 : pick === 1 ? 1 : pick === 2 ? 1 + (rnd() - 0.5) * 4e-6 : 1.02 + rnd() * 4;
    const c = 2 * zeta * w0;
    regimes[zeta < 1 - 1e-6 ? 'under' : zeta <= 1 + 1e-6 ? 'critical' : 'over']++;
    const x0 = rnd() * 4 - 2, v0 = rnd() * 20 - 10, target = rnd() * 4 - 2;
    const T = 0.02 + rnd() * 1.5;
    const [x, v] = springStep(x0, v0, target, k, c, T);
    const [rx, rv] = rk4(x0, v0, target, k, c, T);
    near(x, rx, 2e-6, `x for k=${k} c=${c} zeta=${zeta} T=${T}`);
    near(v, rv, 2e-4, `v for k=${k} c=${c} zeta=${zeta} T=${T}`);
  }
  assert.ok(regimes.under > 50 && regimes.critical > 50 && regimes.over > 50, JSON.stringify(regimes));
});

test('springStep: stepping in pieces equals one step (so the frame rate cannot change the motion)', () => {
  const rnd = mulberry32(7);
  for (let n = 0; n < 200; n++) {
    const k = 10 + rnd() * 600, c = rnd() * 2.6 * 2 * Math.sqrt(k);
    const x0 = rnd() * 2 - 1, v0 = rnd() * 10 - 5, target = rnd();
    const T = 0.1 + rnd();
    const whole = springStep(x0, v0, target, k, c, T);
    let s = [x0, v0];
    const cuts = 1 + Math.floor(rnd() * 30);
    for (let i = 0; i < cuts; i++) s = springStep(s[0], s[1], target, k, c, T / cuts);
    near(s[0], whole[0], 1e-9, 'x'); near(s[1], whole[1], 1e-7, 'v');
  }
});

test('springStep: dt <= 0 changes nothing, no damping keeps the energy, a long time lands on the target', () => {
  assert.deepEqual(springStep(0.3, 2, 1, 170, 20, 0), [0.3, 2]);
  assert.deepEqual(springStep(0.3, 2, 1, 170, 20, -1), [0.3, 2]);
  const [x, v] = springStep(1, 0, 0, 100, 0, 0.37);
  near(0.5 * v * v + 0.5 * 100 * x * x, 50, 1e-9, 'energy');
  const [xe, ve] = springStep(0, 0, 1, 170, 20, 30);
  near(xe, 1, 1e-12, 'settled x'); near(ve, 0, 1e-12, 'settled v');
});

test('Channel (spring): a mid-flight retarget and a kick match RK4 run piece by piece', () => {
  const rnd = mulberry32(99);
  for (let n = 0; n < 60; n++) {
    const k = 40 + rnd() * 500, c = rnd() * 3 * Math.sqrt(k), value = rnd();
    const ch = new Channel({ value, k, c });
    const t1 = rnd(), t2 = t1 + 0.03 + rnd() * 0.3, t3 = t2 + 0.03 + rnd() * 0.3;   // retarget long before the spring settles
    const a = rnd() * 2, b = rnd() * 2 - 1, kick = rnd() * 8 - 4;
    ch.push(t1, { to: a }); ch.push(t2, { to: b }); ch.push(t3, { kick });
    const t = t3 + rnd() * 0.6;
    let s = rk4(value, 0, a, k, c, t2 - t1);
    s = rk4(s[0], s[1], b, k, c, t3 - t2);
    s = rk4(s[0], s[1] + kick, b, k, c, t - t3);
    const [x, v] = ch.sample(t);
    near(x, s[0], 5e-6, 'x'); near(v, s[1], 5e-4, 'v');
    assert.equal(ch.value(t1 - 0.01), value, 'before the first event the value is the initial one');
    assert.equal(ch.targetAt(t), b);
  }
});

// ---------------------------------------------------------------- channels are pure functions of the event list

function randomChannel(rnd, mode) {
  const ch = new Channel({ value: rnd(), k: 60 + rnd() * 400, c: 4 + rnd() * 40, mode, dur: 0.1 + rnd() * 0.6, ease: 'inOutCubic' });
  const events = [];
  const n = 3 + Math.floor(rnd() * 14);
  const used = new Set();
  for (let i = 0; i < n; i++) {
    let t; do { t = Math.round(rnd() * 800) / 100; } while (used.has(t));   // distinct times
    used.add(t);
    events.push([t, rnd() < 0.75 ? { to: Math.round(rnd() * 30) / 10 } : { kick: rnd() * 6 - 3 }]);
  }
  return { ch, events };
}

for (const mode of ['spring', 'tween', 'step']) {
  test(`Channel (${mode}): sampling times in any order gives identical values`, () => {
    const rnd = mulberry32(mode.length * 31);
    for (let n = 0; n < 40; n++) {
      const { ch, events } = randomChannel(rnd, mode);
      for (const [t, e] of events) ch.push(t, e);
      const times = Array.from({ length: 60 }, () => rnd() * 10 - 0.5);
      const forward = [...times].sort((a, b) => a - b).map((t) => [t, ch.sample(t)]);
      const want = new Map(forward.map(([t, s]) => [t, s]));
      for (const t of [...times].reverse()) assert.deepEqual(ch.sample(t), want.get(t), `backwards at t=${t}`);
      for (let i = 0; i < 60; i++) { const t = times[Math.floor(rnd() * times.length)]; assert.deepEqual(ch.sample(t), want.get(t), `shuffled at t=${t}`); }
    }
  });

  test(`Channel (${mode}): pushing events out of order equals pushing them in order`, () => {
    const rnd = mulberry32(mode.length * 77);
    for (let n = 0; n < 40; n++) {
      const { ch, events } = randomChannel(rnd, mode);
      const twin = new Channel({ value: ch.initial, k: ch.k, c: ch.c, mode: ch.mode, dur: ch.dur, ease: ch.ease });
      const shuffled = [...events];
      for (let i = shuffled.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }
      for (const [t, e] of [...events].sort((a, b) => a[0] - b[0])) ch.push(t, e);
      for (const [t, e] of shuffled) twin.push(t, e);
      for (let i = 0; i < 80; i++) { const t = rnd() * 10 - 0.5; assert.deepEqual(twin.sample(t), ch.sample(t), `t=${t}`); }
    }
  });

  test(`Channel (${mode}): fold() leaves every value after the fold point unchanged`, () => {
    const rnd = mulberry32(mode.length * 131);
    for (let n = 0; n < 40; n++) {
      const { ch, events } = randomChannel(rnd, mode);
      for (const [t, e] of events) ch.push(t, e);
      const count = 1 + Math.floor(rnd() * (events.length - 1));
      const cut = [...events].map(([t]) => t).sort((a, b) => a - b)[count - 1];
      const times = Array.from({ length: 50 }, () => cut + rnd() * (10 - cut));
      times.push(cut);
      const before = times.map((t) => ch.sample(t));
      const targets = times.map((t) => ch.targetAt(t));
      ch.fold(count);
      assert.ok(ch.events.length <= events.length - count, 'the folded events are gone');
      times.forEach((t, i) => {
        assert.deepEqual(ch.sample(t), before[i], `value at t=${t} (fold at ${cut})`);
        assert.equal(ch.targetAt(t), targets[i], `target at t=${t}`);
      });
      // folding twice, and pushing after a fold, still agree with an unfolded twin
      const twin = new Channel({ value: ch.initial, k: ch.k, c: ch.c, mode: ch.mode, dur: ch.dur, ease: ch.ease });
      for (const [t, e] of events) twin.push(t, e);
      const late = 10 + rnd();
      ch.push(late, { to: 2 }); twin.push(late, { to: 2 });
      ch.fold(ch.events.length);
      for (const t of [late, late + 0.1, late + 0.5, late + 3]) {
        const a = ch.sample(t), b = twin.sample(t);
        near(a[0], b[0], 1e-12, `after second fold, t=${t}`); near(a[1], b[1], 1e-10, `velocity after second fold, t=${t}`);
      }
    }
  });
}

test('Channel: events at the same instant are folded together (a kick is not applied twice)', () => {
  const ch = new Channel({ k: 120, c: 9 });
  ch.push(1, { to: 1 }); ch.push(2, { kick: 3 }); ch.push(2, { kick: -1 }); ch.push(2, { to: 0.4 }); ch.push(3, { to: 0 });
  const want = [2, 2.2, 3, 3.5, 6].map((t) => ch.sample(t));
  ch.fold(2);   // the second event shares its time with two others: all three must go
  assert.equal(ch.events.length, 1);
  [2, 2.2, 3, 3.5, 6].forEach((t, i) => assert.deepEqual(ch.sample(t), want[i], `t=${t}`));
});

test('Channel: more than 256 live events are compacted without changing the present', () => {
  const rnd = mulberry32(5);
  const st = new States({ a: { value: 0, k: 200, c: 12 } });
  const twin = new Channel({ value: 0, k: 200, c: 12 });
  const s = st.handle();
  let t = 0;
  for (let i = 0; i < 2000; i++) {
    t += 0.01 + rnd() * 0.2;
    st.now = t;
    const to = Math.round(rnd() * 10) / 10;
    s.set('a', to); twin.push(t, { to });
    st.compact(t);
    assert.ok(st.channel('a').events.length <= 256, `event list stays bounded (${st.channel('a').events.length})`);
  }
  assert.equal(twin.events.length, 2000);
  for (const dt of [0, 0.05, 0.3, 2]) {
    const a = st.channel('a').sample(t + dt), b = twin.sample(t + dt);
    near(a[0], b[0], 1e-9, `value at now+${dt}`); near(a[1], b[1], 1e-7, `velocity at now+${dt}`);
  }
});

test('Channel (tween): eases from wherever it is, a kick does not restart it, zero duration jumps', () => {
  const ch = new Channel({ value: 0, mode: 'tween', dur: 1, ease: 'linear' });
  ch.push(1, { to: 10 });
  assert.equal(ch.value(0.5), 0);
  assert.equal(ch.value(1), 0);
  assert.equal(ch.value(1.5), 5);
  assert.equal(ch.value(2), 10);
  assert.equal(ch.value(9), 10);
  ch.push(1.5, { to: 0 });          // interrupt half-way: start from 5
  assert.equal(ch.value(1.5), 5);
  assert.equal(ch.value(2), 2.5);
  assert.equal(ch.value(2.5), 0);
  ch.push(1.75, { kick: 4 });       // kicks mean nothing to a tween and must not restart it
  assert.equal(ch.value(2), 2.5);
  const jump = new Channel({ value: 1, mode: 'tween', dur: 0 });
  jump.push(2, { to: 3 });
  assert.equal(jump.value(1.999), 1); assert.equal(jump.value(2), 3);
});

test('Channel (step): jumps at the event time and holds', () => {
  const ch = new Channel({ value: 2, mode: 'step' });
  ch.push(1, { to: 5 }); ch.push(3, { to: 7 });
  assert.equal(ch.value(0), 2); assert.equal(ch.value(0.999), 2); assert.equal(ch.value(1), 5); assert.equal(ch.value(2.9), 5); assert.equal(ch.value(3), 7);
});

test('Channel: truncate(t) forgets what was started after t but keeps a release that was scheduled before it', () => {
  const st = new States({});
  const s = st.handle();
  st.now = 1; s.tap('press', 1, 0.2);            // release scheduled for 1.2, decided at 1
  st.now = 2; s.set('open', 1);
  st.now = 3; s.tap('press', 1, 0.2);
  st.truncate(1.1);                               // the clock went back to 1.1
  assert.equal(st.channel('press').targetAt(1.1), 1, 'still pressed at 1.1');
  assert.equal(st.channel('press').targetAt(1.3), 0, 'the release at 1.2 survived');
  assert.equal(st.channel('press').targetAt(3.1), 0, 'the later tap is gone');
  assert.equal(st.channel('open').targetAt(5), 0, 'the later set is gone');
});

test('Channel: bad settings are errors that say what to write instead', () => {
  assert.throws(() => new Channel({ k: 0 }), /stiffness k must be a positive number/);
  assert.throws(() => new Channel({ c: -1 }), /damping c must be zero or more/);
  assert.throws(() => new Channel({ mode: 'bounce' }), /no state mode "bounce".*spring, tween, step/s);
  assert.throws(() => new Channel({ mode: 'tween', ease: 'nope' }), /no ease "nope"/);
  assert.throws(() => new Channel({ value: NaN }), /value must be a finite number/);
  const ch = new Channel();
  assert.throws(() => ch.push(NaN, { to: 1 }), /finite time/);
  assert.throws(() => ch.push(1, { to: 'open' }), /must be a finite number/);
});

// ---------------------------------------------------------------- states

test('States: handle methods write events at states.now, values() is a snapshot, unknown names read 0', () => {
  const st = new States({ lid: { value: 0, k: 170, c: 26 }, count: { mode: 'step' }, fade: { mode: 'tween', dur: 1, ease: 'linear' }, plain: 3 });
  const s = st.handle();
  st.now = 1;
  s.set('lid', 1); s.add('count', 2); s.toggle('fade');
  assert.equal(s.t, 1);
  assert.equal(s.target('lid'), 1); assert.equal(s.target('count'), 2); assert.equal(s.target('fade'), 1);
  st.now = 1.5;
  assert.equal(s.get('fade'), 0.5);
  s.toggle('fade');
  assert.equal(s.target('fade'), 0);
  const v = st.values(1.25);
  assert.equal(v.count, 2); assert.equal(v.fade, 0.25); assert.equal(v.plain, 3);
  assert.ok(v.lid > 0 && v.lid < 1);
  assert.equal(v.nothing, 0, 'unknown names read as 0');
  assert.equal(st.values(0.5).lid, 0, 'before the event');
  st.reset();
  assert.equal(st.values(9).lid, 0); assert.equal(st.values(9).plain, 3);
});

test('States.values(t, home): home = 1 gives exactly the initial values (the loop point)', () => {
  const st = new States({ a: { value: 0.25 }, n: { value: 2, mode: 'step' } });
  const s = st.handle();
  st.now = 1; s.set('a', 1); s.add('n', 3);
  const live = st.values(4);
  near(live.a, 1, 1e-6, 'settled'); assert.equal(live.n, 5);
  const half = st.values(4, 0.5);
  near(half.a, 0.625, 1e-6, 'half-way home'); assert.equal(half.n, 2, 'a step state goes home at the half-way point');
  assert.equal(st.values(4, 0.49).n, 5);
  const home = st.values(4, 1);
  assert.equal(home.a, 0.25); assert.equal(home.n, 2);
});

test('States: a state definition with a typo is an error', () => {
  assert.throws(() => new States({ lid: { vale: 1 } }), /state "lid" has an unknown setting "vale"/);
  assert.throws(() => new States({ lid: 'open' }), /state "lid" must be a number or/);
});

// ---------------------------------------------------------------- intros

const REC = { delay: 0.4, dur: 0.6, from: [0, 0, 1], dist: 2 };
const TYPES = INTRO_TYPES.filter((t) => t !== 'none');

test('introPose: nothing shows before the delay, and the pose is exactly the rest pose from delay + dur on', () => {
  const rest = { dx: 0, dy: 0, dz: 0, scale: 1, opacity: 1, reveal: 1, fill: 1, solid: 1 };
  for (const type of TYPES) {
    const rec = { ...REC, type };
    for (const t of [-1, 0, 0.2, 0.3999]) {
      const p = introPose(t, rec);
      assert.ok(p.opacity === 0 || p.reveal === 0, `${type} is invisible at t=${t}`);
      assert.equal(p.fill, 0, `${type} has no fill at t=${t}`);
    }
    for (const t of [1, 1.0001, 5, Infinity]) assert.deepEqual(introPose(t, rec), rest, `${type} at t=${t}`);
  }
  assert.deepEqual(introPose(0, { ...REC, type: 'none' }), rest);
  assert.deepEqual(introPose(-3, { type: 'none' }), rest);
});

test('introPose: the faces never arrive before the lines', () => {
  for (const type of TYPES) {
    const rec = { ...REC, type };
    for (let i = 0; i <= 200; i++) {
      const t = 0.3 + (i / 200) * 0.9;
      const p = introPose(t, rec);
      const lines = p.opacity * p.reveal;
      assert.ok(p.fill <= lines + 1e-9, `${type} at t=${t.toFixed(3)}: fill ${p.fill} is ahead of the lines ${lines}`);
    }
  }
});

test('introPose: every number is finite and in range all the way through', () => {
  for (const type of TYPES) {
    const rec = { ...REC, type };
    for (let i = 0; i <= 300; i++) {
      const p = introPose(0.3 + (i / 300) * 0.9, rec);
      for (const [key, v] of Object.entries(p)) assert.ok(Number.isFinite(v), `${type}.${key}`);
      assert.ok(p.opacity >= 0 && p.opacity <= 1 && p.reveal >= 0 && p.reveal <= 1 && p.fill >= 0 && p.fill <= 1, `${type} ranges`);
      assert.ok(p.scale > 0, `${type} scale`);
    }
  }
});

test('introPose: assemble travels along `from`, never overshoots through the part it lands on, and ends at rest', () => {
  const rec = { ...REC, type: 'assemble', from: [0, 0, 1], dist: 2 };
  let prev = Infinity;
  for (let i = 0; i <= 200; i++) {
    const p = introPose(0.4 + (i / 200) * 0.6, rec);
    assert.ok(p.dz >= -1e-12, `never below the rest position (dz=${p.dz})`);
    assert.ok(p.dz <= prev + 1e-12, 'only ever moves towards rest');
    assert.equal(p.dx, 0); assert.equal(p.dy, 0);
    prev = p.dz;
  }
  near(introPose(0.4, rec).dz, 2, 1e-12, 'starts a full `dist` away');
  const side = introPose(0.4, { ...rec, from: [1, 0, 0] });
  near(side.dx, 2, 1e-12, 'from the side'); assert.equal(side.dz, 0);
});

test('introPose: a zero duration is a cut, not a division by zero', () => {
  for (const type of TYPES) {
    const rec = { type, delay: 0.5, dur: 0, from: [0, 0, 1], dist: 1 };
    const before = introPose(0.49, rec), after = introPose(0.5, rec);
    for (const v of [...Object.values(before), ...Object.values(after)]) assert.ok(Number.isFinite(v), `${type} finite`);
    assert.deepEqual(after, { dx: 0, dy: 0, dz: 0, scale: 1, opacity: 1, reveal: 1, fill: 1, solid: 1 }, type);
  }
});

test('introPose: moving intros turn solid only once their lines are half in; drawn intros are solid from the start', () => {
  for (const type of ['assemble', 'pop', 'rise']) {
    const rec = { ...REC, type };
    assert.equal(introPose(0.1, rec).solid, 0, `${type} before its delay`);
    let was = 0;
    for (let i = 0; i <= 300; i++) {
      const p = introPose(0.4 + (i / 300) * 0.6, rec);
      assert.equal(p.solid, p.opacity >= 0.5 ? 1 : 0, `${type}: solid follows the lines`);
      if (!p.solid) assert.equal(p.fill, 0, `${type}: no colour while see-through`);
      assert.ok(p.solid >= was, `${type}: never turns see-through again`);
      was = p.solid;
    }
  }
  for (const type of ['trace', 'wipe', 'fade']) for (const t of [-1, 0, 0.5, 0.9, 2]) assert.equal(introPose(t, { ...REC, type }).solid, 1, `${type} at t=${t}`);
});

test('introPose: an unknown type is an error that lists the types', () => {
  assert.throws(() => introPose(0.5, { type: 'spin', delay: 0, dur: 1 }), /no intro "spin".*assemble/s);
  assert.deepEqual(INTRO_TYPES, ['assemble', 'trace', 'wipe', 'pop', 'fade', 'rise', 'none']);
});

test('cubicBezier: control points outside 0..1 on x are refused, as in CSS', () => {
  assert.throws(() => cubicBezier(1.2, 0, 0.5, 1, 0.5), /x1 and x2 between 0 and 1/);
  assert.throws(() => cubicBezier(0.2, 0, -0.5, 1, 0.5), /x1 and x2 between 0 and 1/);
});

test('Channel: cancel(t) drops what is scheduled after t, so a second press is not cut short by the first one\'s release', () => {
  const press = new Channel({ k: 520, c: 30 });
  press.push(1, { to: 1 }); press.push(1.13, { to: 0 }, 1);   // a tap: down at 1, release scheduled for 1.13
  press.cancel(1.1); press.push(1.1, { to: 1 });               // pressed again at 1.1, and held
  assert.equal(press.targetAt(1.2), 1, 'still held at 1.2');
  assert.equal(press.targetAt(5), 1);
  assert.equal(press.events.length, 2);
});
