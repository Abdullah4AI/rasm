# Recipes

Small complete figures for the moves that come up again and again. Each one is a whole `figure.js`; copy the
pattern, not the object. Every block on this page goes through `rasm verify` in the project's test suite and
must pass with no failure and no warning, so what is here works as it stands.

## A hinged lid (pivot, toggle, fit, a child that stands on its parent)

The pivot goes on the hinge line. The open pose reaches outside the rest silhouette, so the far corner is listed
in `fit.include`. The knob is stood on the lid with `.on()` and then added to it: it stays where it stands and
rides with the lid from then on. No height is typed anywhere.

```js
export default {
  id: 'recipe-lid',
  title: 'A box whose lid opens when clicked',
  style: 'spot',
  fit: { include: [[0, 1.6, 3.4]] },
  build(k) {
    const body = k.box(3, 2.2, 1.4, { r: 0.2 }).name('body');
    const lid = k.box(3.1, 2.3, 0.3, { r: 0.22, round: 0.06 }).on(body).name('lid').hero();
    lid.pivot(0, 1.15, 0);                                  // back edge of the lid, at its base
    const knob = k.cylinder(0.22, 0.2, { round: 0.05 }).on(lid, 0, -0.6);   // on the lid, towards the front
    lid.add(knob);                                          // a child rides with its parent
    k.box(0.5, 0.12, 0.5, { r: 0.05 }).at(0, -1.16, 0.5);   // a latch on the front
    k.outline(k.rrect(2.4, 0.7, 0.1), { plane: 'yz' }).at(1.502, 0, 0.7);
    return { lid };
  },
  update(f) {
    f.refs.lid.turn(-(62 * f.on('lid') + 4 * f.hover('lid')), 0, 0);
  },
  demo: [{ at: 1.8, hover: 'lid' }, { at: 2.3, click: 'lid' }, { at: 4.0, click: 'lid' }, { at: 5.0, leave: true }],
};
```

## A drawer that slides (offset, a state with a tween)

A named state gives you control over the easing; set it from `on.click`.

```js
export default {
  id: 'recipe-drawer',
  title: 'A cabinet with a drawer that slides out',
  style: 'duo',
  duration: 6,
  fit: { include: [[0, -3.0, 1.2]] },
  states: { open: { mode: 'tween', dur: 0.6, ease: 'soft' } },
  build(k) {
    const body = k.box(3, 2.2, 2.6, { r: 0.12 }).name('cabinet');
    k.box(3.2, 2.4, 0.16, { r: 0.14 }).on(body);
    const drawer = k.group().name('drawer');
    const front = k.box(2.6, 0.16, 0.9, { r: 0.06 }).at(0, -1.12, 1.35);
    const pull = k.prism(k.pill(0.9, 0.16), 0.1, { axis: 'y', round: 0.03 }).at(0, -1.25, 1.8);
    const tray = k.box(2.4, 1.9, 0.7, { r: 0.05 }).at(0, -0.1, 1.4);
    drawer.add(front, pull, tray);
    front.hero('drawer'); pull.hero('drawer');             // two parts, one hero
    k.outline(k.rrect(2.6, 0.9, 0.06), { plane: 'xz' }).at(0, -1.102, 0.55 + 0.45);
    for (const x of [-1.2, 1.2]) for (const y of [-0.85, 0.85]) k.cylinder(0.12, 0.14).at(x, y, 0).sit(-0.14);
    return { drawer };
  },
  on: { click(id, s) { s.toggle('open'); } },
  update(f) {
    f.refs.drawer.offset(0, -(1.5 * f.s.open + 0.06 * f.hover('drawer')), 0);
  },
  demo: [{ at: 1.9, hover: 'drawer' }, { at: 2.4, click: 'drawer' }, { at: 4.2, click: 'drawer' }, { at: 5.2, leave: true }],
};
```

## A dial with steps (a ring of marks, counting clicks, a spring)

`f.clicks(id)` jumps; a spring state follows it smoothly and overshoots a little, like a real detent.
`k.ringOf` turns each part it is given about the vertical axis, so twelve ticks built in one place come out round
the dial. The grip and its mark are stood on what they belong to and added to it, innermost first.

