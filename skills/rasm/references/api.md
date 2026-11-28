# The figure API

A figure is one ES module with a default export and no imports. The engine validates it and tells you what is
wrong in plain words; `rasm verify` runs it for real.

## The definition

| Field | Type | Default | Meaning |
|---|---|---|---|
| `id` | string | required | starts with a lowercase letter, then lowercase letters, digits and dashes: `'desk-lamp'`. (`rasm new 404-page` writes `'fig-404-page'`) |
| `title` | string | from id | one sentence a screen reader says |
| `style` | name or object | `'ink'` | `ink` `spot` `bits` `duo` `tint` `block` `xray` `dots` `sketch`, or `{ extends, ... }` (see styles.md) |
| `accent` | `'#rrggbb'` | `'#f5821f'` | the one colour; the style derives every other tone |
| `theme` | `'auto'` `'light'` `'dark'` | `'auto'` | auto follows the visitor's system setting |
| `camera` | object | iso | `{ view, azimuth, elevation, zoom }`; views: `iso` `dimetric` `low` `high` `front` `side` `top`. `elevation` is 0 (eye level) to 90 (straight down), `zoom` is above 0 |
| `stage` | object or `false` | grid + footprint | `{ grid: true, false or step, footprint: true, false or margin, seams: false }` (seams: the lines where parts meet) |
| `intro` | name or object | `'assemble'` | `assemble` `trace` `wipe` `pop` `fade` `rise` `none`, or `{ type, dur, stagger, delay, from, dist, out }` |
| `duration` | seconds | fits the intro and the demo | length of the scripted loop (demo, video) |
| `fit` | object | | `{ pad: 0.14, include: [[x, y, z], ...] }`: the free margin on every side, and points the frame must contain (a list of points, even for one) |
| `build(k)` | function | required | make the parts; may return references, given back as `f.refs` |
| `states` | object | | named values that events push and springs smooth (motion.md) |
| `on` | object | | `{ hover(id, s), leave(id, s), down(id, s), up(id, s), click(id, s) }` |
| `update(f)` | function | hero lifts and dips | pose the parts for time `f.t` |
| `demo` | array | | scripted pointer steps: `hover`, `click`, `hold`, `move`, `turn`, `leave` (motion.md) |
| `cursor` | `'hand'` `'arrow'` `false` | `'hand'` | the drawn cursor of the demo |
| `hero` | `false` | | declares a still: no part answers the pointer (use `.accent()` for colour) |
| `aspect` | string | `'4 / 3'` | the frame's shape, width / height (`'1 / 1'`, `'9 / 16'`): what the host element gets when it has no height of its own, and the shape `rasm verify`, `shot` and `sheet` use unless a `--size` is given |
| `seed` | number | 1 | changes the random-looking detail of styles (digits, grain, pencil wobble) |

The module may hold constants and helper functions above the default export (they run once, when it loads);
what it may not do is import, read the clock or the page, or keep a value that changes between frames.

Unknown fields are rejected, so a typo cannot hide. That holds inside the fields too: an unknown setting of
`camera`, `fit`, `stage`, `intro`, `states` or `on` (`camera: { azimut: 20 }`, `on: { press() {} }`), a value of
the wrong shape (`camera: 'front'`, `fit: { include: [0, 0, 5] }`, `stage: 'none'`) and a name that does not exist
(`theme: 'night'`) all stop the figure before `build` runs, with the field, what it takes and often the word that
was meant.

## Space

- **z is up.** The ground is the plane z = 0. x and y lie on the ground.
- With the default camera the viewer stands at the front-right, above. **Front faces -y. Right faces +x.**
  The left (-x) and back (+y) sides are hidden. Put the interesting side toward -y or +x; put the hero where
  the camera sees it.
- Units are free. Keep the whole object about 4 to 8 units across so the default sizes of marks and fillets feel
  right. The frame fits the object automatically.
- Angles are in degrees.

## Parts

`build(k)` creates parts with the kit `k`. Every maker returns a `Part`. There are three kinds:

- **solid**: faces and lines. Faces are painted (by default with the background colour) so near parts hide far ones.
  Solids may touch and overlap freely: the engine draws a seam line where two parts meet or pass through each other.
- **stroke**: lines only (`k.stroke(points)`, `k.outline(shape)`, `k.strokes(list)`). Hides nothing, and cannot be
  the hero. Options: `{ tone, dash }` on all three (the same as `.tone()` and `.dash()`), `{ closed: true }` on
  `k.stroke`, `{ plane: 'xy' | 'xz' | 'yz' }` on `k.outline`. Any other option throws.
