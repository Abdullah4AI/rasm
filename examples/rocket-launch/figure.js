// A rocket on a launch pad. Hover the rocket: the engine lights a pilot flame and the service arm starts to let go.
// Click it: the arm swings away, the rocket lifts off, climbs clear of the tower, falls back and lands on the pad.
// The rules: one module, no imports, no Math.random or Date.now. Every frame comes from the clock f.t and the states.

const CLIMB = 5.2;      // how far the rocket climbs, in scene units
const FLIGHT = 4.0;     // seconds from the click until the arm is back: clicks during a flight are ignored

export default {
  id: 'rocket-launch',
  title: 'A rocket on a launch pad; clicking the rocket launches it straight up, then it comes back down and lands',
  style: 'bits',                      // the dark plate with binary digits
  theme: 'dark',
  accent: '#f5821f',                  // the one colour: change it here, or with ?accent=2f6bff / --accent 2f6bff
  aspect: '9 / 16',                   // a tall frame: the sky above the pad is where the rocket flies
  intro: 'assemble',
  duration: 8.4,                      // the intro, one whole flight (click at 3.0, back on the pad by 7.0) and the loop's ending
  fit: { include: [[0, 0, 10.8]] },   // the tip of the nose at the top of the climb

  states: {
    launchedAt: { mode: 'step' },     // the clock time of the last launch
    launches: { mode: 'step' },       // how many launches so far
  },

  build(k) {
    // ---- the pad: two slabs (the bits style prints digits on their front walls) and a round launch table
    const pad = k.box(4.6, 4.2, 0.5, { r: 0.3 }).name('pad');
    const plinth = k.box(2.7, 2.7, 0.4, { r: 0.22 }).on(pad).name('plinth');
    const table = k.cylinder(1.22, 0.16, { round: 0.04 }).on(plinth).name('table');
    const hole = k.outline(k.circle(0.46, 32)).at(0, 0, table.top + 0.002).name('flame-hole');

    // ---- the service tower, behind the rocket on the left, with a swing arm that holds the rocket
    const tower = k.box(0.7, 0.7, 4.3, { r: 0.04 }).on(pad, -1.8, 0).name('tower');
    const cap = k.box(0.95, 0.95, 0.12, { r: 0.05 }).on(tower).name('tower-cap');
    const mast = k.cylinder(0.035, 0.8, { seg: 10 }).on(cap).name('mast');
    const arm = k.box(1.0, 0.16, 0.14).at(-0.97, 0, 3.75).pivot(-0.5, 0, 0.07).name('arm');

    // ---- a fuel tank on the right, with a valve on top and a line into the plinth
    const tank = k.cylinder(0.4, 1.0, { round: 0.3 }).on(pad, 1.78, 1.45).name('tank');
    const valve = k.cylinder(0.1, 0.08, { seg: 16 }).on(tank).name('valve');
    const band = k.outline(k.circle(0.404, 32), { plane: 'xy' }).at(1.78, 1.45, 0.95).name('tank-band');
    const pipe = k.tube(k.polyline([[1.78, 1.1, 0.72], [1.78, 0.45, 0.72], [1.3, 0.45, 0.72]], { round: 0.18 }), 0.055, { smooth: false, seg: 12 }).name('pipe');
    // The launch site is there from the first frame; only the rocket is assembled on it (and taken apart at the
    // end of the loop), so a video never starts or ends on an empty frame.
    for (const part of [pad, plinth, table, hole, tower, cap, mast, arm, tank, valve, band, pipe]) part.intro('none');

    // ---- the rocket: every solid part shares the hero id 'rocket', so the whole rocket answers as one
    const nozzle = k.cone(0.34, 0.4, { r2: 0.2, seg: 32 }).at(0, 0, 0.3).name('nozzle').hero('rocket');
    const body = k.lathe([[0.3, 0.42], [0.4, 0.5], [0.5, 0.72], [0.56, 1.05], [0.6, 1.5], [0.61, 2.0], [0.6, 2.5], [0.57, 2.9], [0.53, 3.2]])
      .name('body').hero('rocket');
    const nose = k.lathe([[0.53, 3.2], [0.47, 3.55], [0.38, 3.88], [0.27, 4.15], [0.14, 4.37], [0, 4.5]])
      .name('nose').hero('rocket');
    const ring = k.torus(0.605, 0.035, { seg: 48, tube: 12 }).at(0, 0, 2.1).name('ring').hero('rocket');
    // four fins along x and y: the two front ones show their faces, the two back ones peek out behind the body
    const finShape = k.poly([[0.42, 2.0], [1.12, 0.85], [1.12, 0], [0.38, 0.62]], { round: [0, 0.14, 0.06, 0] });
    const fins = [0, 1, 2, 3].map((i) => k.prism(finShape, 0.09, { axis: 'y' }).rot(0, 0, 90 * i).name('fin-' + i).hero('rocket').pattern(false));
    // a porthole on the side that faces the camera (half-way between the two front fins)
    const port = k.cylinder(0.25, 0.1, { axis: 'y', seg: 32 }).at(0, -0.59, 2.75).name('port').hero('rocket').pattern(false);
    const glass = k.cylinder(0.16, 0.1, { axis: 'y', seg: 28 }).at(0, -0.62, 2.75).name('glass').fillWith('shade').pattern(false);
    const porthole = k.group(port, glass).rot(0, 0, 45).name('porthole');

    // the flame: an accent outline round a white-hot core. Its origin is at the nozzle exit, so it grows downward
    const glow = k.lathe([[0.15, 0.1], [0.31, -0.02], [0.44, -0.35], [0.41, -0.8], [0.27, -1.35], [0.1, -1.8], [0, -2.0]], { seg: 24 })
      .name('flame-glow').accent().ghost().intro('none');
    const core = k.lathe([[0.1, 0.05], [0.21, -0.1], [0.25, -0.38], [0.17, -0.85], [0, -1.25]], { seg: 20 })
      .name('flame-core').fillWith('ink').intro('none');
    const flame = k.group(glow, core).at(0, 0, 0.3).name('flame');

    const rocket = k.group(nozzle, body, nose, ring, ...fins, porthole, flame).name('rocket');
    rocket.at(0, 0, table.top);

    // ---- smoke: three clouds that only show at lift-off and at touchdown. Each is one mesh of merged balls,
    // so only its scalloped outline is drawn
    const ball = (r, x, y, z) => k.geo.mapGeo(k.geo.sphere(r, 16), (px, py, pz) => [px + x, py + y, pz + z]);
    const cloud = () => k.mesh(k.geo.mergeGeos([ball(0.3, 0, 0, 0), ball(0.22, 0.3, -0.08, 0), ball(0.2, -0.27, 0.1, 0), ball(0.2, 0.04, 0.02, 0.26)]));
    const puffs = [[-0.3, -1.3, 0], [1.0, -1.0, 45], [1.3, 0.3, 90]].map(([x, y, turn], i) =>
      cloud().rot(0, 0, turn).at(x, y, plinth.top).name('puff-' + i).intro('none'));

    return { rocket, flame, glow, core, arm, puffs };
  },

  on: {
    click(id, s) {
      if (s.get('launches') === 0 || s.t - s.get('launchedAt') > FLIGHT) {
        s.set('launchedAt', s.t);
        s.add('launches', 1);
      }
    },
  },

  update(f) {
    const { rocket, flame, glow, core, arm, puffs } = f.refs;
    const hover = f.hover('rocket');
    const dt = f.s.launches > 0 ? f.t - f.s.launchedAt : 99;         // seconds since the launch; 99 = on the pad

    // the flight: climb, hang at the top, fall, brake and land
    const h = CLIMB * (f.ramp(dt, 0.45, 1.9, 'inOutCubic') - f.ramp(dt, 2.0, 3.35, 'inOutCubic'));

    // the engine: a pilot flame on hover, full fire for the climb, off at the top, on again for the landing burn
    const climbBurn = f.ramp(dt, 0, 0.3) * (1 - f.ramp(dt, 1.4, 1.8));
    const landBurn = f.ramp(dt, 2.4, 2.65) * (1 - f.ramp(dt, 3.3, 3.45));
    const fire = Math.max(0.4 * hover, climbBurn, landBurn);
    const flicker = f.reduced ? 1 : 1 + 0.07 * Math.sin(f.t * 53) + 0.04 * Math.sin(f.t * 31);
    const shake = f.reduced ? 0 : 0.012 * fire * Math.sin(f.t * 61);

    rocket.offset(shake, 0, h + 0.05 * hover - 0.04 * f.press('rocket'));
    // The flame comes and goes by size, not by fading: a part that fades still hides the lines behind it.
    const size = f.clamp(fire * 3, 0, 1);
    const wide = Math.max(0.02, (0.55 + 0.45 * fire) * size);
    const len = Math.max(0.02, (0.3 + 0.7 * fire * f.ramp(h, 0, 1.2)) * size * flicker);
    flame.grow(wide, wide, len);
    glow.alpha(size > 0.03 ? 1 : 0);
    core.alpha(size > 0.03 ? 1 : 0);

    // the service arm lets go before lift-off and comes back after the landing
    const away = Math.max(0.2 * hover, f.ramp(dt, 0.05, 0.45, 'soft') * (1 - f.ramp(dt, 3.45, FLIGHT, 'soft')));
    arm.turn(0, 0, -74 * away);

    // smoke rolls out from under the rocket at lift-off and again at touchdown: each cloud swells as it drifts
    // outward, then shrinks away (again by size, not by fading)
    const liftOff = dt < 2.2;
    const burst = dt - (liftOff ? 0.1 : 2.9);                         // seconds into this burst of smoke
    puffs.forEach((p, i) => {
      const u = burst - 0.06 * i;                                     // the clouds start one after another
      const swell = f.ramp(u, 0, 0.5, 'outCubic') * (1 - f.ramp(u, 0.62, 0.98, 'inCubic'));
      const far = 0.55 * f.ramp(u, 0, 0.98, 'outCubic') * (liftOff ? 1 : 0.7);
      const [x, y] = [[-0.25, -0.95], [0.7, -0.7], [0.95, 0.25]][i];
      p.alpha(swell > 0.03 ? 1 : 0).grow(Math.max(0.02, 1.2 * swell)).offset(x * far, y * far, 0.15 * far);
    });
  },

  // A scripted pointer, used for video and for `?demo=1`.
  demo: [
    { at: 2.4, hover: 'rocket' },
    { at: 3.0, click: 'rocket' },
    { at: 3.3, leave: true },           // the hand steps back and the rocket flies on its own
  ],
};
