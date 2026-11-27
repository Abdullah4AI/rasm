// Style bench: one figure with deliberately diverse geometry, used to tune and compare the nine styles.
// Not a pretty object on purpose. It holds what styles tend to get wrong: a low rounded slab (pattern bands),
// a tall box (big flat faces), a cylinder, a sphere, a torus and a cone (curved contours and tone ramps),
// a thin tube (sub-pixel detail), a dense grid of small parts (noise), flat surface marks, and a mid-sized hero.

export default {
  id: 'style-bench',
  title: 'Style bench: a slab with a dial and a grid of small caps, a tower, a cylinder, a sphere, a torus, a cone and a cable',
  style: 'bits',
  accent: '#f5821f',
  theme: 'dark',
  intro: 'assemble',
  duration: 6,

  build(k) {
    // ---- low rounded slab, front left: carries the dense grid and the hero
    const slab = k.box(4.8, 3.0, 0.34, { r: 0.42, round: 0.05 }).at(-0.7, -1.7, 0).name('slab');

    // dense area: 7 x 4 small tapered caps
    const caps = k.grid(7, 4, 0.42, 0.42, () => k.box(0.32, 0.32, 0.13, { r: 0.05, taper: 0.03, rim: false }));
    caps.on(slab, -0.85, 0.35);

    // flat surface marks on the slab: a slot and two small rings
    k.outline(k.pill(2.4, 0.16)).on(slab, -0.85, -1.0);
    k.outline(k.circle(0.09, 20)).on(slab, 1.05, -1.0);
    k.outline(k.circle(0.09, 20)).on(slab, 1.4, -1.0);

    // the hero: a dial in a shallow well
    const well = k.cylinder(0.66, 0.05, { round: 0.015 }).on(slab, 1.45, 0.3).name('well');
    const dial = k.cylinder(0.5, 0.3, { round: 0.07 }).on(well).name('dial').hero();
    // a mark on the accent fill takes the ink tone; added to the dial, so its points are in the dial's own space
    dial.add(k.stroke([[0.08, 0, 0.3], [0.36, 0, 0.3]]).tone('ink').name('tick'));

    // ---- tall box, back left, with a flat panel and marks on its front face
    const tower = k.box(1.7, 1.5, 3.6, { r: 0.16, round: 0.05 }).at(-2.2, 1.5, 0).name('tower');
    const fy = 1.5 - 0.75;                                  // y of the tower's front face
    k.face(k.rrect(1.15, 1.5, 0.12), { plane: 'xz' }).at(-2.2, fy, 2.45).name('panel');
    for (let i = 0; i < 4; i++) k.outline(k.pill(0.5 + 0.12 * ((i * 3) % 4), 0.1), { plane: 'xz', tone: 'crease' }).at(-2.36 + 0.06 * ((i * 3) % 4), fy - 0.004, 2.95 - i * 0.32);
    k.outline(k.circle(0.08, 20), { plane: 'xz' }).at(-2.75, fy - 0.002, 0.5);
    k.outline(k.pill(0.7, 0.12), { plane: 'xz' }).at(-1.95, fy - 0.002, 0.5);

    // ---- cylinder, back middle
    k.cylinder(0.8, 1.9, { round: 0.08 }).at(0.1, 1.7, 0).name('drum');

    // ---- sphere, back right
    k.sphere(0.85).at(2.25, 1.6, 0).name('ball');

    // ---- torus lying flat, right
    k.torus(0.72, 0.24).at(3.1, -0.45, 0).name('ring');

    // ---- cone, front right
    k.cone(0.62, 1.5).at(2.75, -2.45, 0).name('cone');

    // ---- thin tube: a cable from the tower, along the floor, to the slab
    k.tube([[-1.5, 0.9, 0.06], [-1.1, 0.25, 0.06], [-0.2, 0.35, 0.06], [0.5, 0.1, 0.06], [0.9, -0.3, 0.06]], 0.045).name('cable');

    return { dial };
  },

  update(f) {
    const { dial } = f.refs;
    dial.offset(0, 0, 0.03 * f.hover('dial') - 0.1 * f.press('dial')).turn(0, 0, 70 * f.on('dial'));
  },

  demo: [
    { at: 2.0, hover: 'dial' },
    { at: 2.7, click: 'dial' },
    { at: 4.0, click: 'dial' },
    { at: 5.0, leave: true },
  ],
};
