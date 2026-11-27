// Time. Everything a figure shows is a pure function of the clock `t` (seconds) and a list of timed events,
// so any frame can be reproduced exactly: that is what makes capture, video export and verification reliable.
// No Date.now(), no Math.random(), no per-frame integration anywhere in here.

export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;

const CURVES = {
  linear: (t) => t,
  inQuad: (t) => t * t,
  outQuad: (t) => 1 - (1 - t) * (1 - t),
  inOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  inCubic: (t) => t * t * t,
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  outQuart: (t) => 1 - Math.pow(1 - t, 4),
  outExpo: (t) => 1 - Math.pow(2, -10 * t),
  outBack: (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
  inBack: (t) => { const c1 = 1.70158, c3 = c1 + 1; return c3 * t * t * t - c1 * t * t; },
  outElastic: (t) => Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1,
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

/** Easing curves on [0, 1]. Every one returns exactly 0 at 0 and exactly 1 at 1, so a move ends where it should. */
export const EASE = Object.fromEntries(Object.entries(CURVES).map(([name, f]) => [name, (t) => (t <= 0 ? 0 : t >= 1 ? 1 : f(t))]));

function easeFn(ease) {
  if (typeof ease === 'function') return ease;
  const f = EASE[ease];
  if (!f) throw new Error(`rasm: there is no ease "${ease}". Eases: ${Object.keys(EASE).join(', ')} (or pass a function of 0..1).`);
  return f;
}

/** y of the CSS cubic-bezier(x1, y1, x2, y2) curve at x = t. x1 and x2 must be in [0, 1], as in CSS. */
export function cubicBezier(x1, y1, x2, y2, t) {
  if (!(x1 >= 0 && x1 <= 1 && x2 >= 0 && x2 <= 1)) throw new Error(`rasm: cubicBezier needs x1 and x2 between 0 and 1 (as in CSS), got ${x1} and ${x2}.`);
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const bx = (u) => 3 * (1 - u) * (1 - u) * u * x1 + 3 * (1 - u) * u * u * x2 + u * u * u;
  const by = (u) => 3 * (1 - u) * (1 - u) * u * y1 + 3 * (1 - u) * u * u * y2 + u * u * u;
  // x(u) is monotone for these control points, so bisection always finds the one root
  let lo = 0, hi = 1, u = t;
  for (let i = 0; i < 48; i++) {
    const x = bx(u);
    if (Math.abs(x - t) < 1e-10) break;
    if (x < t) lo = u; else hi = u;
    u = (lo + hi) / 2;
  }
  return by(u);
}

/**
 * Progress of a move that runs from t0 to t1, eased. 0 before, 1 after. When t1 <= t0 it is a step at t0.
 * `ease` is a name from EASE or a function.
 */
export function ramp(t, t0, t1, ease = 'soft') {
  const f = easeFn(ease);
  if (t1 <= t0) return t >= t0 ? 1 : 0;
  return f(clamp((t - t0) / (t1 - t0)));
}

/** A hump: rises over [t0, t1], holds, falls over [t2, t3]. */
export function pulse(t, t0, t1, t2, t3, ease = 'soft') {
  return ramp(t, t0, t1, ease) * (1 - ramp(t, t2, t3, ease));
}

/**
 * Exact state of a damped spring after `dt` seconds. Mass 1, stiffness k, damping c.
 * Closed form, so the result does not depend on how many frames were drawn in between.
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

const MODES = ['spring', 'tween', 'step'];
const CHANNEL_KEYS = ['value', 'k', 'c', 'mode', 'dur', 'ease'];
const finite = (v, what) => { if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`rasm: ${what} must be a finite number, got ${typeof v === 'string' ? `"${v}"` : v}.`); return v; };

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
    finite(value, "a state's value");
    if (!MODES.includes(mode)) throw new Error(`rasm: there is no state mode "${mode}". Modes: ${MODES.join(', ')}.`);
    if (!(k > 0) || !Number.isFinite(k)) throw new Error(`rasm: a spring's stiffness k must be a positive number (the default is 170), got ${k}.`);
    if (!(c >= 0) || !Number.isFinite(c)) throw new Error(`rasm: a spring's damping c must be zero or more (the default is 20), got ${c}.`);
    if (!(dur >= 0) || !Number.isFinite(dur)) throw new Error(`rasm: a tween's dur must be zero or more seconds, got ${dur}.`);
    easeFn(ease);
    this.initial = value; this.k = k; this.c = c; this.mode = mode; this.dur = dur; this.ease = ease;
    this.events = [];   // { t, o, to?, kick? } sorted by t. `o` is the clock time at which the event was decided.
    this.base = null;   // the state baked by fold(): { t, x, v, target, from, since }
  }

  /**
   * Add an event at time t: { to } sets the target, { kick } adds velocity (springs only).
   * `origin` is the clock time at which it was decided (a release scheduled at press time has the press as origin).
   */
  push(t, ev, origin = t) {
    finite(t, 'an event needs a finite time; its time');
    if (ev.to !== undefined) finite(ev.to, 'a state can only be set to a number; the value');
    if (ev.kick !== undefined) finite(ev.kick, 'a kick');
    if (this.base && t < this.base.t) t = this.base.t;   // history before a fold is gone
    const e = { t, o: Math.min(origin, t), ...ev };
    let i = this.events.length;
    while (i > 0 && this.events[i - 1].t > t) i--;
    this.events.splice(i, 0, e);
  }

  /**
   * Bake the oldest `n` events (and any others at the same instant as the n-th) into the starting state.
   * Every value from that instant on is unchanged; earlier times read as the baked state.
   */
  fold(n) {
    n = Math.min(Math.floor(n), this.events.length);
    if (!(n > 0)) return;
    const cut = this.events[n - 1].t;
    while (n < this.events.length && this.events[n].t === cut) n++;
    const s = this.start();
    for (let i = 0; i < n; i++) this.apply(s, this.events[i]);
    this.base = { t: cut, x: s.x, v: s.v, target: s.target, from: s.from, since: s.since };
    this.events = this.events.slice(n);
  }

  /** Keep the list short on a long-lived page: bake old events once there are more than `limit`. Never bakes the future. */
  compact(now, limit = 256) {
    if (this.events.length <= limit) return;
    let past = 0;
    while (past < this.events.length && this.events[past].t <= now) past++;
    this.fold(Math.min(past, this.events.length - (limit >> 1)));
  }

  clear() { this.events = []; this.base = null; }

  /** Drop every event scheduled for later than t, whenever it was decided (a new press cancels a pending release). */
  cancel(t) { this.events = this.events.filter((e) => e.t <= t); }

  /** Forget every event that was decided after time t (the clock went back to t and carries on from there). */
  truncate(t) { this.events = this.events.filter((e) => e.o <= t); }

  targetAt(t) {
    let target = this.base ? this.base.target : this.initial;
    for (const e of this.events) { if (e.t > t) break; if (e.to !== undefined) target = e.to; }
    return target;
  }

  /** The time at which the target was last set, at or before t (-Infinity when it never was). */
  changedAt(t) {
    let at = this.base ? this.base.since : -Infinity;
    for (const e of this.events) { if (e.t > t) break; if (e.to !== undefined) at = e.t; }
    return at;
  }

  /** @returns {[number, number]} value and velocity at time t */
  sample(t) {
    const s = this.start();
    for (const e of this.events) { if (e.t > t) break; this.apply(s, e); }
    this.advance(s, t);
    return [s.x, s.v];
  }

  start() {
    const b = this.base;
    if (b) return { x: b.x, v: b.v, target: b.target, from: b.from, since: b.since, last: b.t };
    return { x: this.initial, v: 0, target: this.initial, from: this.initial, since: -Infinity, last: -Infinity };
  }

  apply(s, e) {
    this.advance(s, e.t);
    if (e.to !== undefined) { s.from = s.x; s.target = e.to; s.since = e.t; }
    if (e.kick && this.mode === 'spring') s.v += e.kick;
  }

  advance(s, t) {
    if (t < s.last) return;   // asked about a time before the fold point: the baked state is all there is
    if (this.mode === 'step') s.x = s.target;
    else if (this.mode === 'tween') s.x = s.since > -Infinity ? lerp(s.from, s.target, ramp(t - s.since, 0, this.dur, this.ease)) : s.target;
    else if (s.last > -Infinity) [s.x, s.v] = springStep(s.x, s.v, s.target, this.k, this.c, t - s.last);
    s.last = t;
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
    for (const [name, d] of Object.entries(defs)) {
      if (typeof d === 'number') { this.channels.set(name, new Channel({ value: d })); continue; }
      if (!d || typeof d !== 'object') throw new Error(`rasm: state "${name}" must be a number or { value, k, c } (or { mode: 'tween', dur, ease }, { mode: 'step' }), got ${JSON.stringify(d)}.`);
      for (const key of Object.keys(d)) if (!CHANNEL_KEYS.includes(key)) throw new Error(`rasm: state "${name}" has an unknown setting "${key}". Settings: ${CHANNEL_KEYS.join(', ')}.`);
      this.channels.set(name, new Channel(d));
    }
  }

  /** The channel called `name`; made on first use (with `cfg`) when it was not declared in `states`. */
  channel(name, cfg) {
    let ch = this.channels.get(name);
    if (!ch) { ch = new Channel(cfg); this.channels.set(name, ch); }
    return ch;
  }

  /** The handle passed to `on.hover / on.leave / on.click` and to demo steps. Everything it writes happens at `now`. */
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
        ch.push(self.now, { to }); ch.push(self.now + hold, { to: back }, self.now);
      },
      get(name) { return self.channel(name).value(self.now); },
      target(name) { return self.channel(name).targetAt(self.now); },
    };
  }

  /**
   * Plain object of the values at time t, for `update`. Unknown names read as 0.
   * `home` (0..1) blends every value back to where it started: 1 gives exactly the initial values. A looping demo
   * uses it over its last moments so the last frame equals the first.
   */
  values(t, home = 0) {
    const out = {};
    for (const [name, ch] of this.channels) {
      const v = ch.value(t);
      out[name] = home <= 0 ? v : home >= 1 ? ch.initial : ch.mode === 'step' ? (home < 0.5 ? v : ch.initial) : lerp(v, ch.initial, home);
    }
    return new Proxy(out, { get: (o, key) => (key in o ? o[key] : typeof key === 'string' ? 0 : undefined) });
  }

  /** Seconds, at time t, since the state `name` was last set (set, add, toggle, tap); Infinity when it never was. */
  since(name, t) { const ch = this.channels.get(name); return ch ? t - ch.changedAt(t) : Infinity; }

  reset() { for (const ch of this.channels.values()) ch.clear(); }
  truncate(t) { for (const ch of this.channels.values()) ch.truncate(t); }
  compact(now) { for (const ch of this.channels.values()) ch.compact(now); }
}

