// Window box: a sash window above a planter with three flowers. Names such as `window`, `top` and `parent` are the
// figure's own variables here, not the page's. The hero is the lower sash: a frame and a pane that share one hero id.
// Hovering sends a breeze through the flowers, and a click slides the sash up or down.

export default {
  id: 'window-box',
  title: 'A sash window with a flower box; clicking the lower sash slides it open',
  style: 'ink',
  accent: '#3e63dd',
  theme: 'dark',
  camera: { azimuth: -62, elevation: 14 },
  intro: 'fade',
  duration: 8,
  states: { breeze: { k: 40, c: 6 } },

  build(k) {
    // the opening: front views with a hole, given depth
    const window = k.prism(k.rect(3.2, 4.2).hole(k.rect(2.6, 3.6)), 0.4, { axis: 'y' }).at(0, 0, 2.3).name('frame');
    const top = k.box(3.7, 0.7, 0.16).at(0, -0.05, 4.4).name('lintel');
    k.box(3.7, 0.8, 0.14).at(0, -0.15, 0.06).name('sill');
    k.sweep(k.ngon(6, 0.05), [[-1.75, -0.32, 4.25], [1.75, -0.32, 4.25]], { smooth: false }).name('rod');
    k.prism(k.rect(2.56, 1.76).hole(k.rect(2.2, 1.4)), 0.1, { axis: 'y' }).at(0, 0.08, 3.2).name('upper-sash');

    // the lower sash: two parts that act as one hero
    const parent = k.group().at(0, -0.08, 1.4);
    parent.add(
      k.prism(k.rect(2.56, 1.76).hole(k.rect(2.2, 1.4)), 0.1, { axis: 'y' }).name('lower-sash').hero('sash'),
      k.face(k.rect(2.2, 1.4), { plane: 'xz' }).name('pane').hero('sash'),
      k.outline(k.pill(0.5, 0.08), { plane: 'xz' }).at(0, -0.06, -0.72),
    );

    // the planter keeps its own colour in every style, and three flowers lean in the breeze
    k.box(3.0, 0.6, 0.5, { r: 0.08 }).at(0, -0.85, -0.5).fillWith('#b4552d').name('planter');
    const flowers = [-0.9, 0, 0.9].map((x, i) => {
      const flower = k.group().at(x, -0.85, 0);
      flower.add(
        k.tube([[0, 0, 0], [0.04, 0, 0.3], [0, 0, 0.6]], 0.025, { seg: 8, steps: 4 }),
        k.group(...[0, 1, 2, 3, 4].map((j) => { const a = (j / 5) * 2 * Math.PI; return k.sphere(0.08, { seg: 12 }).at(0.12 * Math.cos(a), 0, 0.6 + 0.12 * Math.sin(a)); })),
        k.sphere(0.07, { seg: 12 }).at(0, 0, 0.53).name(`flower-${i + 1}`),
      );
      return flower;
    });
    return { window, top, sash: parent, flowers };
  },

  on: {
    hover(id, s) { s.set('breeze', 1); },
    leave(id, s) { s.set('breeze', 0); },
    click(id, s) { s.kick('breeze', 4); },
  },

  update(f) {
    const { sash, flowers } = f.refs;
    sash.offset(0, 0, 1.45 * f.on('sash') + 0.05 * f.hover('sash') - 0.04 * f.press('sash'));
    flowers.forEach((flower, i) => flower.turn(0, (7 + 2 * i) * f.s.breeze, 0));
  },

  demo: [
    { at: 2.4, hover: 'sash' },
    { at: 3.2, click: 'sash' },
    { at: 5.4, click: 'sash' },
    { at: 6.8, leave: true },
  ],
};
