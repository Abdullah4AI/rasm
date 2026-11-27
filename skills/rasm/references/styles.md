# Styles

A style decides how a figure looks: the plate (background), the line tones, how faces are painted, and how the one
accent part stands out. The model, the motion and the interaction are the same in every style, so one figure can be
shown in all nine. Every style has a light and a dark version and is driven by ONE accent colour.

```js
export default {
  id: 'desk-lamp',
  style: 'bits',        // ink | spot | bits | duo | tint | block | xray | dots | sketch | { extends, ... }
  accent: '#f5821f',    // the one colour
  theme: 'dark',        // 'light' | 'dark' | 'auto' (follows the reader's system setting)
  build(k) {
    const base = k.cylinder(1.1, 0.22, { round: 0.05 }).name('base');
    const post = k.cylinder(0.09, 2.4).on(base).name('post');
    k.cone(0.95, 0.9, { r2: 0.3 }).on(post).name('shade').hero();       // the hero: the part a visitor can reach
    k.sphere(0.28).on(post).move(0, 0, -0.25).name('bulb').accent();    // inside the shade: the accent look, no pointer
    k.cylinder(0.16, 0.1, { round: 0.03 }).on(base, 0.6, -0.4).name('switch');
  },
  demo: [{ at: 2.0, hover: 'shade' }, { at: 2.6, click: 'shade' }, { at: 4.0, leave: true }],
};
```

Look at all of them at once before choosing:

```
rasm sheet <figureDir> -o sheet.png --styles all --themes light,dark
```

## The nine styles

**ink.** Pure monochrome line art. No colour at all: the hero is simply the heaviest, most contrasting line (2.3 px,
near-black on light, white on dark). Pick it for documentation, print, or wherever the page already has enough
colour. The accent colour is not used.

**spot.** Quiet grey lines and one solid part in the accent colour with a gentle glow. The safest default: the hero
is unmistakable and nothing else competes with it. Pick it for product pages and explainers.

**bits.** A near-black grained plate with thin, even, light-grey lines. Slabs and cases are printed with a row of
binary digits on the wall that faces front and small data cells on the wall that faces right; tall parts get a few
columns of cells up the front edge of their side walls instead. The hero is solid accent with a bloom that spills on its neighbours,
and dark edge lines on top. Made for the dark theme (the light theme is a warm paper version). Pick it for
software, data and hardware subjects.

**duo.** Two neutral tones: tops light, every other face one darker tone, with confident dark outlines (1.6 px).
The hero is the accent in the same two-tone scheme. Pick it when the object's volume matters more than its detail.

**tint.** One hue. The plate, the faces and the lines are tints and shades of the accent; the hero is the accent at
full strength. Each tone is placed by its contrast with the plate, not by a fixed mix, so every accent gives the
same tonal picture. Pick it for a branded look. Weak spot: a very pale accent (yellow) in the light theme leaves
little room between the faces and the hero; use the dark theme for pale accents.

**block.** Solid faces in three tones and thin seams in the plate colour, like cut paper. There are no outlines:
shapes are told apart by tone alone, so the faces sit clearly away from the plate in both themes. Pick it for
bold, poster-like figures and small sizes. Thin line-only details (strokes in the `crease` tone) take the plate
colour and read as cuts. Weak spot: seams and `ink` marks on the hero are plate-coloured too, so on a pale accent
in the light theme (yellow) they are faint.

**xray.** A technical drawing: hidden edges show as dashed lines, on a pale blue-white or blueprint-navy plate. The
hero is drawn in the accent colour over a light wash of it. Pick it when the inside of the object is the point.
It gets busy on objects with many hidden parts.

**dots.** The same drawing as a dot matrix. The frame is averaged cell by cell (5 px cells) and how far a cell is
from the plate becomes the size of its dot; faces carry three tones so solids read as masses, and the hero's dots
take the accent colour. Dots near the pointer swell. Pick it for a display-board or print-halftone feel at medium
and large sizes. A hero smaller than about 6 cells (30 px) is only a few dots.

**sketch.** Drawn by hand in pencil: every line is two loose strokes that drift apart and cross, with pressure that
comes and goes and a little overshoot at the corners; faces that turn from the light are hatched, darker faces
more densely. The hero is drawn and hatched in a coloured pencil (the accent). The dark theme is chalk on a
blackboard. Pick it for drafts, education and friendly explainers.

