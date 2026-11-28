---
name: rasm
description: Draws any object as an interactive 3D line illustration in three.js, from a text request, a sketch or a reference picture. One object is modelled from shapes and solids in code, drawn with fine hidden-line-removed lines in an isometric view, in one of nine styles (ink line art, spot colour, binary "bits" plate, two-tone, tint, solid block, x-ray, dot matrix, pencil sketch), with one accent "hero" part that answers hover and click, a build-in animation, and export to a web embed, PNG or MP4. Every figure is checked by a bundled browser-driven verifier before it is delivered. Use it whenever someone asks for a 3D line illustration, an isometric or technical-looking drawing of a product or object, an interactive three.js illustration, an animated line drawing, an illustration for an empty state, a 404 page, an onboarding step, a feature section or a hero, an isometric icon in their brand colour, a "blueprint" or "wireframe" style object, or a short looping video of such an object, including Arabic requests such as "رسم ثلاثي الأبعاد", "رسمة خطية", "ايزومترك", "رسم تفاعلي", "three.js". Also use it to change, restyle, re-export or embed a figure made with it. Not for photoreal 3D, character animation, charts, or diagrams with text.
---

# Rasm

Rasm (رسم, "drawing") turns a request like "a desk lamp whose head tilts when you click it" into one small
JavaScript module, `figure.js`, that the bundled engine draws as interactive 3D line art. You write the figure;
the engine owns the camera, the lines, the styles, the motion and the interaction; the verifier tells you, with
pictures and measurements, whether it works.

Everything is in this folder. Nothing is downloaded. Needs Node 22+ and any Chrome, Chromium, Edge or Brave.

```sh
# Make `rasm` a command in this shell (bash and zsh). Put the real path of this skill's folder in:
rasm() { node "<this skill folder>/scripts/rasm.mjs" "$@"; }

rasm doctor                          # once: Node, browser, WebGL, ffmpeg
rasm new figures/desk-lamp           # figure.js + index.html + rasm/ (the engine, for hosting)
rasm verify figures/desk-lamp        # the judge. Read its report, then LOOK at the sheet it writes
rasm shot figures/desk-lamp -o lamp.png --style spot --theme dark
rasm video figures/desk-lamp -o lamp.mp4 --size 1080x1920
rasm help verify                     # every option of one command
```

