# Rasm

Rasm is an agent skill and a small three.js engine that draws any object as an interactive 3D line
illustration: fine lines with hidden lines removed, nine styles, and one accent part that answers hover and
click. It comes with a verifier that opens every drawing in a real browser, so the agent that wrote the
figure can look at its own work and check it before saying it is done.

"Rasm" (رسم) is Arabic for "drawing". [اقرأ هذا الملف بالعربية](README.ar.md)

![A retro computer terminal drawn by Rasm: thin white lines on a dark plate, one orange key](docs/hero.png)

## Install

**Claude Code, as a plugin.** Inside a session:

```text
/plugin marketplace add Abdullah4AI/rasm
/plugin install rasm@rasm
```

Then ask for a drawing in your own words ("draw a desk lamp as a Rasm figure whose shade tilts when I click
it"), or call the skill directly with `/rasm:rasm`.

**Claude Code, as a personal skill.** Copy the skill folder; nothing else is needed:

```bash
git clone https://github.com/Abdullah4AI/rasm
mkdir -p ~/.claude/skills
cp -R rasm/skills/rasm ~/.claude/skills/rasm
```

**Any other agent.** The skill is one self-contained folder, `skills/rasm/`, in the Agent Skills layout
(`SKILL.md` plus the files it refers to). Copy it into the folder your agent reads skills from. An agent
without skill support can still use it: point it at `skills/rasm/SKILL.md` and let it run the command line.

Nothing is installed and nothing is downloaded: there are no npm dependencies, and three.js is included.

## Requirements

- Node.js 22 or newer.
- A Chromium-family browser already on the machine (Chrome, Chromium, Edge or Brave). The verifier and the
  export commands drive it headless. Set `RASM_CHROME` if it is somewhere unusual.
- ffmpeg, only if you want video files. Without it you can still export PNG frames.

`node skills/rasm/scripts/rasm.mjs doctor` checks all three and says what is missing.

## Quick start (about a minute)

From a clone of this repository:

```bash
node skills/rasm/scripts/rasm.mjs doctor              # Node, browser, WebGL, ffmpeg
node skills/rasm/scripts/rasm.mjs new my-figure       # figure.js + index.html + the engine
node skills/rasm/scripts/rasm.mjs verify my-figure    # every check; writes my-figure/.rasm/verify/sheet.png
node skills/rasm/scripts/rasm.mjs serve my-figure     # open the printed address; Ctrl+C to stop
```

The new figure is a small console with a push button, and it passes as it is:

```text
rasm verify  my-figure   PASS   39 ok, 0 warnings, 0 failures   8s
```

Now edit `my-figure/figure.js`, run `verify` again, and look at the sheet it writes. When it passes, export:

```bash
node skills/rasm/scripts/rasm.mjs sheet my-figure -o my-figure/styles.png                 # 9 styles, light and dark
node skills/rasm/scripts/rasm.mjs shot  my-figure -o my-figure/still.png --style bits --theme dark
node skills/rasm/scripts/rasm.mjs video my-figure -o my-figure/demo.mp4 --size 1080x1920  # needs ffmpeg
```

On the Mac these were run on, everything above except `serve` takes about 25 seconds in total.

## How it works

**A figure is one module.** `figure.js` has a default export and no imports. It says what the object is made
of and how it moves, and nothing about colours or line weights. This one is complete and passes `rasm verify`:

```js
export default {
  id: 'push-button',
  title: 'A console with one push button',
  style: 'spot',
  accent: '#f5821f',

  build(k) {                                   // make the parts: z is up, the ground is z = 0
    const body = k.box(3, 2, 0.6, { r: 0.3, round: 0.06 }).name('body');
    const well = k.cylinder(0.62, 0.08).on(body, 0.6, 0).name('well');
    const button = k.cylinder(0.48, 0.3, { round: 0.08 }).on(well).name('button').hero();
    k.cylinder(0.14, 0.05).on(body, -0.9, 0.45).name('light');
    k.outline(k.pill(1.1, 0.16)).on(body, -0.75, -0.45).name('slot');
    return { button };
  },

  update(f) {                                  // pose the parts for time f.t; runs every frame
    f.refs.button.offset(0, 0, 0.03 * f.hover('button') - 0.16 * f.press('button'));
  },

  demo: [{ at: 2, hover: 'button' }, { at: 2.6, click: 'button' }, { at: 4.5, leave: true }],
};
```

**The engine** (`skills/rasm/engine/`, a few thousand lines on top of three.js) turns that into the picture. It
finds the outline and crease edges of every part, draws them as constant-width lines, hides what is behind a
surface, applies one of the styles, and runs the intro, the hover and click response and a scripted pointer
for demos. Time is a number: `seek(t)` draws exactly the frame for second `t`, and a figure may not use
`Math.random`, `Date.now` or timers. That is what makes a frame something you can capture and compare.

**The verifier** (`rasm verify`) is the reason the skill exists. An agent that cannot see its output will
report success on a blank canvas. So the verifier loads the figure the way a visitor would and checks it in
eight stages, cheapest first, so a broken file fails in milliseconds:

| Stage | What it checks | Why |
| --- | --- | --- |
| 1. lint | The source: a default export, no imports, no wall clock or randomness, no network, no page access | Fails before a browser starts; keeps figures portable and repeatable |
| 2. load | Opens the figure in the browser; reads the console and every request | A thrown error or a missing file is the most common failure |
| 3. structure | Number of parts, a reachable hero, empty or open solids, the cost of a frame | Catches placeholders, hidden heroes and figures too heavy for a page |
| 4. frames | Freezes the clock at chosen times and measures pixels: is anything drawn, is every part inside the frame for the whole timeline, does the same time give the same pixels | Blank, cropped and non-repeatable drawings are caught by measurement, not by trust |
| 5. demo | The scripted pointer: every step is valid and can play, nothing leaves the frame, and the picture really changes | A video of a demo that does nothing is a blank video |
| 6. audit | Pulls the camera back and counts pixels drawn outside the frame | Cross-checks what the engine reports with what is actually on screen |
| 7. looks | Every style, in light and dark | A figure must hold up in all of them |
| 8. interaction | A real mouse: hover, click, leave, drag to turn; the keyboard; reduced motion; a phone-sized viewport | The hero has to answer, and the page has to stay usable |

Every finding says what was expected, what was measured, where, and how to fix it. The verifier always loads
the skill's own copy of the engine and does its pixel maths in Node, so a figure cannot pass by changing the
engine or the page. It writes a contact sheet (`.rasm/verify/sheet.png`) to look at, a `report.json`, and a
stamp next to the figure (`rasm.verify.json`). The exit code is 0 for a pass and 1 for a failure.

## The nine styles

One figure, nine looks, each in light and dark. The model, the motion and the interaction never change.

![The same figure in nine styles, light and dark](docs/styles.png)

| Style | Look |
| --- | --- |
| `ink` | Pure line art, no colour; the hero is the heaviest line |
| `spot` | Quiet grey lines and one solid part in the accent colour, with a soft glow |
| `bits` | A dark grained plate, walls printed with binary digits and data cells, the hero glowing in the accent colour |
| `duo` | Lines plus faces in two neutral tones, tops light and sides darker |
| `tint` | Everything in tints and shades of the accent colour |
| `block` | Solid faces in three tones with thin seams, like cut paper |
| `xray` | Hidden edges show as dashed lines, like a technical drawing |
| `dots` | The same drawing as a dot matrix; the hero's dots take the accent colour |
| `sketch` | Pencil: wobbly double strokes, hatching for shade, the hero in a coloured pencil |

Pick one in the figure (`style: 'bits'`), on a page (`?style=bits&theme=dark`), or on the command line
(`--style bits --theme dark`). `rasm styles` prints this list; `rasm sheet` draws them all.

## Gallery

Each folder in [`examples/`](examples) is a complete figure that passes `rasm verify`. Six of the seven were
drawn in trials by agents that had only this skill: `SKILL.md`, its references and the command line.

![Seven figures drawn with Rasm: a retro terminal, an Arabic coffee pot, an excavator, a rocket, a bicycle, a van and a date palm](docs/gallery.png)

| Example | Style | What it is |
| --- | --- | --- |
| [`retro-terminal`](examples/retro-terminal/figure.js) | `bits` | A boxy monitor on a stand and a small keyboard. The hero is the Enter key: each press types one more line on the screen. |
| [`dallah`](examples/dallah/figure.js) | `spot` | An Arabic coffee pot. Click the lid: it swings open on its hinge, the coffee shows and steam rises. |
| [`excavator`](examples/excavator/figure.js) | `spot` | A tracked excavator. Click the arm and it runs one dig: the boom lowers, the stick pulls in, the bucket curls. |
| [`rocket-launch`](examples/rocket-launch/figure.js) | `bits` | A rocket on its pad. Click it: the service arm lets go, it lifts off, climbs, comes back and lands. |
| [`bicycle`](examples/bicycle/figure.js) | `ink` | Pure line art for an empty state. Click a wheel: the pedals go round once, the wheels twice, and it coasts to a stop. |
| [`delivery-van`](examples/delivery-van/figure.js) | custom | A still icon (`hero: false`) in a two-tone style of its own, built on `duo` with a brand blue. |
| [`date-palm`](examples/date-palm/figure.js) | `sketch` | Pencil. A bunch of dates swings when touched and drops a date when clicked. |

See one live with `node skills/rasm/scripts/rasm.mjs serve examples/dallah`, or all of them on one page with
the style, theme and accent switches: `node skills/rasm/scripts/rasm.mjs serve .` and open `/gallery/`.

## Commands

`rasm` below stands for `node skills/rasm/scripts/rasm.mjs`. `rasm help <command>` lists every option.

| Command | What it does |
| --- | --- |
| `rasm new <dir>` | Start a figure from the template. `--engine ../rasm` shares one engine folder between figures. |
| `rasm verify <dir>` | Run every stage. `--all examples` verifies every figure in a folder; `--quick` skips the interaction stage; `--size 540x960` verifies in the frame it will be shown in (default: the figure's own `aspect`, or 900 x 675). |
| `rasm shot <dir> -o out.png` | One still. `--t`, `--size`, `--dpr`, `--style`, `--theme`, `--accent`, `--transparent`; `--part lid` for a close look at one part; `--azimuth`, `--elevation`, `--zoom` for another point of view. |
| `rasm sheet <dir> -o sheet.png` | Every style in light and dark on one picture. |
| `rasm video <dir> -o out.mp4` | The scripted demo as mp4, webm, mov or gif, or as a PNG sequence with `--frames`. |
| `rasm serve <dir>` | A local web server for a live look at a figure, or at a folder of pages such as the gallery. |
| `rasm styles`, `rasm doctor`, `rasm version` | The style list, an environment check, the version. |

Exit codes: 0 done; 1 the figure is at fault (`verify` found failures, or its `update()` threw while a picture
was being drawn); 2 the tool could not run (bad arguments, no browser, no ffmpeg). Every error message says what to do next. Export is covered in detail in
[`skills/rasm/references/export.md`](skills/rasm/references/export.md).

## Put a figure on a page

`rasm new` writes an `index.html` that does this. The short form is a custom element:

```html
<script type="module" src="./rasm/rasm.js"></script>
<rasm-figure src="./figure.js" look="bits" theme="dark" accent="#2f6bff" demo
             style="width: 100%; aspect-ratio: 4 / 3"></rasm-figure>
```

or, from your own module:

```js
import { mount } from './rasm/rasm.js';
import figure from './figure.js';
mount(document.getElementById('figure'), figure);
```

The element fires `rasm:hover`, `rasm:click` and `rasm:leave` events with the hero's id in `event.detail.id`.
Pages must be served over http (modules do not load from `file://`).

## How it was tested

The skill was built the way it asks agents to work: nothing is called done until it has been run and looked at.

- **The verifier has an exam of its own.** [`test/verifier`](test/verifier) holds 50 figures with one seeded
  defect each (a part off the frame, a hero that cannot be reached, a demo that does nothing ...) and 9 sound
  ones, with an answer key. The verifier catches 48 of the 50 and fails none of the sound ones. The two it
  misses are a floating part and a hero that does the wrong thing convincingly: things only a look at the
  sheet can tell, which is why looking is a step of the skill.
- **Three adversarial reviews.** Separate agents were asked to break the renderer, the geometry kernel and the
  authoring API. Most of their 51 findings became fixes, each pinned by a test that fails on the code before
  the fix ([`test/render`](test/render), [`test/geometry`](test/geometry), [`test/api`](test/api)); what was
  left is in the limits below.
- **Six trials with fresh agents.** Each got one request ("a dallah for a cafe page", "an excavator", "a
  bicycle for an empty state" ...) and only the skill folder. Five delivered a figure that passed the full
  verifier; the sixth was cut short and its figure was finished by hand. Their figures are the gallery above,
  and the friction they reported went back into the engine and the documents.
- **Blind naming.** For four of the figures, helpers that knew nothing of the request were shown a small plain
  still and asked "what object is this?". All fourteen answers named the object (six for the coffee pot, six
  for the bicycle, one each for the rocket and the excavator).
- **Every example in the documents runs.** The test suite extracts each complete figure from `SKILL.md`, the
  references and this file, and runs it in a real browser; the recipes must pass the verifier with no warning.
- **With and without a GPU, on macOS and on Linux.** The whole suite and every example were also run with the
  browser drawing in software, which is how servers and CI draw, and then in CI on Linux. Those runs found one
  real fault (the verifier drew dozens of frames it only needed to measure, and timed out) and several tests
  that raced the machine they ran on; all are fixed, and the CI run is green.

What has not been tested is listed under the limits below.

## Limits, honestly

- **No boolean operations on solids.** You cannot subtract one solid from another. Flat shapes can be joined,
  cut and clipped (`shape.join`, `.cut`, `.clip`), so holes, notches and merged outlines come from one extruded
  shape; everything else is built from separate parts.
- **No text.** There are no letters in a drawing. The style that prints digits on walls uses a pattern, and
  the example terminal draws its "text" as small pills.
- **One WebGL context per figure.** Browsers cap the live WebGL contexts on a page (about 16 in desktop
  Chrome, fewer on phones), so a page of many figures needs lazy mounting, or stills for most of them.
- **Line illustration, not rendering.** No textures, no lighting model, no shadows; faces are flat tones.
- **The line where two parts meet is found on screen**, not modelled. It is thinner than a real edge and can
  break up in a very small picture. Parts that almost touch speckle: overlap them clearly or leave a gap.
- **Marks on curved surfaces are done by hand.** Nothing projects a drawing onto a curved body; a line round
  a turned shape goes into its profile.
- **The pointer hits faces.** A hero must be a solid, or have an invisible solid as its target (`.hit(id)`).
- **The verifier needs a local browser.** It cannot run where no Chromium-family browser can start.
- **Without a GPU everything works, slowly.** Where the browser draws in software (servers, containers, CI)
  the full verifier takes 20 to 50 seconds a figure on a fast machine instead of 5 to 12, and one to three
  minutes on a two-core CI runner.
- **Video capture is frame by frame**: about 12 frames a second at 1080 x 1920 on the Mac it was measured
  on, slower for larger frames and on slower machines. GIFs are limited to small sizes on purpose.
- **Young code, tested in two places.** The engine is version 0.1.0. Everything was run on macOS (Apple
  silicon, Chrome, with and without a GPU) and passes in CI on Linux (Ubuntu, software rendering: the tests,
  the verifier on all seven examples and on a figure fresh from the template). Windows is untested. The engine
  has only been run in Chromium-family browsers, which the tools need anyway; Firefox and Safari are untried.
- **Touch is tested through the browser's emulation, not on a phone.** Taps, sideways drags and pinches are
  covered everywhere; "a vertical swipe over a figure scrolls the page" is checked on macOS only, because
  headless Chrome on Linux does not scroll under a synthetic swipe. On the CI runner two more tests are skipped
  and say so: the mp4 one (its ffmpeg has no libx264) and the zsh one (zsh is not installed).

## Development

```bash
npm test                  # unit and command-line tests (node:test, no dependencies)
npm run verify:examples   # verify every figure under examples/
npm run doctor
```

`npm test` takes about two minutes on a desktop with a GPU. `.github/workflows/test.yml` runs the same three
steps on every push and pull request, plus `rasm new` and `rasm verify` on a fresh figure; on GitHub's two-core
runners, which draw in software, that takes about 45 minutes. To draw in software on your own machine, as a
server would: `RASM_CHROME_ARGS="--use-angle=swiftshader" npm test`.

## Credits

The engine is original work written for this project. Its look was inspired by isometric line illustration
sets such as [Overflow's](https://www.overflow.design/isometric/) and by
[Linejig](https://linejig.com/) (MIT); no code or artwork from either is included. It is built on
[three.js](https://threejs.org) (MIT), which is included unmodified: see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Licence

[MIT](LICENSE). Copyright (c) 2026 Abdullah4AI.