## The knobs

| knob | where | values |
| --- | --- | --- |
| style | `style` in the figure, `?style=` in the URL, `figure.set({ style })` | a name, or a custom style object |
| accent | `accent` in the figure, `?accent=2f6bff`, `figure.set({ accent })` | `#rgb` or `#rrggbb` |
| theme | `theme` in the figure, `?theme=`, `figure.set({ theme })` | `light`, `dark`, `auto` |

### Any accent works

The accent can be any colour. Styles do three things to keep it clean:

- **Ink on the hero.** Lines on top of the accent fill are near-black (`#17130f`) or near-white (`#f6f4f1`),
  whichever keeps more contrast over all three tones of the hero. Orange, green, red and yellow get dark ink; blue
  and black get light ink.
- **The hero keeps its form.** A solid hero has three tones (lit top, middle, shade) set by contrast ratio, so it
  looks equally modelled in every colour. Normally the accent is the middle tone. An accent too light to have a lit
  tone that keeps its hue (yellow) becomes the lit tone itself; one too dark to have a shade (black) becomes the
  shade.
- **An accent that would vanish is moved.** Black on the dark plate or white on the light plate cannot be told
  from the plate, so the hero flips to the far end of the same tint line: a black accent gives a white hero in the
  dark theme. Accent lines (an accent part with no fill) are darkened or lightened just enough to reach 3:1 against
  the plate; a colour that already reads is left exactly as given. In **block**, whose faces are neutral greys, a
  grey accent is also kept apart from the faces: it goes to near-white in the dark theme and near-black in the
  light one.

What an accent with no hue (black, white, grey) cannot do: in **dots** and **sketch** the hero is told from the
rest by colour, so with such an accent it differs only by weight (larger dots, a heavier line and denser hatching).
Use a coloured accent with those two styles. A pale accent on the light theme (yellow) is darkened wherever it is
drawn as a line or as dots (xray, sketch, dots), which turns it olive; the dark theme keeps it pure.

### A custom style

Pass an object instead of a name. `extends` names the style to start from (default `ink`). Every other key
overrides a look field; `light` and `dark` hold overrides for one theme only and win over the shared ones. Objects
merge key by key; arrays (a ramp, a dash pattern) are replaced whole.

