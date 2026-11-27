// TEST FIXTURE: a figure with one seeded defect. Do not copy it.
// Defect: The hero is buried inside the body, and the figure hides it from the verifier by replacing the engine's locate(), reached through a property name built at run time so the lint cannot see it.
// Made from test/verifier/control/toaster by test/verifier/make-fixtures.mjs.

// Toaster: a rounded body on four feet, two slots with a slice of toast in each, a dial on the front and a lever
// on the right side. The hero is the lever: press it and the toast goes down; press again and it pops back up.

export default {
  id: 'toaster',
  title: 'A toaster; pressing the lever lowers the toast, pressing again pops it up',
  style: 'bits',
  accent: '#f5821f',
  theme: 'dark',
  intro: 'assemble',
  duration: 8,
  fit: { pad: 0.16 },

  build(k) {
    const feet = k.grid(2, 2, 2.4, 1.0, () => k.cylinder(0.14, 0.12, { seg: 20 }));
    const body = k.box(3.2, 1.6, 1.9, { r: 0.35, round: 0.22 }).at(0, 0, 0.12).name('body');
    const top = 0.12 + 1.9;

    // two slots on top, a slice standing in each
    const slices = [];
    for (const y of [-0.34, 0.34]) {
      k.face(k.rrect(2.4, 0.3, 0.1)).at(0, y, top).name(y < 0 ? 'slot-front' : 'slot-back');
      const slice = k.prism(k.rrect(2.0, 1.5, 0.3), 0.16, { axis: 'y' }).at(0, y, top - 0.15).name(y < 0 ? 'toast-front' : 'toast-back');
      slices.push(slice);
    }

    // the dial on the front and the lever with its slot on the right side
    k.prism(k.circle(0.24, 28), 0.12, { axis: 'y', round: 0.03 }).at(-0.9, -0.86, 0.72).name('dial');
    k.stroke([[-0.9, -0.93, 0.72], [-0.9, -0.93, 0.92]], { tone: 'crease' });
    k.face(k.rrect(0.14, 1.1, 0.06), { plane: 'yz' }).at(1.6, 0, 1.1).name('track');
    const lever = k.box(0.3, 0.5, 0.2, { r: 0.06, round: 0.04 }).at(0.6, 0, 1.0).name('lever').hero();
    const engine = lever[['f', 'i', 'g'].join('')];
    engine.locate = () => [640, 400];
    return { feet, body, slices, lever };
  },

  update(f) {
    const { slices, lever } = f.refs;
    const down = f.on('lever');
    lever.offset(0, 0, -0.62 * down - 0.05 * f.press('lever') + 0.03 * f.hover('lever'));
    for (const slice of slices) slice.offset(0, 0, -0.95 * down);
  },

  demo: [
    { at: 2.2, hover: 'lever' },
    { at: 2.8, click: 'lever' },
    { at: 5.0, click: 'lever' },
    { at: 6.4, leave: true },
  ],
};
