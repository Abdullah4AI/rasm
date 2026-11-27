// Signal lamp: a housing given as raw triangles (k.mesh), a lens on its front, and two buttons that are both heroes:
// "tap" flashes the lens once, "hold" keeps it lit. The style is the figure's own: spot, with warm paper and ink for
// the light theme and their counterparts for the dark one.

const HOUSING = {
  // a box whose top slopes down towards the front
  positions: [-1.5, -1, 0, 1.5, -1, 0, 1.5, 1, 0, -1.5, 1, 0, -1.5, -1, 1.2, 1.5, -1, 1.2, 1.5, 1, 2, -1.5, 1, 2],
  indices: [0, 2, 1, 0, 3, 2, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7, 4, 5, 6, 4, 6, 7],
};

export default {
  id: 'signal-lamp',
  title: 'A signal lamp with two buttons; one flashes the lens once, the other keeps it lit',
  style: {
    extends: 'spot',
    light: { plate: '#f6f1e7', tones: { contour: { color: '#4a3f35' }, crease: { color: '#8a7b6c' }, detail: { color: '#b3a696' } } },
    dark: { plate: '#14110e', tones: { contour: { color: '#c9bdb0' }, crease: { color: '#8c8175' }, detail: { color: '#63594f' } } },
  },
  accent: '#e54d2e',
  intro: 'pop',
  duration: 8,
  states: { flash: { k: 300, c: 26 }, lit: { k: 200, c: 24 } },

  build(k) {
    k.box(3.6, 3.6, 0.2, { r: 0.3 }).at(0, -0.5, 0).name('base');
    k.mesh({ positions: Float32Array.from(HOUSING.positions), indices: Uint32Array.from(HOUSING.indices) }).at(0, 0.2, 0.2).name('housing');
    k.prism(k.circle(0.5, 36), 0.22, { axis: 'y', round: 0.08 }).at(0, -0.91, 0.82).name('lens');
    const rays = k.strokes([-50, -25, 0, 25, 50].map((deg) => {
      const a = (deg * Math.PI) / 180;
      return [[Math.sin(a) * 0.7, -1.05, 0.82 + Math.cos(a) * 0.7], [Math.sin(a) * 1.05, -1.05, 0.82 + Math.cos(a) * 1.05]];
    }), { tone: 'accent' }).name('rays');
    const tap = k.cylinder(0.3, 0.2, { round: 0.06, seg: 28 }).at(-0.7, -1.75, 0.2).name('tap').hero();
    const hold = k.cylinder(0.3, 0.2, { round: 0.06, seg: 28 }).at(0.7, -1.75, 0.2).name('hold').hero();
    return { rays, tap, hold };
  },

  on: {
    click(id, s) {
      if (id === 'tap') s.tap('flash', 1, 0.3); else s.toggle('lit');
    },
  },

  update(f) {
    const { rays, tap, hold } = f.refs;
    const glow = f.clamp(Math.max(f.s.flash, f.s.lit));
    rays.alpha(glow > 0.03 ? 1 : 0).draw(glow);
    tap.offset(0, 0, 0.02 * f.hover('tap') - 0.1 * f.press('tap'));
    hold.offset(0, 0, 0.02 * f.hover('hold') - 0.1 * f.press('hold') - 0.07 * f.clamp(f.s.lit));
  },

  demo: [
    { at: 2.2, hover: 'tap' },
    { at: 2.8, click: 'tap' },
    { at: 3.8, click: 'tap' },
    { at: 4.8, click: 'hold' },
    { at: 6.4, click: 'hold' },
    { at: 7.2, leave: true },
  ],
};
