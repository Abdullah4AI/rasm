// __TITLE__
// A starting point: a small console with one push button and a status light. Replace the parts with your own object.
// The rules: one module, no imports, no Math.random or Date.now. Every frame comes from the clock f.t and the states.

export default {
  id: '__ID__',
  title: '__TITLE__',                 // what a screen reader says: name the object and what it does
  style: '__STYLE__',                 // ink | spot | bits | duo | tint | block | xray | dots | sketch
  accent: '#f5821f',                  // the one colour; the style derives every other tone from it
  intro: 'assemble',                  // assemble | trace | wipe | pop | fade | rise | none
  duration: 6,                        // seconds of the scripted loop (demo and video)

  // Make the parts. z is up, the ground is z = 0, the front is -y, the right side is +x. Units are your own.
  build(k) {
    const body = k.box(3, 2, 0.6, { r: 0.3, round: 0.06 }).name('body');
    const well = k.cylinder(0.62, 0.08, { round: 0.02 }).on(body, 0.6, 0).name('well');
    // The hero: the one part that takes the accent colour and answers hover and click.
    const button = k.cylinder(0.48, 0.3, { round: 0.08 }).on(well).name('button').hero();
    // Quiet detail: a status light with a lamp that glows when the button is on, and a label slot.
    const light = k.cylinder(0.14, 0.05).on(body, -0.9, 0.45).name('light');
    const lamp = k.face(k.circle(0.09)).on(light).accent().name('lamp');
    k.outline(k.pill(1.1, 0.16)).on(body, -0.75, -0.45).name('slot');
    return { button, lamp };            // handed to update() as f.refs
  },

  // Pose the parts for time f.t. It runs every frame and starts from the rest pose each time: keep no memory here.
  update(f) {
    const { button, lamp } = f.refs;
    // f.hover, f.press and f.on go smoothly from 0 to 1 for a hero; f.on flips with every click.
    button.offset(0, 0, 0.03 * f.hover('button') - 0.16 * f.press('button') - 0.08 * f.on('button'));
    lamp.alpha(f.on('button'));
  },

  // A scripted pointer, used for video and for `?demo=1`. Times are in seconds; the ids are hero ids.
  demo: [
    { at: 2.0, hover: 'button' },
    { at: 2.6, click: 'button' },
    { at: 4.0, click: 'button' },
    { at: 5.0, leave: true },
  ],
};
