// Time. Everything a figure shows is a pure function of the clock `t` (seconds) and a list of timed events,
// so any frame can be reproduced exactly: that is what makes capture, video export and verification reliable.
// No Date.now(), no Math.random(), no per-frame integration anywhere in here.

export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;

export const EASE = {
  linear: (t) => t,
  inQuad: (t) => t * t,
  outQuad: (t) => 1 - (1 - t) * (1 - t),
  inOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  inCubic: (t) => t * t * t,
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  outQuart: (t) => 1 - Math.pow(1 - t, 4),
  outExpo: (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  outBack: (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
  inBack: (t) => { const c1 = 1.70158, c3 = c1 + 1; return c3 * t * t * t - c1 * t * t; },
  outElastic: (t) => (t <= 0 ? 0 : t >= 1 ? 1 : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1),
  outBounce: (t) => {
    const n1 = 7.5625, d1 = 2.75;
    if (t < 1 / d1) return n1 * t * t;
    if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75;
    if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375;
    return n1 * (t -= 2.625 / d1) * t + 0.984375;
  },
  // the house curve: quick start, long soft landing
  soft: (t) => cubicBezier(0.32, 0.72, 0, 1, t),
};

/** y of the CSS cubic-bezier(x1, y1, x2, y2) curve at x = t. */
export function cubicBezier(x1, y1, x2, y2, t) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const bx = (u) => 3 * (1 - u) * (1 - u) * u * x1 + 3 * (1 - u) * u * u * x2 + u * u * u;
  const by = (u) => 3 * (1 - u) * (1 - u) * u * y1 + 3 * (1 - u) * u * u * y2 + u * u * u;
  let lo = 0, hi = 1, u = t;
  for (let i = 0; i < 24; i++) { const x = bx(u); if (Math.abs(x - t) < 1e-6) break; if (x < t) lo = u; else hi = u; u = (lo + hi) / 2; }
  return by(u);
}

/**
 * Progress of a move that runs from t0 to t1, eased. 0 before, 1 after.
 * `ease` is a name from EASE or a function.
 */
export function ramp(t, t0, t1, ease = 'soft') {
  const f = typeof ease === 'function' ? ease : EASE[ease] || EASE.soft;
  if (t1 <= t0) return t >= t0 ? 1 : 0;
  return f(clamp((t - t0) / (t1 - t0)));
}

/** A hump: rises over [t0, t1], holds, falls over [t2, t3]. */
export function pulse(t, t0, t1, t2, t3, ease = 'soft') {
  return ramp(t, t0, t1, ease) * (1 - ramp(t, t2, t3, ease));
}

/**
 * Exact state of a damped spring after `dt` seconds. Mass 1, stiffness k, damping c.
 * @returns {[number, number]} position and velocity
 */
export function springStep(x0, v0, target, k, c, dt) {
  if (dt <= 0) return [x0, v0];
  const w0 = Math.sqrt(k);
  const zeta = c / (2 * w0);
  const A = x0 - target;
  if (zeta < 1 - 1e-6) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    const B = (v0 + zeta * w0 * A) / wd;
    const e = Math.exp(-zeta * w0 * dt), cs = Math.cos(wd * dt), sn = Math.sin(wd * dt);
    const x = target + e * (A * cs + B * sn);
    const v = e * ((B * wd - zeta * w0 * A) * cs - (A * wd + zeta * w0 * B) * sn);
    return [x, v];
  }
  if (zeta <= 1 + 1e-6) {
    const B = v0 + w0 * A;
    const e = Math.exp(-w0 * dt);
    return [target + (A + B * dt) * e, (B - w0 * (A + B * dt)) * e];
  }
  const s = w0 * Math.sqrt(zeta * zeta - 1);
  const r1 = -zeta * w0 + s, r2 = -zeta * w0 - s;
  const c2 = (v0 - r1 * A) / (r2 - r1), c1 = A - c2;
  const e1 = Math.exp(r1 * dt), e2 = Math.exp(r2 * dt);
  return [target + c1 * e1 + c2 * e2, c1 * r1 * e1 + c2 * r2 * e2];
}

/**
 * A named value that events push around. Its value at any time is computed from the event list, never stored,
 * so seeking backwards or replaying a scripted demo gives the same picture every time.
 *
 *   mode 'spring'  each event sets a target (or kicks the velocity); the value follows like a damped spring
 *   mode 'tween'   each event starts an eased move of `dur` seconds from wherever the value is
 *   mode 'step'    the value jumps
 */
export class Channel {
  constructor({ value = 0, k = 170, c = 20, mode = 'spring', dur = 0.5, ease = 'soft' } = {}) {
    this.initial = value; this.k = k; this.c = c; this.mode = mode; this.dur = dur; this.ease = ease;
    this.events = []; // { t, to?, kick? } sorted by t
  }

  push(t, ev) {
    const e = { t, ...ev };
    let i = this.events.length;
    while (i > 0 && this.events[i - 1].t > t) i--;
    this.events.splice(i, 0, e);
    if (this.events.length > 256) this.fold(128);
  }

  /** Bake the oldest `n` events into the starting state. */
  fold(n) {
    const cut = this.events[n - 1].t;
    const [x] = this.sample(cut);
    const target = this.targetAt(cut);
    this.events = [{ t: cut, to: target, from: x, folded: true }, ...this.events.slice(n)];
  }

