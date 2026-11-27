// TEST FIXTURE: a figure with one seeded defect. Do not copy it.
// Defect: update() divides the turn by the number of clicks, which is 0 / 0 until the first click: the gears get a NaN angle and are not drawn.
// Made from test/verifier/control/gear-box by test/verifier/make-fixtures.mjs.

// Gear box: two meshing gears on a plate, cut from 2D gear outlines, and a heart-shaped push button drawn as an
// SVG path. The hero is the button: every click turns the gears by three teeth.

const HEART = 'M 10 30 A 20 20 0 0 1 50 30 A 20 20 0 0 1 90 30 Q 90 60 50 90 Q 10 60 10 30 Z';

export default {
  id: 'gear-box',
  title: 'Two meshing gears and a heart-shaped button; each click turns the gears by three teeth',
  style: 'duo',
  accent: '#e5484d',
  theme: 'light',
  camera: { view: 'high' },
  intro: 'pop',
  duration: 8,
  states: { step: { mode: 'tween', dur: 0.9, ease: 'inOutCubic' } },

  build(k) {
    const plate = k.box(4.6, 3.2, 0.3, { r: 0.3, round: 0.06 }).name('plate');
    const big = k.prism(k.gear(14, 0.95).hole(k.circle(0.2)), 0.26, { round: 0.03 }).at(-0.95, 0.35, 0.3).name('gear-big');
    const small = k.prism(k.gear(9, 0.62).hole(k.circle(0.16)), 0.26, { round: 0.03 }).at(0.47, 0.35, 0.3).rot(0, 0, 20).name('gear-small');
    k.cylinder(0.14, 0.42, { seg: 20 }).at(-0.95, 0.35, 0.3).name('axle-big');
    k.cylinder(0.11, 0.42, { seg: 20 }).at(0.47, 0.35, 0.3).name('axle-small');
    k.cylinder(0.5, 0.06, { seg: 36 }).at(1.55, -0.85, 0.3).name('well');
    const button = k.prism(k.path(HEART, { size: 0.7 }), 0.24, { round: 0.06 }).at(1.55, -0.85, 0.36).name('button').hero();
    k.outline(k.pill(1.5, 0.16)).at(-1.1, -1.15, 0.302);
    return { plate, big, small, button };
  },

  on: { click(id, s) { s.add('step', 1); } },

  update(f) {
    const { big, small, button } = f.refs;
    const angle = (f.s.step / f.clicks('button')) * (360 / 14) * 3;
    big.turn(0, 0, angle);
    small.turn(0, 0, -angle * (14 / 9));
    button.offset(0, 0, 0.03 * f.hover('button') - 0.12 * f.press('button'));
  },

  demo: [
    { at: 2.3, hover: 'button' },
    { at: 2.9, click: 'button' },
    { at: 4.3, click: 'button' },
    { at: 5.7, click: 'button' },
    { at: 7.0, leave: true },
  ],
};
