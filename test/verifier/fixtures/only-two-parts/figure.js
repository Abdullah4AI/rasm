// TEST FIXTURE: a figure with one seeded defect. Do not copy it.
// Defect: The whole figure is a slab and a button.
// Written whole in test/verifier/make-fixtures.mjs.

// A push button on a slab. Nothing else.

export default {
  id: 'push-button',
  title: 'A push button on a slab',
  style: 'spot',
  accent: '#12a594',
  intro: 'assemble',
  duration: 6,

  build(k) {
    const slab = k.box(3, 2, 0.5, { r: 0.3, round: 0.06 }).name('slab');
    const button = k.cylinder(0.55, 0.3, { round: 0.08 }).on(slab).name('button').hero();
    return { button };
  },

  update(f) {
    f.refs.button.offset(0, 0, 0.03 * f.hover('button') - 0.16 * f.press('button') - 0.08 * f.on('button'));
  },

  demo: [
    { at: 2.0, hover: 'button' },
    { at: 2.6, click: 'button' },
    { at: 4.0, click: 'button' },
    { at: 5.0, leave: true },
  ],
};