```js
export default {
  id: 'recipe-dial',
  title: 'A timer dial that turns one step per click',
  style: 'ink',
  states: { step: { value: 0, k: 140, c: 13 } },
  build(k) {
    const body = k.box(3.2, 3.2, 0.7, { r: 0.5, round: 0.08 }).name('body');
    k.ringOf(12, () => k.stroke([[1.22, 0, 0], [1.4, 0, 0]])).on(body).move(0, 0, 0.002);   // a hair above the top
    const dial = k.cylinder(0.95, 0.42, { round: 0.1 }).on(body).name('dial').hero();
    const grip = k.box(0.24, 1.5, 0.2, { r: 0.1, round: 0.05 }).on(dial);
    const mark = k.stroke([[0, 0, 0], [0, 0.35, 0]]).on(grip, 0, 0.5).move(0, 0, 0.004);     // near one end of the grip
    grip.add(mark);
    dial.add(grip);                                         // the grip brings its mark along
    return { dial };
  },
  on: { click(id, s) { s.add('step', 1); } },
  update(f) {
    f.refs.dial.turn(0, 0, -30 * f.s.step - 3 * f.hover('dial'));
  },
  demo: [{ at: 1.8, hover: 'dial' }, { at: 2.3, click: 'dial' }, { at: 3.0, click: 'dial' }, { at: 3.7, click: 'dial' }, { at: 4.8, leave: true }],
};
```

## One click plays a sequence (`f.since`, pulses)

A press that comes down once, a rocket that lifts off and lands, an arm that digs: the click starts a clock, and
`update` reads the pose from it. `f.since(id)` is that clock: the seconds since the hero was last clicked, and
`Infinity` before the first click. Write the sequence so that it ends in the rest pose (pulses, ramps that come
back): then "never clicked" and "finished" are the same picture, and a looping video closes by itself. Make the
loop (`duration`, or the last demo step) long enough for the sequence to finish.

```js
export default {
  id: 'stamp-press',
  title: 'A press that stamps once each time it is clicked',
  style: 'spot',
  accent: '#f5821f',

  build(k) {
    const base = k.box(3.2, 2.2, 0.3, { r: 0.2 }).name('base');
    k.box(0.4, 0.4, 2.4).on(base, 0, 0.8).name('post');
    k.box(0.5, 1.6, 0.3).at(0, 0.2, 2.1).name('arm');                      // passes through the post
    k.cylinder(0.12, 0.85).at(0, -0.5, 1.25).name('shaft');               // hidden inside the ram until it goes down
    const ram = k.cylinder(0.45, 0.9, { round: 0.05 }).at(0, -0.5, 1.2).name('ram').hero();
    k.cylinder(0.6, 0.12).on(base, 0, -0.5).name('pad');
    return { ram };
  },

  update(f) {
    const t = f.since('ram');                        // seconds since the last click; Infinity before the first
    // f.pulse(t, t0, t1, t2, t3) rises from t0 to t1 and falls from t2 to t3: down fast, a short hold, back up
    const down = f.pulse(t, 0, 0.25, 0.45, 0.95);
    f.refs.ram.offset(0, 0, 0.04 * f.hover('ram') - 0.75 * down);
  },

  demo: [{ at: 2.0, hover: 'ram' }, { at: 2.6, click: 'ram' }, { at: 4.2, click: 'ram' }, { at: 5.6, leave: true }],
};
```

A wheel that turns a few times and stops is the same idea with whole turns, so the end is the rest pose again:
`wheel.turn(0, 720 * f.ease.outCubic(f.clamp(f.since('wheel') / 2.5)), 0)`. A click while it is playing starts
the sequence again from its beginning. For a state that should stay (a door left open) use `f.on(id)` instead.

## Something that keeps turning (the clock, a sum over time, reduced motion)

Motion that only depends on the clock is one line: `wheel.turn(0, 0, 40 * f.t)`. Motion that can be switched on and
off is not, because the angle is the speed added up over time, and a frame cannot remember the frame before it.
**Never write `f.t * rate * f.s.speed`**: when the speed falls, that product falls too, and the thing runs backwards.
Instead each click writes down, in step states, the moment, and the angle and the speed at that moment; `update`
carries on from there by the clock. Respect `f.reduced`: hold still for people who asked for less motion.

The rotor shows the rule "one axis per part": it is built lying flat, where a ring is natural, and only ever turns
about its own vertical axis; the group that holds it is laid down to face the front.

