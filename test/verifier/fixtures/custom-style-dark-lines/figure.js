// TEST FIXTURE: a figure with one seeded defect. Do not copy it.
// Defect: A custom style hard-codes dark line colours for both themes, so on a dark page the lines vanish.
// Made from test/verifier/control/desk-lamp by test/verifier/make-fixtures.mjs.

// Desk lamp: a turned base, a bent tube for the arm and a cone shade. The hero is the shade:
// it nods under the pointer, and a click switches the light on (rays appear under it) or off.

export default {
  id: 'desk-lamp',
  title: 'A desk lamp; clicking the shade switches the light on and off',
  style: { extends: 'ink', tones: { contour: { color: '#1c1c21' }, crease: { color: '#2a2a31' }, detail: { color: '#2a2a31' }, accent: { color: '#000000' } } },
  accent: '#2f6bff',
  camera: { view: 'dimetric' },
  intro: 'rise',
  duration: 8,

  build(k) {
    k.lathe([[1.2, 0], [1.2, 0.12], [1.0, 0.22], [0.28, 0.27]], { seg: 56 }).name('base');
    k.tube([[0, 0, 0.27], [0, 0, 1.7], [0.3, 0, 2.7], [1.05, 0, 3.2]], 0.07, { steps: 8 }).name('arm');
    k.sphere(0.15, { seg: 24 }).at(1.05, 0, 3.05).name('joint');

    // the head hangs from the joint and turns around it
    const head = k.group().at(1.05, 0, 3.2).name('head');
    const shade = k.lathe([[0.95, -0.8], [0.3, -0.05], [0.16, 0.12]], { seg: 48 }).name('shade').hero();
    const rays = [];
    for (let i = 0; i < 5; i++) {
      const a = ((i - 2) / 2) * 0.5;
      const ray = k.stroke([[Math.sin(a) * 0.5, 0, -0.95 - Math.cos(a) * 0.1], [Math.sin(a) * 1.2, 0, -0.95 - Math.cos(a) * 0.75]], { tone: 'accent' });
      rays.push(ray);
    }
    head.add(shade, ...rays);
    k.box(0.5, 0.28, 0.1, { r: 0.05 }).at(-0.55, -0.35, 0.2).rot(0, 0, 20).name('switch');
    return { head, rays };
  },

  update(f) {
    const { head, rays } = f.refs;
    const lit = f.on('shade');
    head.turn(0, 9 * f.hover('shade') - 5 * f.press('shade'), 0);
    rays.forEach((ray, i) => ray.alpha(lit > 0.02 ? 1 : 0).draw(f.clamp(lit * 1.3 - i * 0.05)));
  },

  demo: [
    { at: 2.4, hover: 'shade' },
    { at: 3.0, click: 'shade' },
    { at: 5.2, click: 'shade' },
    { at: 6.6, leave: true },
  ],
};