// ---------------------------------------------------------------- intros

export const INTRO_TYPES = ['assemble', 'trace', 'wipe', 'pop', 'fade', 'rise', 'none'];

/**
 * Per-part entrance. Given the clock and a part's intro record { type, delay, dur, from, dist }, return what to
 * add to its rest pose. From `delay + dur` on it is exactly the rest pose.
 *
 *   opacity  of the lines            reveal  draw-on progress of the lines
 *   fill     0 = faces in the plate colour, 1 = their real colour. Never ahead of the lines.
 *   solid    1 when the faces already hide what is behind the part. The moving intros (assemble, pop, rise) turn
 *            solid once their lines are half in; the drawn ones (trace, wipe, fade) are solid from the start, so
 *            only lines that end up visible are ever drawn.
 *
 * @returns {{ dx:number, dy:number, dz:number, scale:number, opacity:number, reveal:number, fill:number, solid:number }}
 */
export function introPose(t, rec) {
  const out = { dx: 0, dy: 0, dz: 0, scale: 1, opacity: 1, reveal: 1, fill: 1, solid: 1 };
  const type = rec.type;
  if (!type || type === 'none') return out;
  const { delay = 0, dur = 0.6, from = [0, 0, 1], dist = 1 } = rec;
  if (t >= delay + dur) return out;
  const started = t >= delay;
  const u = started && dur > 0 ? clamp((t - delay) / dur) : 0;   // 0 <= u < 1 from here on
  if (type === 'assemble') {
    // glide in along `from` and land softly: no overshoot, so a part never dips into the one it stands on
    const k = 1 - EASE.outCubic(u);
    out.dx = from[0] * dist * k; out.dy = from[1] * dist * k; out.dz = from[2] * dist * k;
    out.opacity = started ? ramp(u, 0, 0.22, 'outQuad') : 0;
  } else if (type === 'rise') {
    out.dz = -dist * 0.35 * (1 - EASE.outCubic(u));
    out.opacity = started ? ramp(u, 0, 0.5, 'outQuad') : 0;
  } else if (type === 'pop') {
    out.scale = lerp(0.55, 1, CURVES.outBack(u));
    out.opacity = started ? ramp(u, 0, 0.3, 'outQuad') : 0;
  } else if (type === 'fade') {
    out.opacity = EASE.inOutQuad(u);
    out.fill = out.opacity * out.opacity;
    return out;
  } else if (type === 'trace' || type === 'wipe') {
    // the lines are drawn over the first three quarters, then the faces take their colour.
    // (`sweep`: one curtain crosses the whole figure; the caller colours each part as the curtain passes it.)
    const lines = rec.sweep ? 1 : 0.75;
    out.opacity = started ? 1 : 0;
    out.reveal = EASE.inOutQuad(clamp(u / lines));
    out.fill = rec.sweep ? 0 : ramp(u, lines, 1, 'outQuad');
    return out;
  } else {
    throw new Error(`rasm: there is no intro "${type}". Intros: ${INTRO_TYPES.join(', ')}.`);
  }
  // moving intros: see-through until the lines are half in, then the faces arrive in the plate colour and take their own
  out.solid = out.opacity >= 0.5 ? 1 : 0;
  out.fill = ramp(out.opacity, 0.5, 1, 'linear');
  return out;
}
