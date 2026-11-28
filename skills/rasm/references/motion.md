# Motion

How a figure moves: the clock, `update(f)`, states and springs, intros, the scripted demo, looping, reduced motion.
Every code block on this page is run by the project's test suite, so what it shows is what the engine does.

## The clock

A figure has one clock, `t`, in seconds. **A frame is a pure function of `t` and the list of events** (hovers, presses
and clicks, each stamped with the time it happened). Nothing is integrated frame by frame and nothing is remembered
between frames, so the same `t` always gives the same pixels. That is what `rasm shot`, `rasm video` and `rasm verify`
rely on.

- Live, the clock follows the display. It sleeps while the figure is scrolled out of view or the tab is hidden and
  carries on from the same moment, so a figure below the fold plays its intro when it scrolls into view.
- `fig.seek(t)` stops the clock and draws exactly `t`. `fig.play()` carries on from there. `fig.pause()` stops.
- Inside a figure never use `Math.random()`, `Date.now()`, `performance.now()`, timers, or a variable that changes
  from frame to frame. Derive everything from `f.t` and `f.s`. `rasm verify` fails a figure that draws two different
  pictures for one `t`.

## A complete example

One figure that uses everything below. The other blocks on this page refer to it.

```js figure
// A storage jar. Hover the lid: it lifts a little. Click it: the jar opens or closes, and a tally mark is added.
// Hold it: the lid tilts for as long as it is held.
export default {
  id: 'jar',
  title: 'A storage jar; clicking the lid opens it',
  style: 'spot',
  accent: '#2f6bff',
  intro: { type: 'assemble', dur: 0.6, stagger: 0.14 },
  duration: 12,
  fit: { include: [[0, 0, 4.4]] },             // the lid's highest point, so the frame has room for it

  states: {
    open: { value: 0, k: 120, c: 14 },         // a spring: follows its target with stiffness k and damping c
    tilt: { mode: 'tween', dur: 0.35, ease: 'outCubic' },   // a timed, eased move
    count: { mode: 'step' },                   // jumps
  },

  build(k) {
    const base = k.cylinder(1.6, 0.2, { round: 0.04 }).name('base');
    const jar = k.cylinder(1.1, 2.2, { round: 0.1 }).on(base).name('jar');
    const lid = k.cylinder(1.2, 0.3, { round: 0.08 }).on(jar).name('lid').hero();
    const knob = k.sphere(0.25).on(lid).name('knob').hero('lid');      // the same hero id: lid and knob act as one
    k.outline(k.rrect(1.0, 0.6, 0.1), { plane: 'xz' }).at(0, -1.102, 1.3).name('label')
      .intro({ type: 'trace', delay: 1.3, dur: 0.6 });                 // this part has its own entrance
    const marks = [0, 1, 2].map((i) => k.stroke([[-0.3 + i * 0.3, -1.5, 0.201], [-0.3 + i * 0.3, -1.22, 0.201]]).intro('none'));
    return { lid, knob, marks };
  },

  on: {
    click(id, s) { s.toggle('open'); if (s.target('count') < 3) s.add('count', 1); },
    down(id, s) { s.set('tilt', 1); },
    up(id, s) { s.set('tilt', 0); },
  },

  update(f) {
    const { lid, knob, marks } = f.refs;
    // answers to the pointer: built-in springs of the hero, plus this figure's own states
    const lift = 0.06 * f.hover('lid') - 0.05 * f.press('lid') + 1.2 * f.s.open;
    // motion on the clock alone: one small nod after the intro, skipped for visitors who asked for less motion
    const nod = f.reduced ? 0 : 0.1 * f.pulse(f.t, 2.0, 2.15, 2.2, 2.45, 'outQuad');
    lid.offset(0, 0, lift + nod).turn(14 * f.s.tilt, 0, 0);
    knob.offset(0, 0, lift + nod + 0.12 * f.s.tilt);
    marks.forEach((m, i) => m.alpha(f.s.count > i ? 1 : 0));
  },

  demo: [
    { at: 2.4, hover: 'lid' },
    { at: 3.0, click: 'lid' },
    { at: 4.6, hold: 'lid', dur: 1.2 },
    { at: 6.6, move: [0.2, 0.84] },
    { at: 7.0, turn: [-28, 6], dur: 0.9 },
    { at: 10.2, leave: true },
  ],
};
```

## update(f)

Called for every frame. Each frame starts again from the rest pose made in `build`, so `update` only says how this
moment differs from rest. The frame-time calls on a part add up: `offset(dx, dy, dz)`, `turn(rx, ry, rz)` (degrees,
about the pivot), `grow(sx, sy, sz)`, `alpha(0..1)`, `draw(0..1)`. They refuse `NaN` and `Infinity`.
The calls that set the rest pose and the look (`at`, `move`, `on`, `sit`, `rot`, `scale`, `pivot`, `hide`, `name`,
`hero`, `add` ...) belong to `build` and are refused here, with the name of the call to use instead.