```js
const RATE = 400;      // degrees a second at full speed
const LAG = 0.4;       // seconds to gain or lose about two thirds of the speed

/** The angle and the speed at time t, continued from what the last click wrote down. */
function spin(t, s) {
  const dt = Math.max(0, t - s.since), left = Math.exp(-dt / LAG);
  return {
    speed: s.goal + (s.speed - s.goal) * left,
    angle: s.angle + RATE * (s.goal * dt + (s.speed - s.goal) * LAG * (1 - left)),
  };
}

export default {
  id: 'recipe-fan',
  title: 'A desk fan; clicking the button switches it on and off',
  style: 'spot',
  duration: 8,
  states: { since: { mode: 'step' }, angle: { mode: 'step' }, speed: { mode: 'step' }, goal: { mode: 'step' } },
  build(k) {
    const base = k.cylinder(1.1, 0.25, { round: 0.06 }).name('base');
    const button = k.cylinder(0.2, 0.12, { round: 0.04 }).on(base, 0, -0.65).name('button').hero();
    k.cylinder(0.16, 2.0).on(base, 0, 0.2).name('post');
    const head = k.group().at(0, 0.2, 2.6);                 // the motor's axis; what follows is in the head's own space
    const motor = k.prism(k.circle(0.42, 28), 0.7, { axis: 'y', round: 0.08 }).at(0, 0.2, 0);
    const cage = k.prism(k.ring(1.25, 1.12, 40), 0.3, { axis: 'y' }).at(0, -0.3, 0);
    const rotor = k.ringOf(3, () => k.prism(k.ellipse(0.5, 0.26, 24), 0.05, { rim: false }).at(0.55, 0, 0)).name('rotor');
    rotor.add(k.cylinder(0.16, 0.14, { seg: 20 }));         // the hub
    const facing = k.group(rotor).rot(90, 0, 0).at(0, -0.3, 0);
    head.add(motor, cage, facing);
    return { rotor, button };
  },
  on: {
    click(id, s) {
      const now = spin(s.t, { since: s.target('since'), angle: s.target('angle'), speed: s.target('speed'), goal: s.target('goal') });
      s.set('since', s.t); s.set('angle', now.angle); s.set('speed', now.speed); s.toggle('goal');
    },
  },
  update(f) {
    const { rotor, button } = f.refs;
    button.offset(0, 0, -0.07 * f.press('button') - 0.03 * f.on('button'));
    if (!f.reduced) rotor.turn(0, 0, spin(f.t, f.s).angle);
  },
  demo: [{ at: 1.8, hover: 'button' }, { at: 2.3, click: 'button' }, { at: 5.0, click: 'button' }, { at: 5.8, leave: true }],
};
```

A recorded loop ends where it began only if the fan has stopped in a pose that looks like the rest pose. Here it
does: it runs for 2.7 s at 400 degrees a second, 1080 degrees in all (what it loses while it gains speed it makes
up while it coasts), and three blades look the same every 120 degrees.

## A cable (tube through points)

`k.tube` takes absolute points and smooths the path. End it inside the things it connects.

```js
export default {
  id: 'recipe-cable',
  title: 'A plug on a cable beside a wall socket',
  style: 'bits',
  theme: 'dark',
  fit: { include: [[0.2, -0.2, 1.2]] },
  build(k) {
    k.box(3.4, 0.3, 2.6, { r: 0.1 }).at(0, 1.2, 0).name('wall');
    k.prism(k.rrect(1.3, 1.3, 0.2), 0.08, { axis: 'y', round: 0.03 }).at(0, 1.01, 1.3).name('socket');
    for (const x of [-0.22, 0.22]) k.outline(k.pill(0.1, 0.32), { plane: 'xz' }).at(x, 0.968, 1.3);
    const plug = k.group().name('plug').at(0.2, -0.9, 0.3);
    const head = k.prism(k.rrect(0.8, 0.5, 0.14), 0.7, { axis: 'y', round: 0.06 });
    const pins = [-0.2, 0.2].map((x) => k.box(0.06, 0.3, 0.2).at(x, 0.35, -0.1));
    plug.add(head, ...pins);                                // placed with at(): read in the plug's own space
    head.hero('plug');
    k.tube([[0.2, -1.25, 0.3], [0.3, -1.9, 0.14], [1.2, -2.2, 0.1], [2.2, -1.5, 0.1], [2.6, -0.4, 0.1]], 0.09).name('cable');
    return { plug };
  },
  update(f) {
    const p = f.refs.plug;
    p.offset(-0.2 * f.on('plug'), 1.45 * f.on('plug'), 1.0 * f.on('plug') + 0.05 * f.hover('plug'));
  },
  demo: [{ at: 1.9, hover: 'plug' }, { at: 2.4, click: 'plug' }, { at: 4.4, click: 'plug' }, { at: 5.2, leave: true }],
};
```

## A turned object (lathe)

Anything round about a vertical axis is a profile of `[radius, z]` points. A cap separate from the body is another
lathe that sits on it.

