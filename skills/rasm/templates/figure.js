// __TITLE__
// One object, one hero. Replace the placeholder below: a small console with a push button.
// Rules of the road: no imports, no Math.random or Date.now, everything in update() comes from f.t and f.s.

export default {
  id: '__ID__',
  title: '__TITLE__',                 // what a screen reader says
  style: '__STYLE__',                 // ink | spot | bits | duo | tint | block | xray | dots | sketch
  accent: '#f5821f',
  intro: 'assemble',                  // assemble | trace | wipe | pop | fade | rise | none
  duration: 6,                        // seconds of the scripted loop (demo and video)

  // Make the parts. z is up, the ground is z = 0, the front is -y, the right side is +x.
  build(k) {
    const body = k.box(3, 2, 0.6, { r: 0.3, round: 0.06 }).name('body');
    const well = k.cylinder(0.62, 0.08, { round: 0.02 }).on(body, 0.6, 0).name('well');
    const button = k.cylinder(0.48, 0.3, { round: 0.08 }).on(well).name('button').hero();
    const light = k.cylinder(0.14, 0.05).on(body, -0.9, 0.45).name('light');
    k.outline(k.pill(1.1, 0.16)).on(body, -0.75, -0.45);
    return { button, light };
  },

  // Pose the parts for time f.t. Called every frame, starting again from the rest pose each time.
  update(f) {
    const { button } = f.refs;
    button.offset(0, 0, 0.03 * f.hover('button') - 0.16 * f.press('button') - 0.08 * f.on('button'));
  },

  // A scripted pointer, used for video and for `?demo=1`.
  demo: [
    { at: 2.0, hover: 'button' },
    { at: 2.6, click: 'button' },
    { at: 4.0, click: 'button' },
    { at: 5.0, leave: true },
  ],
};