| on `f` | what it is |
|---|---|
| `f.t` | the clock, in seconds |
| `f.s.<name>` | the value of a state now (a name that was never used reads 0) |
| `f.hover(id)`, `f.press(id)`, `f.on(id)` | built-in springs of a hero, 0..1: under the pointer, held down, a toggle that every click flips |
| `f.clicks(id)` | how many times the hero has been clicked (a whole number) |
| `f.since(id)` | seconds since the hero was last clicked; `Infinity` before the first click. The clock of a one-shot sequence: `const dt = f.since('rocket'); rocket.offset(0, 0, dt < 2 ? 3 * f.pulse(dt, 0, 0.8, 1.2, 2) : 0);` |
| | `id` is the id of a hero, a string. Anything else (no id, a misspelt id, the part itself) is an error that lists the figure's heroes |
| `f.refs`, `f.parts.<name>` | what `build` returned; every named part |
| `f.intro` | 0..1 through the intro, 1 once it is over (it counts back down in a loop's ending) |
| `f.reduced` | true when the visitor asked for less motion |
| `f.demo`, `f.duration` | true while the scripted demo drives; the length of the loop |
| `f.ramp(t, t0, t1, ease)` | 0 before `t0`, 1 after `t1`, eased between (`t1 <= t0` is a step) |
| `f.pulse(t, t0, t1, t2, t3, ease)` | rises over `t0..t1`, holds, falls over `t2..t3` |
| `f.clamp(v, lo, hi)`, `f.lerp(a, b, k)`, `f.ease.<name>(k)` | helpers |

Eases: `linear inQuad outQuad inOutQuad inCubic outCubic inOutCubic outQuart outExpo outBack inBack outElastic
outBounce soft`, or any function of 0..1. `soft` is the house curve, CSS `cubic-bezier(0.32, 0.72, 0, 1)`: a quick
start and a long soft landing. An unknown name is an error that lists these.

## States and springs

A state is a named number that events push around. Its value at any time is computed from the events, so it can be
replayed and scrubbed. Declare states in `states`; change them in the `on` handlers through `s`.

| declaration | behaviour |
|---|---|
| `{ value: 0, k: 170, c: 20 }` | spring: follows its target with stiffness `k` and damping `c` (these are the defaults). It overshoots when `c < 2 * sqrt(k)`. `k: 520, c: 30` is a quick press, `k: 70, c: 17` a slow settle. |
| `{ mode: 'tween', dur: 0.5, ease: 'soft' }` | each change starts an eased move of `dur` seconds from wherever the value is |
| `{ mode: 'step' }` | jumps |
| `0.5` | short for `{ value: 0.5 }` |

| in a handler | effect at the time of the event |
|---|---|
| `s.set(name, v)` | new target |
| `s.toggle(name)` | 0 becomes 1, anything above 0.5 becomes 0 |
| `s.add(name, n)` | target plus `n` (default 1) |
| `s.kick(name, v)` | add velocity to a spring (default 6): a nudge that swings back |
| `s.tap(name, to, hold)` | go to `to` (1) now and back after `hold` seconds (0.14) |
| `s.target(name)`, `s.get(name)`, `s.t` | the target, the value, the time |

Handlers are `on.hover`, `on.leave`, `on.down`, `on.up`, `on.click`, each `(id, s)`. A hero also has four built-in
states that need no handler: `f.hover(id)`, `f.press(id)`, `f.on(id)`, `f.clicks(id)`. See `interaction.md`.

## Intros

`intro: 'assemble'` or `intro: { type, dur, stagger, delay, from, dist, out }`.

| type | what happens | order |
|---|---|---|
| `assemble` (default) | each part glides in along `from` (from above) and lands softly, never dipping into what it stands on | ground up |
| `rise` | each part comes up out of what it stands on | ground up |
| `pop` | each part scales up with a small overshoot | ground up |
| `fade` | each part fades in | ground up |
| `trace` | each part is drawn: strokes along their length, solids across; then its faces take colour | ground up |
| `wipe` | one curtain crosses the whole figure from left to right | all at once |
| `none` | everything is there at `t = 0` | |

- **Order.** Parts enter by the height of their lowest point at rest, lowest first, the way the real thing is built;
  parts at one height enter in build order. So give every part its rest position in `build`, not in `update`.
- `dur` is the time one part takes (default 0.6; `trace` 0.9; for `wipe` it is the whole curtain, 1.2). `stagger` is
  the gap between parts (default 0.11, less when there are many, so the queue never takes more than 1.15 s). `delay`
  is the time before the first part (0.15).
- `from` is the direction parts come from in `assemble`, for example `[1, 0, 0]`. `dist` is how far. By default it is
  12% of the figure's size and shortened where needed so that no part starts outside the frame's padding. A `dist` you
  set yourself is used as it is: check it with `rasm verify`.
- **One part on its own.** `part.intro('pop')` or `part.intro({ type, delay, dur, from, dist })`. With a `delay` the
  part leaves the queue and enters at that time. `part.intro('none')` is there from the start. A group with `.intro()`
  enters as one piece.
- **Faces never arrive before their lines.** In the moving intros a part is see-through until its lines are half in.
  In the drawn intros (`trace`, `wipe`, `fade`) faces hide what is behind them from the start, so only lines that end
  up visible are ever drawn.
- **The stage.** With a moving intro the grid and the footprint come first and the parts land on them. With a drawn
  intro they come last.
- `fig.introEnd` is the time at which everything has settled.

## The scripted demo

`demo` is a list of steps for a drawn cursor. It drives the same handlers a real pointer drives, it is what
`rasm video` records, and it plays in a page with `?demo=1`.

| step | what the cursor does |
|---|---|
| `{ at: 2.4, hover: 'lid' }` | arrives on the hero at `at`; the hover starts then |
| `{ at: 3, click: 'lid' }` | clicks at `at` (it travels there first if it is somewhere else) |
| `{ at: 4.6, hold: 'lid', dur: 1.2 }` | presses at `at`, lets go and clicks `dur` later (default 0.8) |
| `{ at: 6.6, move: [0.2, 0.84] }` | goes to a point of the frame, `[0, 0]` top left to `[1, 1]` bottom right, leaving any hero. `move: 'lid'` is the same as `hover` |
| `{ at: 7, turn: [-28, 6], dur: 0.9, stay: 0.7 }` | drags the view by these degrees of azimuth and elevation over `dur`, keeps it for `stay`, then it eases back. Limits are those of a real drag: -38..38 and -16..22. `from: [x, y]` chooses where the drag starts |
| `{ at: 10.2, leave: true }` | lets go of the hero and glides out of the frame |

- `at` is when the cursor **arrives**. It sets off 0.6 s earlier (0.75 s for its first entrance, from below the
  frame), or as soon as the step before has finished. It lands on a point where the hero is really visible and follows
  the hero if the hero moves.
- A hero made of several parts is aimed at its middle. To choose the part, add `aim` with its name to a `hover`,
  `click`, `hold` or `move`: `{ at: 3.8, click: 'wheels', aim: 'pedal' }`. Going from one part to another of the
  same hero moves the cursor and fires no events; a wrong name, or a part of another hero, is an error.
- A step cannot start before the one before it has finished, and nothing may run past `duration`. Both are errors
  that say which time to use instead, as are unknown hero ids and misspelt keys. Leave `duration` out and the loop
  is made long enough for the demo and the loop's ending, so there is no sum to do.
- `cursor: 'hand'` (default), `'arrow'`, or `false` for no drawn cursor. Also `?cursor=arrow`.
- The page hears scripted steps as `rasm:hover`, `rasm:click` and so on, with `source: 'demo'`, as the clock passes them.
- A real pointer ends the demo at once and the figure is live.

## Looping

In a demo the clock starts again at `duration`. The loop has no jump: during the last moments (`out` seconds, by default
45% of the intro's length, between 0.45 and 0.9 s) the intro runs backwards, every state eases back to where it
started, any camera turn returns and the cursor is gone. **The frame at `t = duration` is identical to the frame at
`t = 0`**, pixel for pixel, so an exported video loops cleanly too.

- Leave room: the last step should end before `duration - out`. If it does not, the figure still loads and
  `fig.inspect().warnings` says what to change.
- `intro: { type: 'assemble', out: 1.2 }` changes the length of the ending. `out: false` makes the loop cut straight
  back to `t = 0`: that is **not** seamless, the picture jumps from the last pose to the empty first frame.
- `mount(el, def, { demo: true, loop: false })` or `?demo=1&loop=0` plays the demo once and leaves the figure as it is.

## Reduced motion

When the visitor has asked for less motion (`prefers-reduced-motion: reduce`), or with `?reduced=1` or
`mount(el, def, { reduced: true })`, the very first frame is the settled drawing: no intro, and the demo does not
play by itself. The hero still answers the pointer. Use `f.reduced` to drop decorative motion of your own, as the
example does.

## Looking at it

```sh
rasm shot <dir> -o intro.png --t 0.6
rasm shot <dir> -o demo.png --t 3.1 --demo
```

`rasm` stands for `node "<this skill folder>/scripts/rasm.mjs"`; SKILL.md shows how to make it a command in bash and zsh.
`--t` freezes the clock at that second; `--demo` turns the scripted cursor on. Shoot several times across the intro
and across each demo step and read the pictures: order, overlap, a part leaving the frame, the cursor missing the hero.
