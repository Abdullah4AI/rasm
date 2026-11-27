# Recipes

Small complete figures for the moves that come up again and again. Each one is a whole `figure.js` that passes
`rasm verify`; copy the pattern, not the object. Every block on this page is loaded by the test suite, so if it
is here, it runs.

## A hinged lid (pivot, toggle, fit)

The pivot goes on the hinge line. The open pose reaches outside the rest silhouette, so the far corner is listed
in `fit.include`.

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
    const knob = k.cylinder(0.22, 0.2, { round: 0.05 }).on(lid, 0, -0.6);
    lid.add(knob.at(0, -0.6, 0.3));                         // a child rides with its parent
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

## A dial with steps (counting clicks, a spring)

`f.clicks(id)` jumps; a spring state follows it smoothly and overshoots a little, like a real detent.

```js
export default {
  id: 'recipe-dial',
  title: 'A timer dial that turns one step per click',
  style: 'ink',
  states: { step: { value: 0, k: 140, c: 13 } },
  build(k) {
    const body = k.box(3.2, 3.2, 0.7, { r: 0.5, round: 0.08 }).name('body');
    const ticks = k.group();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      ticks.add(k.stroke([[Math.cos(a) * 1.22, Math.sin(a) * 1.22, 0], [Math.cos(a) * 1.4, Math.sin(a) * 1.4, 0]]));
    }
    ticks.at(0, 0, 0.702);
    const dial = k.cylinder(0.95, 0.42, { round: 0.1 }).on(body).name('dial').hero();
    const grip = k.box(0.24, 1.5, 0.2, { r: 0.1, round: 0.05 }).on(dial);
    const mark = k.stroke([[0, 0.35, 0], [0, 0.7, 0]]).at(0, 0, 0.205);
    grip.add(mark);
    dial.add(grip.at(0, 0, 0.42));
    return { dial };
  },
  on: { click(id, s) { s.add('step', 1); } },
  update(f) {
    f.refs.dial.turn(0, 0, -30 * f.s.step - 3 * f.hover('dial'));
  },
  demo: [{ at: 1.8, hover: 'dial' }, { at: 2.3, click: 'dial' }, { at: 3.0, click: 'dial' }, { at: 3.7, click: 'dial' }, { at: 4.8, leave: true }],
};
```

## Something that keeps turning (the clock, reduced motion)

Continuous motion comes straight from `f.t`. Respect `f.reduced`: hold still for people who asked for less motion.

