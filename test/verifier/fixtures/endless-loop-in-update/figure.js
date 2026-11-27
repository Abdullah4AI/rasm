// TEST FIXTURE: a figure with one seeded defect. Do not copy it.
// Defect: update() normalises the moon's angle with a loop that adds instead of subtracting, so it never ends once the angle passes 360 (after 5.1 s).
// Made from test/verifier/control/orrery by test/verifier/make-fixtures.mjs.

// Orrery: a sun on a stand, a ring for the orbit, a planet on an arm and a small moon that never stops circling.
// The hero is the planet: every click sends it a third of the way round the sun.

export default {
  id: 'orrery',
  title: 'A model of a sun, a planet and its moon; clicking the planet moves it along its orbit',
  style: 'tint',
  accent: '#7c5cff',
  camera: { view: 'low', azimuth: -60 },
  intro: 'fade',
  duration: 9,
  states: { lap: { mode: 'tween', dur: 1.6, ease: 'inOutCubic' } },

  build(k) {
    k.cone(0.9, 0.5, { r2: 0.16, seg: 40 }).name('foot');
    k.cylinder(0.07, 1.5, { seg: 16 }).at(0, 0, 0.5).name('post');
    k.sphere(0.62, { seg: 40 }).at(0, 0, 1.55).name('sun');
    k.torus(2.1, 0.035, { seg: 72, tube: 8 }).at(0, 0, 2.13).name('orbit');

    // everything that goes round the sun hangs from one carrier at the middle
    const carrier = k.group().at(0, 0, 2.17).name('carrier');
    const arm = k.tube([[0.6, 0, 0], [2.1, 0, 0]], 0.03, { seg: 8, smooth: false }).name('arm');
    const planet = k.sphere(0.34, { seg: 32 }).at(2.1, 0, -0.34).name('planet').hero();
    const moonArm = k.group().at(2.1, 0, 0);
    const moon = k.sphere(0.11, { seg: 20 }).at(0.62, 0, -0.11).name('moon');
    moonArm.add(moon);
    carrier.add(arm, planet, moonArm);
    return { carrier, planet, moonArm };
  },

  on: { click(id, s) { s.add('lap', 1); } },

  update(f) {
    const { carrier, planet, moonArm } = f.refs;
    carrier.turn(0, 0, 120 * f.s.lap);
    let moonAngle = 70 * f.t;
    while (moonAngle > 360) moonAngle += 360;
    moonArm.turn(0, 0, moonAngle);                      // the moon is driven by the clock alone
    planet.grow(1 + 0.12 * f.hover('planet') - 0.1 * f.press('planet'));
  },

  demo: [
    { at: 2.2, hover: 'planet' },
    { at: 2.8, click: 'planet' },
    { at: 5.2, click: 'planet' },
    { at: 7.6, leave: true },
  ],
};
