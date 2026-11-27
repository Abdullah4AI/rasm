// TEST FIXTURE: a figure with one seeded defect. Do not copy it.
// Defect: The figure has no intro and fades itself in from f.t, so a visitor who asked for reduced motion starts on an empty frame.
// Made from test/verifier/control/play-blocks by test/verifier/make-fixtures.mjs.

// Play blocks: a ramp, a pyramid, a capsule, a cone and a ball on a mat. No update(): the hero (the ball) uses the
// engine's own response, a small lift under the pointer and a dip when pressed. No intro either.

export default {
  id: 'play-blocks',
  title: 'A set of toy blocks on a mat: a ramp, a pyramid, a capsule, a cone and a ball',
  style: 'xray',
  accent: '#ffb224',
  theme: 'dark',
  camera: { view: 'iso', azimuth: -30 },
  stage: { grid: true, footprint: false },
  intro: 'none',
  duration: 6,

  build(k) {
    const mat = k.box(5.2, 3.8, 0.1, { r: 0.4 }).name('mat');
    k.wedge(1.5, 1.6, 0.9).at(-1.5, 0.7, 0.1).name('ramp');
    k.pyramid(4, 0.8, 1.2).at(0.3, 0.9, 0.1).rot(0, 0, 45).name('pyramid');
    k.capsule(0.32, 1.5).at(1.8, 0.8, 0.1).name('capsule');
    k.cone(0.55, 1.1, { seg: 36 }).at(-1.4, -1.0, 0.1).name('cone');
    k.sphere(0.5, { seg: 36 }).at(0.5, -0.9, 0.1).name('ball').hero();
    k.box(0.7, 0.7, 0.7, { round: 0.05 }).at(1.8, -0.9, 0.1).rot(0, 0, 15).name('cube');
    return { mat };
  },

  update(f) {
    for (const part of Object.values(f.parts)) part.alpha(f.ramp(f.t, 0.3, 1.4));
    f.parts.ball.offset(0, 0, 0.12 * f.hover('ball') - 0.2 * f.press('ball'));
  },

  demo: [
    { at: 1.4, hover: 'ball' },
    { at: 2.2, click: 'ball' },
    { at: 3.4, click: 'ball' },
    { at: 4.6, leave: true },
  ],
};