```js
export default {
  id: 'recipe-bottle',
  title: 'A bottle whose cap lifts off',
  style: 'tint',
  accent: '#2f6bff',
  fit: { include: [[0, 0, 5.4]] },
  build(k) {
    const body = k.lathe([[0.95, 0], [1.0, 0.12], [1.0, 2.1], [0.85, 2.6], [0.42, 3.2], [0.36, 3.5], [0.36, 3.9]], { seg: 48 }).name('body');
    k.outline(k.rrect(1.3, 1.1, 0.12), { plane: 'xz' }).at(0, -1.0, 1.2);          // a label area, facing front
    k.outline(k.circle(0.6, 32)).at(0, 0, 0.002).tone('detail');                  // the foot ring, seen through nothing
    k.torus(1.0, 0.035, { seg: 48, tube: 8 }).at(0, 0, 2.06);                     // a moulded shoulder ring
    const cap = k.lathe([[0.44, 0], [0.46, 0.08], [0.46, 0.46], [0.4, 0.55]], { seg: 32 }).on(body).name('cap').hero();
    cap.move(0, 0, -0.32);                                                        // down over the neck
    k.torus(0.4, 0.05, { seg: 32, tube: 10 }).at(0, 0, 3.46);
    return { cap };
  },
  update(f) {
    const open = f.on('cap');
    f.refs.cap.offset(0, 0, 0.9 * open + 0.05 * f.hover('cap')).turn(0, 0, 200 * open);
  },
  demo: [{ at: 1.7, hover: 'cap' }, { at: 2.2, click: 'cap' }, { at: 4.0, click: 'cap' }, { at: 4.9, leave: true }],
};
```

## A silhouette from path data (SVG path, holes, strokes that draw on)

`k.path` takes SVG path data; inner loops become holes. Strokes reveal along their length with `.draw(p)`.

```js
export default {
  id: 'recipe-key',
  title: 'A key; hovering it draws the teeth guide',
  style: 'ink',
  build(k) {
    const outline = k.path('M0 0 a14 14 0 1 1 0 28 a14 14 0 1 1 0 -28 Z M0 8 a6 6 0 1 0 0 12 a6 6 0 1 0 0 -12 Z', { size: 1.9 });
    k.prism(outline, 0.22, { round: 0.04 }).name('bow');
    const blade = k.prism(k.poly([[0, -0.22], [2.6, -0.22], [2.9, 0], [2.6, 0.22], [2.2, 0.22], [2.0, 0.05], [1.7, 0.22], [1.4, 0.22], [1.2, 0.08], [0.9, 0.22], [0, 0.22]]), 0.16).at(0.85, 0, 0.03).name('blade').hero();
    const guide = k.stroke([[0.9, -0.34, 0.2], [3.7, -0.34, 0.2]]).dash(5, 4);
    k.box(0.9, 0.6, 0.06, { r: 0.12 }).at(-1.9, 0.5, 0).name('tag');
    k.tube([[-0.5, 0.2, 0.11], [-1.0, 0.7, 0.2], [-1.6, 0.6, 0.1]], 0.03, { seg: 8 });
    return { blade, guide };
  },
  update(f) {
    f.refs.blade.offset(0.25 * f.on('blade'), 0, 0.03 * f.hover('blade'));
    f.refs.guide.draw(f.clamp(f.hover('blade') * 1.2));
  },
  demo: [{ at: 1.7, hover: 'blade' }, { at: 2.6, click: 'blade' }, { at: 4.0, click: 'blade' }, { at: 4.8, leave: true }],
};
```

## Repeats (grid, a family of heroes, per-part intro)

Dense repeats stay calm with simple parts: no fillet, `rim: false`. `k.grid` puts each part on its cell, so the
function only builds one key; the whole pad is then stood on the body like a single part. Keys that each answer on
their own take numbered hero ids and count as one family.

```js
export default {
  id: 'recipe-keypad',
  title: 'A keypad; any key can be pressed',
  style: 'spot',
  intro: { type: 'pop', stagger: 0.03 },
  build(k) {
    const body = k.box(2.6, 3.4, 0.4, { r: 0.3, round: 0.06 }).name('body');
    k.face(k.rrect(2.0, 0.6, 0.1)).on(body, 0, 1.15).name('screen');
    const keys = [];
    const pad = k.grid(3, 4, 0.66, 0.56, (i, j) => {
      const key = k.box(0.5, 0.4, 0.14, { r: 0.08, taper: 0.03, rim: false }).name(`key-${j * 3 + i}`).hero(`key-${j * 3 + i}`);
      keys.push(key);
      return key;
    });
    pad.on(body, 0, -0.45);                                 // the group stands on the body, shifted to the front
    return { keys };
  },
  update(f) {
    f.refs.keys.forEach((key, n) => key.offset(0, 0, 0.02 * f.hover(`key-${n}`) - 0.08 * f.press(`key-${n}`)));
  },
  demo: [{ at: 2.0, click: 'key-10' }, { at: 2.6, click: 'key-4' }, { at: 3.2, click: 'key-7' }, { at: 4.2, leave: true }],
};
```