Everywhere in this skill `rasm <command>` means `node "<this skill folder>/scripts/rasm.mjs" <command>`. The function
above lasts for one shell. If each of your commands starts a new shell (an agent's tool calls usually do), write that
`node` command in full each time, or put the definition in front on the same line:
`rasm() { node "<this skill folder>/scripts/rasm.mjs" "$@"; }; rasm verify figures/desk-lamp`.

## The loop

Work in this order. Do not skip the looking.

1. **Decide the idea before any code.** One object. Write down, in a few lines:
   - the object and where the drawing will live (a page section, an empty state, a video);
   - the **hero**: the one part the message is about, and what it does when touched. It should do what the real
     part does: a lid lifts, a key dips, a needle swings, a switch flips, a drawer slides;
   - 8 to 20 parts that make the silhouette specific (a kettle is a body, a spout, a handle, a lid, a knob, a base);
   - style, accent colour, theme and output. If the user did not say, pick `spot` with the default orange and tell
     them how to change it. Ask for a brand colour rather than guessing one.
   If the user sent a reference picture, say what you see in it (parts, proportions, what moves) before you build.
2. **Plan sizes on paper.** A parts table: name, maker, size, position. z is up, the ground is z = 0, the front
   faces -y, the right side faces +x. Keep the whole object about 4 to 8 units wide. Stand parts on each other
   with `.on(other)`, never by guessing heights (also a child on its parent: `knob.on(lid); lid.add(knob);`).
3. **Scaffold and write** `figure.js` (`rasm new <dir>`). Read `references/api.md` and `references/shapes.md`
   once; open the other references when you need them.
4. **Verify.** `rasm verify <dir>` (add `--quick` while the shape is still changing). It runs the real figure in a
   real browser and exits 0 only if every check passes. Read every FAIL and WARN: each says what was measured,
   where, and how to fix it. `references/verify.md` explains every check.
5. **Look.** Open the contact sheet it wrote (`<dir>/.rasm/verify/sheet.png`) with the Read tool. A passing report
   is necessary, not sufficient: only eyes can tell whether it looks like the object. Use the list in "What to look
   for" below. For a closer look at one part: `rasm shot <dir> -o x.png --part lid` (any named part, enlarged);
   from another side: `--azimuth -80 --elevation 12`.
   **If you can start a helper that has not seen the request** (a subagent), run the blind test: make
   `rasm shot <dir> -o blind.png --size 480x360 --dpr 1 --style ink --theme light --stage 0`, give the helper only that
   picture and ask "What object is this? Answer in five words or fewer." If it does not name your object, the
   silhouette is not specific enough: fix that before anything else.
6. **Fix and repeat** from step 4. If the same failure survives three rounds, stop and show the user the report
   and the sheet instead of guessing a fourth time.
7. **Deliver.** Say what you made, show a picture (`rasm shot`), and state plainly how it was verified:
   "verify: pass, 39 checks", or which checks warned, or "not verified" with the reason. Never say it works
   without a passing full `verify` run on the final file. The stamp `rasm.verify.json` beside the figure records it.

## A figure

One module, a default export, **no imports**, no `Math.random`, no `Date.now`, no timers, no network, no DOM.

```js
export default {
  id: 'toggle-switch',
  title: 'A wall switch that flips when pressed',
  style: 'spot',                    // ink | spot | bits | duo | tint | block | xray | dots | sketch
  accent: '#f5821f',
  intro: 'assemble',                // assemble | trace | wipe | pop | fade | rise | none

  build(k) {                        // make the parts once
    const plate = k.box(2.4, 0.3, 3.4, { r: 0.25, round: 0.05 }).name('plate');
    const well = k.prism(k.rrect(1.0, 1.7, 0.16), 0.06, { axis: 'y' }).name('well');
    well.at(0, -0.15, 1.7);
    const rocker = k.prism(k.rrect(0.8, 1.5, 0.12), 0.22, { axis: 'y', round: 0.05 }).name('rocker').hero();
    rocker.at(0, -0.24, 1.7).pivot(0, 0.1, 0);
    for (const z of [0.45, 2.95]) {                       // two screws, each a disc with a slot
      k.prism(k.circle(0.11, 24), 0.04, { axis: 'y' }).at(0, -0.17, z);
      k.stroke([[-0.07, -0.195, z], [0.07, -0.195, z]]);
    }
    return { rocker };
  },

  update(f) {                       // pose the parts for time f.t; starts from the rest pose every frame
    const { rocker } = f.refs;
    rocker.turn(-9 + 18 * f.on('rocker') + 2 * f.hover('rocker'), 0, 0);
  },

  demo: [                           // a scripted pointer, for video and ?demo=1
    { at: 2.0, hover: 'rocker' }, { at: 2.6, click: 'rocker' }, { at: 4.2, click: 'rocker' }, { at: 5.2, leave: true },
  ],
};
```

The five things a hero gives you in `update`, with no handlers to write:
`f.hover(id)` 0..1 while the pointer is over it, `f.press(id)` 0..1 while it is held down, `f.on(id)` a 0/1 toggle
that eases, `f.clicks(id)` the click count, `f.since(id)` the seconds since the last click (the clock for "click
and it plays once": a launch, a dig, a spin). For anything else, declare `states` and set them in `on.click`,
`on.hover`, `on.leave`, `on.down`, `on.up` (see `references/motion.md`).

A drawing that should answer nothing (a plain isometric icon) says `hero: false` in the definition and gives colour
with `.accent()` on a part.

## Modelling in one page

Full list, defaults and a "how do I make X" table in `references/shapes.md`; the Part API in `references/api.md`.

- **2D shapes** (centred on the origin): `k.rect(w, h)`, `k.rrect(w, h, r)`, `k.circle(r)`, `k.ellipse`, `k.pill`,
  `k.ngon`, `k.star`, `k.ring`, `k.sector`, `k.gear`, `k.poly(points, { round })`, `k.spline(points)`,
  `k.path('M ... Z')` (SVG path data), and on any shape `.hole(other, x, y)`, `.cut(other, x, y)` (a notch, a
  bite, a slot open at the edge), `.join(other, x, y)` (two outlines made one), `.clip(other)`, `.round(r)`, `.offset(d)`.
- **Solids** (stand on z = 0, centred in x and y): `k.box(w, d, h, { r, round })`, `k.rbox` (every edge rounded),
  `k.prism(shape, h, { round, taper })`, `k.cylinder`, `k.cone`, `k.pyramid`, `k.sphere`, `k.dome`, `k.capsule`,
  `k.torus`, `k.wedge`, `k.lathe(profile)` (anything turned: bottles, bowls, knobs), `k.loft(sections)` (a skin
  through different outlines), `k.tube(points, r)` and `k.sweep(shape, points)` (pipes, handles, cables),
  `k.surface(fn, nu, nv)` (organic skins, terrain), `k.hull(points)`, `k.polyhedron`, `k.mesh(geometry)`.
  `axis: 'y'` reads a shape as a front view and gives it depth; `axis: 'x'` reads it as a side view; then `.sit()`.
- **Paths** for tubes, sweeps and strokes: `k.arc`, `k.helix`, `k.bezier`, `k.polyline(points, { round })`, `k.hang`.
- **Flat marks**: `k.face(shape, { plane })` a filled patch on a surface (a screen, a label area), `k.outline(shape,
  { plane })`, `k.stroke(points)`. Planes: `'xy'` on top, `'xz'` facing front, `'yz'` facing right. Put marks a
  hair in front of a flat surface (0.002) so they are never buried. On a curved surface a flat mark is cut by the
  wall and shows past its edge: put the line into the shape instead (shapes.md, Pitfalls).
- **Place**: `.at(x, y, z)`, `.on(other, dx, dy)` (stand on top, centred), `.sit(z)`, `.rot(rx, ry, rz)` degrees,
  `.pivot(x, y, z)` for hinges. Rotate first, then place. Turn a part about one axis only; for a compound turn put
  it in a group and turn the group (`references/api.md`, "Rotation order"). **Group**: `k.group(a, b)`,
  `parent.add(child)`, `k.grid(nx, ny, dx, dy, (i, j) => part)` (each part is put on its cell),
  `k.ringOf(n, (i) => part)` (each part is turned round the vertical axis). A child stood with `.on()` keeps its
  place when it is added; a child placed with `.at()` is read in its parent's space.
- **Parts may overlap.** Where two parts meet or pass through each other the engine draws the seam, so a spout can
  simply be pushed into the kettle. Overlap clearly (a few percent of the part's size) or leave a clear gap:
  surfaces that almost touch speckle. In a vessel with an open mouth, stop the spout at the wall or it shows inside.
- **Identity and look**: `.name('lid')`, `.hero()`, `.hit('lid')` (an invisible solid that answers the pointer as
  that hero: the whole object, the air between spokes), `.accent()`, `.tone('detail')`, `.dash()`, `.ghost()`,
  `.fillWith('plate' | 'none' | 'ink' | 'shade' | 'accent')` (`'shade'`: dark in every theme, for tyres, openings
  and dark glass). Leave colour to the style: a figure made well works in all nine
  (`references/styles.md`).
- **Motion in `update`**: `.offset(dx, dy, dz)`, `.turn(rx, ry, rz)`, `.grow(s)`, `.alpha(a)` (a fading part lets
  what is behind it show through in step), `.draw(p)`;
  helpers `f.ramp(t, t0, t1)`, `f.pulse(...)`, `f.clamp`, `f.lerp`. Only these five pose a part in `update`: the
  build-time calls (`.at()`, `.rot()`, `.scale()`, `.hide()` ...) throw there and name the one to use. On a group
  they reach every part in it. A part that should appear later gets `.hide()` in `build` and is shown with
  `.alpha(a)` in `update`. Demo steps: `hover`, `click`, `hold`, `move`, `turn`, `leave` (add
  `aim: 'partName'` to land the cursor on one part of a hero). Leave `duration` out and the loop fits the demo.
- If a move takes a part outside the rest silhouette (a lid swinging open, a drawer sliding out), tell the frame:
  `fit: { include: [[x, y, z]] }` with the far point.
- Identical parts that each answer on their own (the keys of a keypad) take numbered hero ids,
  `.hero('key-' + n)`, and count as one hero family. Parts that move together share one id, or sit in one group
  that is the hero: `k.group(panel, screen).name('lid').hero()`. The hero must be a solid with faces (the pointer
  hits faces): `.hero()` on a stroke or a ghost throws.

## What to look for on the sheet

The verifier measures; you judge. On every sheet ask:

1. **Would a stranger name the object** from the thumbnail in two seconds? If not, the silhouette is generic: add
   the parts that make it that thing, exaggerate proportions slightly, drop detail that does not change the outline.
2. **Is anything floating, sunk or poking through** something else in a way the real thing would not? The verifier
   cannot see this. `.on()` is exact on a flat top (it stands the part on the top of the other part's box, so off
   the middle of a dome it floats); hand-typed z values usually are not exact anywhere.
3. **Is the hero obvious and reachable**, and does its move make sense? Look at the hover, click and demo frames.
4. **Is it calm?** No hatch of parallel lines, no speckle of tiny parts. In dense areas (keys, vents, windows) use
   fewer, simpler parts: `rim: false`, no fillet, or one stroke instead of a solid.
5. **Does it hold in other looks?** Glance at the style rows, light and dark. A part that vanishes in one theme
   has a hard-coded colour.
6. **Composition**: the object centred with air around it, nothing cut by the frame at any moment of the intro,
   the demo or a drag.

## What stays out

- No text, labels, logos, brand names or real people in the drawing. Words belong to the host page.
- No images, fonts, models or scripts loaded from anywhere. Everything is drawn in code.
- No editing the engine to make a figure pass. The verifier always uses this skill's engine, so a changed copy is
  ignored. If a shape is missing, build it with `k.poly`, `k.lathe`, `k.loft`, `k.sweep`, `k.surface` or `k.mesh`.
- No silencing a check. If a check is wrong for your figure, say so to the user and leave the stamp as it is.

## Delivering

- **A page**: the figure's folder is ready to host: `index.html`, `figure.js` and `rasm/` (the engine). To put it
  in an existing page use `mount()`, the `<rasm-figure>` element or an iframe (`references/embedding.md`).
- **A picture**: `rasm shot <dir> -o out.png [--size 1600x1200 --dpr 2 --style bits --theme dark --transparent]`;
  every style on one sheet: `rasm sheet <dir> -o styles.png`.
- **A video** of the scripted demo (needs ffmpeg): `rasm video <dir> -o out.mp4 --size 1080x1920`. Verify in the
  same shape first (`rasm verify <dir> --size 540x960`): a wide frame has room that a tall one does not. `--size` is
  the output size in pixels (1080x1920 portrait, 1920x1080 landscape, 1080x1080 square); also `--fps`, `--loops`,
  `--hold`, `--format mp4|webm|mov|gif`, `--transparent`. The loop is seamless. Details in `references/export.md`.

## References

Read `api.md` and `shapes.md` first, the rest on demand.

- `references/api.md`: the figure definition, the coordinate system, parts, placing, look, the frame and camera.
- `references/shapes.md`: every 2D shape, solid and path maker, with defaults, origins and a "how do I make X" table.
- `references/recipes.md`: worked patterns: hinged lids, drawers, dials, fans, cables, turned objects, repeats.
- `references/motion.md`: the clock, `update(f)`, states and springs, intros, the demo script, looping.
- `references/interaction.md`: pointer, touch and keyboard behaviour, hero families, handlers and events.
- `references/styles.md`: the nine styles, tones, the accent colour, patterns, custom styles.
- `references/verify.md`: every check the verifier runs, what its messages mean, and how to read the sheet.
- `references/embedding.md`: putting a figure on a page: `mount`, `<rasm-figure>`, iframe, URL parameters, events.
- `references/export.md`: PNG, contact sheets and video (sizes, formats, transparency).
- `templates/`: what `rasm new` starts from. `engine/rasm.js`: the engine entry; its header is the API in brief.
