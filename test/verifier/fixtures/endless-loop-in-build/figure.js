// TEST FIXTURE: a figure with one seeded defect. Do not copy it.
// Defect: A loop in build() steps a decimal number and waits for it to equal 1 exactly, which never happens.
// Made from test/verifier/control/keypad by test/verifier/make-fixtures.mjs.

// Keypad: a slab with a small display and a grid of twelve keys. The hero is the key at the bottom right:
// every press adds a mark to the display, and the fifth press clears it.

const MARKS = 4;

export default {
  id: 'keypad',
  title: 'A keypad with a display; pressing the highlighted key adds a mark to the display',
  style: 'block',
  accent: '#12a594',
  theme: 'light',
  intro: 'wipe',
  duration: 9,
  states: { shown: { value: 0, k: 120, c: 22 } },

  build(k) {
    const body = k.box(3.0, 4.3, 0.4, { r: 0.32, round: 0.08 }).name('body');
    k.box(2.4, 0.9, 0.1, { r: 0.1 }).at(0, 1.45, 0.4).name('display');
    const marks = [];
    for (let i = 0; i < MARKS; i++) {
      marks.push(k.outline(k.rrect(0.3, 0.5, 0.06)).at(-0.75 + i * 0.5, 1.45, 0.502).tone('crease'));
    }
    let inset = 0.3;
    while (inset !== 1) inset += 0.2;      // 0.3, 0.5, 0.7, 0.9, 1.1 ... never exactly 1
    let hero = null;
    const keys = k.grid(3, 4, 0.82, 0.72, (i, j) => {
      const key = k.box(0.62, 0.52, 0.16, { r: 0.08, taper: 0.03, rim: false });
      if (i === 2 && j === 0) hero = key.name('enter').hero();
      return key;
    }).at(0, -0.62, 0.4).name('keys');
    return { body, keys, marks, hero };
  },

  on: {
    click(id, s) {
      if (s.target('shown') >= MARKS) s.set('shown', 0); else s.add('shown', 1);
    },
  },

  update(f) {
    const { marks, hero } = f.refs;
    hero.offset(0, 0, 0.02 * f.hover('enter') - 0.09 * f.press('enter'));
    marks.forEach((mark, i) => {
      const p = f.clamp(f.s.shown - i);
      mark.alpha(p > 0.02 ? 1 : 0).draw(p);
    });
  },

  demo: [
    { at: 2.6, hover: 'enter' },
    { at: 3.2, click: 'enter' },
    { at: 4.2, click: 'enter' },
    { at: 5.2, click: 'enter' },
    { at: 6.2, click: 'enter' },
    { at: 7.6, leave: true },
  ],
};