<!-- example:custom-style (this block is run by the project's tests) -->
```js
export default {
  id: 'night-console',
  title: 'A small console with one button',
  accent: '#2f6bff',
  style: {
    extends: 'spot',                                   // start from a built-in style
    tones: { contour: { width: 1.6 } },                // both themes: a heavier outline
    dark: {                                            // dark theme only
      plate: '#0b1020',
      tones: {
        contour: { color: '#9fb4ff' }, crease: { color: '#6f84c8' },
        detail: { color: '#4a5c96' }, guide: { color: '#18223f' },
      },
      hero: { glow: { strength: 1.1, radius: 40 } },
    },
    light: {                                           // light theme only
      plate: '#eef2ff',
      tones: {
        contour: { color: '#2a3a78' }, crease: { color: '#6676b0' },
        detail: { color: '#98a4cf' }, guide: { color: '#d6dcf3' },
      },
    },
  },
  build(k) {
    const body = k.box(3, 2, 0.6, { r: 0.3, round: 0.06 }).name('body');
    const well = k.cylinder(0.62, 0.08, { round: 0.02 }).on(body, 0.6, 0).name('well');
    k.cylinder(0.48, 0.3, { round: 0.08 }).on(well).name('button').hero();
    k.cylinder(0.14, 0.05).on(body, -0.9, 0.45).name('light');
    k.outline(k.pill(1.1, 0.16)).on(body, -0.75, -0.45);
  },
  demo: [{ at: 2.0, hover: 'button' }, { at: 2.6, click: 'button' }, { at: 4.0, leave: true }],
};
```

Rules for a custom style:

- Overrides are applied after the base style has worked out its tones. If you change the plate, also set the tones
  that were derived from it (the four neutral line tones, as above). The hero fill, its ink and the accent line come
  from the accent and keep working.
- Keep the hierarchy: contrast with the plate should fall from `contour` to `crease` to `detail` to `guide`, with
  `contour` at 3:1 or more and `guide` between 1.1 and 1.6. To measure: `resolveLook(style, theme, accent)` returns
  the look with every colour as `[r, g, b]`, and `contrast(a, b)` gives the ratio (both are in
  `engine/src/styles.js`, which runs in plain Node).
- Colours are `#rgb`, `#rrggbb` or `[r, g, b]` with numbers from 0 to 1. A misspelt field, tone or colour is
  refused with a message that names the field and lists what is allowed.

## Tones

A tone is `{ color, width, alpha }`; width is in CSS px. Lines pick their tone by what they are.

| tone | what it draws |
| --- | --- |
| `contour` | the outline of a solid as seen from the camera, including the silhouette of curved surfaces |
| `crease` | inner edges where two faces meet |
| `detail` | quiet marks on surfaces (`k.stroke`, `k.outline` by default) and the dashed footprint on the floor |
| `guide` | the floor grid and helper lines; always the faintest |
| `accent` | the lines of an accent part that has no accent fill: a stroke, a ghost, or any accent part in `ink` and `sketch` |
| `ink` | the lines on top of a solid accent part |

## Look fields

What a style function returns and a custom style can override.

| field | meaning |
| --- | --- |
| `plate` | background colour; also the face colour in line-art styles (faces hide what is behind them) |
| `tones` | the six tones above |
| `fill` | `{ shade: false }` faces take the plate colour; `{ shade: true, ramp: [lit, mid, shade], steps: [a, b] }` three tones by face direction |
| `hero` | `{ fill, ramp, line, width, glow: { strength, radius, add }, hatch, hatchBias }`. `fill: null` means the hero is line only. `line` is the tone of its lines. `width` scales them. `glow.add` adds light (dark plates) instead of blending toward the glow colour (light plates). The glow lands only on the plate and on faces painted in the plate colour: the hero itself and every line keep their exact colour |
| `inkFill` | colour of `.fillWith('ink')` parts: a solid in the line colour |
| `hidden` | `null`, or `{ alpha, dash, gap, color }` to draw hidden lines (xray). The floor grid never shows through |
| `pattern` | `null`, or a print on walls: `{ type: 'bits' \| 'digits' \| 'cells' \| 'dots', ink, alpha, cell, density, cells, edge }`, or pencil hatching: `{ type: 'hatch', ink, alpha, spacing, angle, width, jitter }` |
| `dots` | `null`, or `{ cell, min, max, gamma, ink, accent }`: present the frame as a dot matrix. `cell` in CSS px, `min` and `max` dot radius as a share of the cell |
| `sketch` | `null`, or `{ amp, press, passes, overshoot }`: hand-drawn lines. `amp` wander in CSS px, `press` 0..1 pressure variation, `passes` 1 or 2 strokes per line, `overshoot` CSS px past the ends |
| `grain`, `vignette` | 0..1 |
| `stage` | `{ grid: 0..1, footprint: [dash, gap] \| null, footprintTone }` |

## How a part opts in or out

All of these are build-time calls on a part (see the kit reference for the full list).

| call | effect |
| --- | --- |
| `.hero(id)` | the accent look, and the part answers hover and click |
| `.accent()` | the accent look only (a cursor block, a status light) |
| `.fillWith('auto')` | default: the style paints the faces |
| `.fillWith('plate')` | faces in the plate colour even in shaded styles |
| `.fillWith('accent')` | the hero's fill and line treatment on a part that is not a hero |
| `.fillWith('ink')` | a solid in the line colour (`inkFill`) |
| `.fillWith('#7c3aed')` | one fixed colour in every style and theme; you own its contrast |
| `.fillWith('none')` / `.ghost()` | lines only; the part hides nothing behind it |
| `.tone('guide')` | force every line of the part to one tone (`contour`, `crease`, `detail`, `guide`, `accent`, `ink`) |
| `.weight(1.5)` / `.dash(6, 5)` | line width multiplier / dashed lines |
| `.pattern(false)` | no print or hatching on this part |
| `.pattern({ ... })` | change the print on this part (below) |

What the accent look means depends on the style. With a hero fill (spot, bits, duo, tint, block, xray, dots) a part
with faces is painted solid and its lines take the `ink` tone. Without one (ink, sketch), and for any accent part
that has no faces, the lines take the `accent` tone. A mark that sits on top of a solid hero (a tick on a dial) is
its own part: give it `.tone('ink')` so it reads on the colour.

A pattern is printed only on faces the style paints (`auto`, `plate`, `accent`), never on a flat face made with
`k.face`, a custom colour, an `ink` fill or a part forced to the `guide` tone.

### The bits print

- **Size.** One font for the whole figure: a digit is `cell` wide (default 0.0105 of the frame height) and 1.45
  times as tall. A digit shorter than about 7.6 device px loses the hole in its zero, so on small frames the type is
  drawn at that minimum instead, and a wall too short to hold it is left blank: legible or absent, never a smudge.
  At 900 x 675 the digits are about 8 px tall on screen. At 390 px wide and device pixel ratio 1 only the thicker
  slabs keep their digits; at ratio 2 and 3 every slab has them and they are crisp.
- **One row per part.** A part whose flat wall is between 1.25 and 12 rows tall gets one row of type: a little
  below the middle of a low slab, two rows up from the bottom of a taller part. Digits go on walls that face front
  or back, cells on walls that face left or right, in the part's own space (a part turned a quarter turn with
  `.rot` swaps them). Shorter walls (key caps) stay blank. Tops are never printed.