```js
export default {
  id: 'recipe-fan',
  title: 'A desk fan; clicking the button switches it on and off',
  style: 'spot',
  states: { speed: { value: 0, k: 14, c: 7.5 }, angle: { mode: 'step' } },
  build(k) {
    const base = k.cylinder(1.1, 0.25, { round: 0.06 }).name('base');
    const button = k.cylinder(0.2, 0.12, { round: 0.04 }).on(base, 0, -0.65).name('button').hero();
    const post = k.cylinder(0.16, 2.0).on(base, 0, 0.2);
    const head = k.group().at(0, 0.2, 2.6);
    const motor = k.prism(k.circle(0.42, 28), 0.7, { axis: 'y', round: 0.08 }).at(0, 0.2, 0);
    const cage = k.prism(k.ring(1.25, 1.12, 40), 0.3, { axis: 'y' }).at(0, -0.3, 0);
    const blades = k.group().at(0, -0.3, 0).name('blades');
    for (let i = 0; i < 3; i++) {
      const blade = k.prism(k.ellipse(0.26, 0.5, 24), 0.05, { axis: 'y', rim: false }).at(0, 0, 0.55);
      const arm = k.group(blade).rot(0, i * 120, 0);
      blades.add(arm);
    }
    blades.add(k.prism(k.circle(0.16, 20), 0.14, { axis: 'y' }));
    head.add(motor, cage, blades);
    void post;
    return { blades, button };
  },
  on: { click(id, s) { s.set('speed', s.target('speed') > 0.5 ? 0 : 1); } },
  update(f) {
    const { blades, button } = f.refs;
    button.offset(0, 0, -0.07 * f.press('button') - 0.03 * f.on('button'));
    // spin: integrate speed over time in closed form is not needed; a steady turn scaled by the eased speed reads right
    const spin = f.reduced ? 0 : f.t * 420 * f.s.speed;
    blades.turn(0, spin, 0);
  },
  demo: [{ at: 1.8, hover: 'button' }, { at: 2.3, click: 'button' }, { at: 5.0, click: 'button' }, { at: 5.8, leave: true }],
  duration: 7,
};
```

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
    const wall = k.box(3.4, 0.3, 2.6, { r: 0.1 }).at(0, 1.2, 0).name('wall');
    k.prism(k.rrect(1.3, 1.3, 0.2), 0.08, { axis: 'y', round: 0.03 }).at(0, 1.01, 1.3).name('socket');
    for (const x of [-0.22, 0.22]) k.outline(k.pill(0.1, 0.32), { plane: 'xz' }).at(x, 0.968, 1.3);
    const plug = k.group().name('plug').at(0.2, -0.9, 0.3);
    const head = k.prism(k.rrect(0.8, 0.5, 0.14), 0.7, { axis: 'y', round: 0.06 });
    const pins = [-0.2, 0.2].map((x) => k.box(0.06, 0.3, 0.2).at(x, 0.35, -0.1));
    plug.add(head, ...pins);
    head.hero('plug');
    k.tube([[0.2, -1.25, 0.3], [0.3, -1.9, 0.14], [1.2, -2.2, 0.1], [2.2, -1.5, 0.1], [2.6, -0.4, 0.1]], 0.09).name('cable');
    void wall;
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
    cap.move(0, 0, -0.32);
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
    const bow = k.prism(outline, 0.22, { round: 0.04 }).name('bow');
    const blade = k.prism(k.poly([[0, -0.22], [2.6, -0.22], [2.9, 0], [2.6, 0.22], [2.2, 0.22], [2.0, 0.05], [1.7, 0.22], [1.4, 0.22], [1.2, 0.08], [0.9, 0.22], [0, 0.22]]), 0.16).at(0.85, 0, 0.03).name('blade').hero();
    const guide = k.stroke([[0.9, -0.34, 0.2], [3.7, -0.34, 0.2]]).dash(5, 4);
    const tag = k.box(0.9, 0.6, 0.06, { r: 0.12 }).at(-1.9, 0.5, 0);
    k.tube([[-0.5, 0.2, 0.11], [-1.0, 0.7, 0.2], [-1.6, 0.6, 0.1]], 0.03, { seg: 8 });
    void bow; void tag;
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

Dense repeats stay calm with simple parts: no fillet, `rim: false`. Parts that share a hero id act as one.

```js
export default {
  id: 'recipe-keypad',
  title: 'A keypad; any key can be pressed',
  style: 'spot',
  intro: { type: 'pop', stagger: 0.03 },
  build(k) {
    const body = k.box(2.6, 3.4, 0.4, { r: 0.3, round: 0.06 }).name('body');
    const screen = k.face(k.rrect(2.0, 0.6, 0.1)).on(body, 0, 1.15).name('screen');
    const keys = [];
    const pad = k.grid(3, 4, 0.66, 0.56, (i, j) => {
      const key = k.box(0.5, 0.4, 0.14, { r: 0.08, taper: 0.03, rim: false }).name(`key-${j * 3 + i}`).hero(`key-${j * 3 + i}`);
      keys.push(key);
      return key;
    });
    pad.at(0, -0.45, 0.4);
    void screen;
    return { keys };
  },
  update(f) {
    f.refs.keys.forEach((key, n) => key.offset(0, 0, 0.02 * f.hover(`key-${n}`) - 0.08 * f.press(`key-${n}`)));
  },
  demo: [{ at: 2.0, click: 'key-10' }, { at: 2.6, click: 'key-4' }, { at: 3.2, click: 'key-7' }, { at: 4.2, leave: true }],
};
```