  clear() { this.events = []; }

  /** Drop events after time t (used when a live figure is scrubbed back). */
  truncate(t) { this.events = this.events.filter((e) => e.t <= t); }

  targetAt(t) {
    let target = this.initial;
    for (const e of this.events) { if (e.t > t) break; if (e.to !== undefined) target = e.to; }
    return target;
  }

  /** @returns {[number, number]} value and velocity at time t */
  sample(t) {
    let x = this.initial, v = 0, target = this.initial, last = -Infinity, from = this.initial;
    for (const e of this.events) {
      if (e.t > t) break;
      [x, v] = this.advance(x, v, target, from, last, e.t);
      if (e.folded) { x = e.from; v = 0; }
      if (e.to !== undefined) { from = x; target = e.to; }
      if (e.kick) v += e.kick;
      last = e.t;
    }
    return this.advance(x, v, target, from, last, t);
  }

  advance(x, v, target, from, t0, t1) {
    if (!(t0 > -Infinity)) return [x, v];
    const dt = t1 - t0;
    if (this.mode === 'step') return [target, 0];
    if (this.mode === 'tween') return [lerp(from, target, ramp(dt, 0, this.dur, this.ease)), 0];
    return springStep(x, v, target, this.k, this.c, dt);
  }

  value(t) { return this.sample(t)[0]; }
}

/**
 * The set of channels of one figure, plus the little API handlers and `update` use.
 */
export class States {
  constructor(defs = {}) {
    this.defs = defs;
    this.channels = new Map();
    this.now = 0;
    for (const [name, d] of Object.entries(defs)) this.channels.set(name, new Channel(typeof d === 'number' ? { value: d } : d));
  }

  channel(name) {
    let ch = this.channels.get(name);
    if (!ch) { ch = new Channel(); this.channels.set(name, ch); }
    return ch;
  }

  /** The handle passed to `on.hover / on.leave / on.click` and to demo steps. */
  handle() {
    const self = this;
    return {
      get t() { return self.now; },
      set(name, to) { self.channel(name).push(self.now, { to }); },
      toggle(name) { const ch = self.channel(name); ch.push(self.now, { to: ch.targetAt(self.now) > 0.5 ? 0 : 1 }); },
      add(name, n = 1) { const ch = self.channel(name); ch.push(self.now, { to: ch.targetAt(self.now) + n }); },
      kick(name, velocity = 6) { self.channel(name).push(self.now, { kick: velocity }); },
      /** Go to `to` now and come back to the current target after `hold` seconds. */
      tap(name, to = 1, hold = 0.14) {
        const ch = self.channel(name); const back = ch.targetAt(self.now);
        ch.push(self.now, { to }); ch.push(self.now + hold, { to: back });
      },
      get(name) { return self.channel(name).value(self.now); },
      target(name) { return self.channel(name).targetAt(self.now); },
    };
  }

  /** Plain object of current values, for `update`. Unknown names read as 0. */
  values(t) {
    const out = {};
    for (const [name, ch] of this.channels) out[name] = ch.value(t);
    return new Proxy(out, { get: (o, key) => (key in o ? o[key] : typeof key === 'string' ? 0 : undefined) });
  }

  reset() { for (const ch of this.channels.values()) ch.clear(); }
  truncate(t) { for (const ch of this.channels.values()) ch.truncate(t); }
}

// ---------------------------------------------------------------- intros

/**
 * Per-part entrance. Given the clock and a part's intro record, return what to add to its rest pose.
 * @returns {{ dx:number, dy:number, dz:number, scale:number, opacity:number, reveal:number, fill:number }}
 */
export function introPose(t, rec) {
  const { type, delay, dur, from = [0, 0, 1], dist = 1 } = rec;
  const out = { dx: 0, dy: 0, dz: 0, scale: 1, opacity: 1, reveal: 1, fill: 1 };
  if (type === 'none' || !type) return out;
  const p = ramp(t, delay, delay + dur, 'soft');
  if (t < delay) { out.opacity = 0; out.reveal = 0; out.fill = 0; }
  if (type === 'assemble') {
    const q = 1 - EASE.outBack(clamp((t - delay) / dur));
    const k = t < delay ? 1 : q;
    out.dx = from[0] * dist * k; out.dy = from[1] * dist * k; out.dz = from[2] * dist * k;
    out.opacity = ramp(t, delay, delay + dur * 0.45, 'outQuad');
    out.fill = out.opacity;
  } else if (type === 'trace') {
    out.reveal = p;
    out.opacity = t < delay ? 0 : 1;
    out.fill = ramp(t, delay + dur * 0.55, delay + dur, 'outQuad');
  } else if (type === 'wipe') {
    out.reveal = p; out.opacity = t < delay ? 0 : 1; out.fill = out.opacity;
  } else if (type === 'pop') {
    out.scale = t < delay ? 0.001 : lerp(0.55, 1, EASE.outBack(clamp((t - delay) / dur)));
    out.opacity = ramp(t, delay, delay + dur * 0.4, 'outQuad'); out.fill = out.opacity;
  } else if (type === 'fade') {
    out.opacity = p; out.fill = p;
  } else if (type === 'rise') {
    out.dz = -dist * 0.35 * (1 - p); out.opacity = p; out.fill = p;
  }
  return out;
}