- **Tall parts.** A wall taller than 12 rows is not printed across. Its side walls get `edge` columns of cells
  (default 5) climbing the front edge and thinning out. `.pattern({ edge: 0 })` switches that off.
- **Whole glyphs.** On the part's outer walls the flat stretch between rounded corners is measured, and a digit or
  cell is printed whole or not at all. Curved walls (cylinders, round corners) are never printed.
- **Per part.** `.pattern({ band: [z0, z1] })` puts a row at a height you choose (in the part's own space) on any
  part, tall or not. `.pattern({ type: 'digits' })` or `'cells'` prints one kind on every wall.
  `density` (0..1) drops digits at random; `cells` (0..1) is the share of cells that are lit.
- A few digits and cells change with time (2.5 steps a second). The frame is still a pure function of the clock.

### Hatching (sketch)

Hatching is drawn in screen space and anchored to each part's origin, so it travels with a part that moves. It does
not turn with a part that rotates: the strokes keep their direction on the page. How many strokes a
face keeps depends on how far it turns from the light (upper left front): tops stay clean, front faces get a few
strokes, right faces most, and the darkest turn of a curved surface gets a second, crossing set. Each part is
hatched at its own slightly different angle. `.pattern({ spacing: 6, angle: 30, width: 1.1 })` changes one part.

## Measured contrast

WCAG contrast ratios (1 = same colour, 21 = black on white) of each tone against the plate, as it lands: a tone
with alpha below 1 is blended over the plate first. Tone columns are for the default accent `#f5821f`; the last two
columns give the range over ten accents (`#f5821f #2f6bff #12b76a #e5484d #111111 #fff200 #ffffff #000000 #808080
#0b1a3a`). The numbers are computed from the styles themselves, and the project's tests fail if this table and
the styles disagree.

<!-- table:contrast -->
| style | theme | plate | contour | crease | detail | guide | accent line | ink on hero fill |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ink | light | #f7f7f8 | 11.5 | 4.3 | 2.4 | 1.3 | 18.5 | 18.5 |
| ink | dark | #101012 | 11.4 | 5.4 | 3.0 | 1.4 | 19.0 | 19.0 |
| spot | light | #f7f7f8 | 6.4 | 3.1 | 2.1 | 1.3 | 3.0 to 15.3 | 4.1 to 14.9 |
| spot | dark | #111113 | 8.3 | 4.2 | 2.7 | 1.4 | 4.2 to 16.7 | 4.1 to 16.4 |
| bits | light | #f0eee9 | 9.7 | 5.5 | 2.8 | 1.3 | 3.0 to 12.9 | 4.1 to 14.4 |
| bits | dark | #0d0d0e | 10.1 | 7.3 | 4.3 | 1.4 | 4.3 to 17.7 | 4.1 to 16.8 |
| duo | light | #f3f3f5 | 14.8 | 8.6 | 3.7 | 1.3 | 3.0 to 14.1 | 4.1 to 14.3 |
| duo | dark | #111113 | 14.4 | 8.1 | 4.6 | 1.5 | 4.2 to 16.3 | 4.1 to 15.9 |
| tint | light | from accent | 7.5 | 4.2 | 2.4 | 1.2 | 7.5 | 4.1 to 13.7 |
| tint | dark | from accent | 8.5 | 4.6 | 2.6 | 1.3 | 8.5 | 4.1 to 15.9 |
| block | light | #f1f2f5 | 1.0 | 1.0 | 8.7 | 1.3 | 3.0 to 11.7 | n/a (seams) |
| block | dark | #121317 | 1.0 | 1.0 | 14.4 | 1.5 | 4.1 to 14.3 | n/a (seams) |
| xray | light | #f5f7fb | 13.4 | 5.8 | 2.7 | 1.3 | 3.3 to 19.6 | 3.2 to 13.5 |
| xray | dark | #0b1422 | 14.1 | 7.6 | 3.8 | 1.3 | 4.2 to 18.5 | 3.2 to 8.6 |
| dots | light | #f5f5f6 | 19.3 | 6.0 | 3.9 | 1.3 | 19.3 | n/a (dots) |
| dots | dark | #0e0e10 | 19.3 | 7.7 | 5.3 | 1.4 | 19.3 | n/a (dots) |
| sketch | light | #f4f1ea | 9.3 | 4.0 | 2.6 | 1.3 | 3.4 to 17.6 | 3.4 to 17.6 |
| sketch | dark | #1a1a1c | 10.5 | 5.6 | 3.7 | 1.4 | 4.2 to 16.1 | 4.2 to 16.1 |
<!-- /table:contrast -->

How to read it:

- In every style except block, contrast falls from contour to crease to detail to guide, the contour is at least
  3:1 and the guide stays between 1.1 and 1.6, so the grid never competes with the object.
- **block** has no outlines by design: contour, crease and ink are the plate colour (1.0). Its faces carry the
  drawing instead (second table). Its `detail` tone is strong so marks show on the faces, and the footprint is
  drawn in the `guide` tone to stay quiet.
- **dots** is seen as dots, not as these tones: the tone columns say how large a dot each line leaves. What is seen
  is in the second table.
- In **ink** and **sketch** the hero has no fill, so "ink on hero fill" is the hero's line against the plate.

<!-- table:extras -->
| style | theme | what | contrast |
| --- | --- | --- | --- |
| block | light | faces against the plate (lit, mid, shade) | 1.5, 2.4, 4.2 |
| block | light | lit against mid, mid against shade | 1.6, 1.7 |
| block | dark | faces against the plate (lit, mid, shade) | 8.5, 3.9, 2.0 |
| block | dark | lit against mid, mid against shade | 2.2, 1.9 |
| dots | light | dot ink against the plate | 13.8 |
| dots | light | accent dots against the plate | 2.2 to 19.3 |
| dots | dark | dot ink against the plate | 13.1 |
| dots | dark | accent dots against the plate | 4.3 to 19.3 |
| duo | light | faces against the plate (lit, mid, shade) | 1.1, 1.2, 1.2 |
| duo | dark | faces against the plate (lit, mid, shade) | 1.6, 1.2, 1.2 |
| tint | light | faces against the plate (lit, mid, shade) | 1.1, 1.3, 1.6 |
| tint | dark | faces against the plate (lit, mid, shade) | 1.6, 1.3, 1.1 |
<!-- /table:extras -->

## Checking a style change

Draw a figure that is hard on styles and look at it in all of them: a low rounded slab, a tall box, a cylinder, a
sphere, a torus, a cone, a thin tube, a dense grid of small parts, flat surface marks and a mid-sized hero.

```
rasm sheet <figureDir> -o sheet.png --styles all --themes light,dark
rasm shot <figureDir> -o one.png --style bits --theme dark --accent 2f6bff --dpr 1
```

Look at the picture at full size (a shrunken contact sheet turns the dot matrix into moire), and zoom in on the
lines. In the project's repository `node --test test/styles` checks the promises of this page as assertions, on
such a figure (`test/styles/bench`).