- **group**: no geometry (`k.group`, `k.grid`, `k.ringOf`). Its children move, turn, fade and draw with it.

Solids stand on their own origin: a `k.box(2, 1, 3)` spans z 0..3 and is centred in x and y, so `.at(x, y, z)`
places the centre of its base. Makers that read a shape as a front or side view (`k.prism(shape, depth, { axis:
'y' | 'x' })`) and flat things (`k.face`, `k.outline`) are centred on the shape's own origin instead; use `.sit()`
or `.on()` to ground them.

### Placing (build time: sets the rest pose)

| Call | Does |
|---|---|
| `.at(x, y, z)` | put the part's origin there (in its parent's space) |
| `.move(dx, dy, dz)` | shift from where it is |
| `.on(other, dx = 0, dy = 0)` | stand on top of `other`: the lowest point of this part on the top of `other`'s box, centred on it, then shifted. It measures the real geometry of `other` itself (not of its children; of a group, everything in it), so it is exact on a flat top. On a dome or a slope the top of the box is the highest point: a part stood off the middle floats, so lower it with `.move(0, 0, -d)` |
| `.sit(z = 0)` | lift or lower so the lowest point rests at height z |
| `.rot(rx, ry, rz)` | rest rotation in degrees, around the pivot. One angle is simple; for more, see "Rotation order" below |
| `.scale(s)` or `.scale(sx, sy, sz)` | rest scale, around the pivot |
| `.pivot(x, y, z)` | the point, in the part's own space, that rotation and scale use. Put it on the hinge line |

`part.top`, `part.center`, `part.size` and `part.bounds()` read the current world box, so you can compute positions
from parts already placed: `handle.at(body.center[0], body.bounds().min[1] - 0.1, body.top * 0.6)`.
`top` is a number; `center` and `size` are lists `[x, y, z]`; `bounds()` gives `{ min: [x, y, z], max: [x, y, z] }`;
`part.pos` is the rest position of the part's origin in its parent's space. There is no `.height`, `.width`,
`.center.x` or `.size.z`.

Every number given to these calls is checked. One that is written but undefined (`.at(0, 0, body.height)`), a
string (`.rot('90', 0, 0)`), a list (`.at(body.center)`: spread it, `.at(...body.center)`) or `NaN` stops the
figure with the call and the argument named. A number that is left out takes its default: `.at(1, 2)` is
`.at(1, 2, 0)`, `.scale(2)` scales all three axes.

Order matters for `.on()` and `.sit()`: they read the part's bounds at the moment you call them, so rotate and
scale first, then place.

### Rotation order

`.rot(rx, ry, rz)` takes three angles, and the order they are applied in is fixed: the part is turned about **z
first, then y, then x**, each time about the axes of its parent (not about its own, already turned axes). With one
angle there is nothing to think about. With two or three, the numbers often do not mean what they seem to:

```js
const post = k.box(0.4, 0.4, 3).rot(90, 0, 0);            // laid down: it points to the front, y from -3 to 0
const rolled = k.box(0.4, 0.4, 3).rot(90, 0, 30);         // NOT aimed 30 degrees to the side: z comes first, while
                                                          // the post still stands, so it only rolls about its length
const aimed = k.box(0.4, 0.4, 3).rot(90, 30, 0);          // aimed: tipped towards +x first, then laid down
const nested = k.group(k.box(0.4, 0.4, 3).rot(90, 0, 0)).rot(0, 0, 30);   // the same pose, one axis per part
```

`.turn(rx, ry, rz)` in `update` adds its numbers to the rest angles, so it follows the same order: on the post
that was laid down, `turn(0, 0, a)` rolls it, it does not swing it round.

**Prefer one axis per part, and nest groups for compound turns**: lay the part down, put it in a group, turn the
group. Each step can then be read on its own, and a hinge that swings is a group whose single angle you turn.

### Tree

`k.group(a, b, ...)`, `parent.add(child, ...)`. Rotate or move the parent in `update` and the children follow (a lid
with a knob; a wheel with spokes). A child's position is counted from its parent's origin.

To put a child on its parent without typing a height, stand it and add it, in either order:

```js
const body = k.box(3, 2, 1.4);
const lid = k.box(3.1, 2.1, 0.3).on(body);
const knob = k.cylinder(0.2, 0.2).on(lid);   // stood on the lid ...
lid.add(knob);                               // ... and it stays where it stands when the lid takes it in
const peg = k.cylinder(0.1, 0.4);
lid.add(peg);                                // the other order: first a child,
peg.on(lid, 1, 0);                           // then stood on its parent (which is measured without that child)
```

What `add()` does with the place of a child depends on how the child got there:

- a child that was **stood** somewhere, with `.on()` or `.sit()` (and perhaps shifted with `.move()`), keeps its place
  in the world, whatever the parent's position, rotation or scale;
- a child that was given coordinates with `.at()`, or was never placed, has those coordinates read in the parent's
  space. That is how a group is built in its own coordinates:

```js
const head = k.group().at(0, 0.2, 2.6);      // the group's origin
head.add(k.box(1, 1, 1).at(0, 0.5, 0));      // the box ends at 0, 0.7, 2.6
```

A hand-typed `.at()` in world coordinates followed by `add()` to a parent that sits somewhere else is the usual
way a part ends up at twice its height. Use `.on()`, or count from the parent's origin.

`k.grid(nx, ny, dx, dy, (i, j) => part)` makes a centred grid. Build each part where one cell's part would be if the
cell were at the origin; the grid then puts it on its cell by setting its x and y (its height, rotation and scale
are kept). The function is also handed the cell's `x` and `y` as third and fourth arguments, for reference; it
never needs them to place the part (a part placed with them lands on the same cell, once). `return null` leaves
a cell empty. To shift a part inside its cell, return a group that holds it.

`k.ringOf(n, (i) => part)` makes a ring around the vertical axis of the group's origin: every part is turned about
that axis by `i / n` of a full turn. Build every part in the same place, away from the axis, and they come out
evenly round a circle; each also faces the way it was turned.

```js
const base = k.cylinder(2.6, 0.2);
const pegs = k.ringOf(6, () => k.box(0.4, 0.4, 1).at(2, 0, 0.2));        // six pegs on a circle of radius 2
const keys = k.grid(3, 4, 0.66, 0.56, () => k.box(0.5, 0.4, 0.14));       // 3 by 4 keys, centred on the origin
keys.on(base);                                                            // a group stands on things like a part
```

The function given to `ringOf` is also handed the angle of its part, in degrees, as second argument, for
reference. Both `grid` and `ringOf` throw when the function forgets to return its part.

`part.clone()` copies shape and look (not children) so repeats share geometry. The copy starts where the original
is, in the same parent; move it from there. A copy of a hero is a hero with the same id, so the copies act as one.

### Identity and look (build time)

| Call | Does |
|---|---|
| `.name('lid')` | unique name; appears in reports and as `f.parts.lid` |
| `.hero(id = name)` | the part takes the accent look and answers the pointer. Parts sharing an id act as one hero. On a group, every part in it becomes the hero (added before or after the call). The pointer hits faces, so the hero must be a solid that has them: on a stroke or a ghost `.hero()` throws; to make lines or glass part of a hero, group them with a solid and make the group the hero |
| `.hit(id)` | makes this solid an invisible pointer target of the hero `id`: not drawn, hides nothing, outside the frame's fit. For a whole object that should answer anywhere, or a part too thin to hit (interaction.md) |
| `.accent()` | accent look without interaction (a status light, a caret). `.accent(false)` takes the look away again: `.hero('frame').accent(false)` answers the pointer and stays plain (keep the accent on at least one part) |
| `.tone(t)` | force every line to one tone: `contour` `crease` `detail` `guide` `accent` `ink` |
| `.dash(d = 6, gap)` | dashed lines, lengths in CSS px (the gap defaults to 0.8 of the dash); `.dash(0)` makes them solid again |
| `.weight(s)` | line width multiplier, a number above 0 |
| `.ghost()` | lines only: no faces, hides nothing (glass, a cage, a guide) |
| `.fillWith(mode)` | `'auto'` (style decides) `'plate'` `'none'` `'ink'` `'shade'` `'accent'` or `'#rrggbb'`. `'ink'` is the line colour, so it is dark on a light page and light on a dark one; `'shade'` stays dark on both (a tyre, the inside of an opening, dark glass). Anything else (`'red'`, a misspelt mode, a colour without `#`) throws |
| `.pattern(false or { ... })` | wall print (`bits`) or hatching (`sketch`) for this part; options in styles.md. An unknown setting or type throws |
| `.intro(type or { type, delay, dur, from, dist })` | this part (with its children) enters its own way |
| `.hide()` | not there at rest: invisible, hides nothing, cannot be hit. `update` shows it by calling `.alpha(a)` on it, for example `lamp.alpha(f.on('button'))`; in a frame without that call it stays hidden. Hiding a group hides its children |

