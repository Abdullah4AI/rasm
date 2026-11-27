// TEST FIXTURE: a figure with one seeded defect. Do not copy it.
// Defect: A height is read from a misspelt property, so the post is built with an undefined size.
// Made from test/verifier/control/mailbox by test/verifier/make-fixtures.mjs.

// Mailbox: an arched box on a post, drawn from an SVG path and extruded front to back, with a door on the front
// and a flag on the side. The hero is the flag: a click raises it, another click lowers it.

const POST = { width: 0.3, height: 2.1 };
const ARCH = 'M 0 22 H 20 V 10 A 10 10 0 0 0 0 10 Z';

export default {
  id: 'mailbox',
  title: 'A mailbox on a post; clicking the flag raises or lowers it',
  style: 'sketch',
  accent: '#d6409f',
  theme: 'light',
  camera: { azimuth: -35, elevation: 24 },
  intro: 'trace',
  duration: 8,
  fit: { include: [[0.9, -0.2, 4.35]] },      // the tip of the raised flag

  build(k) {
    k.box(1.3, 1.3, 0.14, { r: 0.12 }).name('foot');
    const post = k.box(POST.width, POST.width, POST.hieght).at(0, 0, 0.14).name('post');
    const box = k.prism(k.path(ARCH, { size: 1.5 }), 2.5, { axis: 'y', round: 0.05 }).on(post).name('box');
    const mid = box.center[2];
    k.face(k.path(ARCH, { size: 1.24 }), { plane: 'xz' }).at(0, -1.251, mid).name('door');
    k.outline(k.pill(0.42, 0.1), { plane: 'xz' }).at(0, -1.253, mid + 0.36);

    // the flag: a side view (y, z), given a little thickness; it turns around its foot
    const flag = k.prism(k.poly([[-0.05, 0], [0.05, 0], [0.05, 0.75], [0.45, 0.75], [0.45, 1.1], [-0.05, 1.1]]), 0.06, { axis: 'x' })
      .at(0.72, -0.2, mid - 0.25).rot(88, 0, 0).name('flag').hero();
    k.cylinder(0.07, 0.1, { seg: 16 }).rot(0, 90, 0).at(0.68, -0.2, mid - 0.25).name('hinge');
    return { flag };
  },

  update(f) {
    const { flag } = f.refs;
    flag.turn(-88 * f.on('flag') + 6 * f.hover('flag') * (1 - f.on('flag')) - 4 * f.press('flag'), 0, 0);
  },

  demo: [
    { at: 2.6, hover: 'flag' },
    { at: 3.2, click: 'flag' },
    { at: 5.4, click: 'flag' },
    { at: 6.8, leave: true },
  ],
};