Leave colour alone unless there is a reason. `fillWith('#...')` freezes one colour into every style and theme,
which is how figures end up invisible on a dark page.

### Moving (frame time: inside `update`, added to the rest pose for that frame only)

| Call | Does |
|---|---|
| `.offset(dx, dy, dz)` | move |
| `.turn(rx, ry, rz)` | rotate about the pivot, degrees; the angles add to the rest rotation (same order as `.rot()`) |
| `.grow(s)` or `.grow(sx, sy, sz)` | scale about the pivot |
| `.alpha(a)` | 0..1 opacity. A part that is fading hides what is behind it in step: at 0.5 the lines behind show at half strength, at 0 the part is gone and hides nothing. It is also what shows a part hidden with `.hide()` |
| `.draw(p)` | 0..1 draw-on: strokes draw along their length, solids wipe across |

`alpha()` and `draw()` on a group, or on a part that has children, reach everything in it: each child is drawn to
the same `p` (a stroke along its own length, a solid across its own width) and takes the parent's opacity times
its own.

Every frame starts again from the rest pose, so `update` must be a pure function of `f`: no counters, no variables
that remember the last frame. That is what makes a frame reproducible for capture and verification.

The two kinds of call do not mix, and the engine says so instead of doing something quietly wrong:

- a build-time call inside `update` or inside an `on` handler (`.at()`, `.rot()`, `.scale()`, `.hide()`, `.name()`,
  `.add()`, making a part ...) throws, and names the frame-time call to use: `.offset()` for `.at()` and `.move()`,
  `.turn()` for `.rot()`, `.grow()` for `.scale()`, `.alpha()` for `.hide()`. Give the part its rest position in
  `build` and move it from there: `caret.at(x0, y, z0)` in `build`, `caret.offset(x - x0, 0, z - z0)` in `update`;
- a frame-time call in `build` or in a handler throws too: it would be forgotten at the next frame.

## The frame

The camera frames the rest pose with 14% padding. Two things can put a part outside it:

- a move in `update` that travels beyond the rest silhouette: add the far point,
  `fit: { include: [[x, y, z]] }`, in world coordinates;
- an intro `from` direction with a long `dist`.

`rasm verify` samples the whole timeline, the demo and a turned camera, and names the part and the edge.

`camera.zoom` scales the framing (above 1 is closer). `camera.azimuth` says where the viewer stands, as an angle
around the vertical axis: **-90 looks at the front** (the -y side), **0 at the right side** (+x), 90 at the back,
180 at the left; the default -45 is the front-right corner. `camera.elevation` says how high: 0 at eye level, 90
straight down (default 35.26, the isometric angle). The named views are pairs of these, and an angle given beside
a view wins: `{ view: 'low', azimuth: -62 }`.

| view | azimuth | elevation | |
|---|---|---|---|
| `iso` | -45 | 35.26 | the default |
| `dimetric` | -45 | 30 | a little flatter |
| `low` | -45 | 20 | near the ground: tall things, vehicles |
| `high` | -45 | 50 | from above: flat things, layouts |
| `front` | -90 | 0 | a true front elevation |
| `side` | 0 | 0 | a true side elevation |
| `top` | -90 | 90 | a true plan |

The dashed footprint on the floor is part of the frame too: it is never cut. `stage.footprint: 0.4` sets its
margin around the object in scene units (default: a tenth of the object's longer ground side); `stage.grid: 0.5`
sets the grid step. `stage: false` removes the grid and the footprint; the seam lines where parts meet belong to
the drawing and stay until `stage: { seams: false }` (with `grid: false, footprint: false` for no floor either).

## Errors

Mistakes fail early with a message that starts with `rasm:` and says what to change, for example
`rasm: two parts are both named "leg". Names must be unique.` Read it, fix that line, run verify again.

The engine prefers an error to a guess. A value it does not know is never ignored: an unknown field or setting, a
fill, tone, plane, pattern type or event that does not exist, an option the maker does not have, an argument that
is undefined, a call in the wrong place (`.at()` in `update`), a function for `grid` or `ringOf` that returns
nothing. Where the wrong word is close to a right one, the message says which.
