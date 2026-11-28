# The verifier

`rasm verify <dir>` opens the figure in a real, headless browser, the way a visitor would meet it, and reports what
it saw. It is the only way to know a figure works: an agent cannot see a canvas, and "it should render" is a guess.

```sh
rasm verify <dir>            # every check, about 10 seconds
rasm verify <dir> --quick    # skip the real-mouse stage while you iterate on shape
rasm verify --all <folder>   # every figure under a folder
rasm verify <dir> --size 540x960   # in the frame it will be shown in (here: a 9:16 video)
```

**The frame matters.** A figure is verified at 900 x 675 unless it names its own shape (`aspect: '1 / 1'`), which
is then used, or you pass `--size`. A part that has room beside a tall object in a wide frame can leave a tall
one, so verify in the shape the figure will be shown in: for a 1080 x 1920 video that is `--size 540x960` (the
size the video is laid out at). The report says which frame it used when it is not the default.

`rasm` stands for `node "<this skill folder>/scripts/rasm.mjs"`; SKILL.md shows how to make it a command in bash and zsh.

Exit code 0: every check passed (warnings allowed). 1: at least one FAIL. 2: the tool could not run (no browser,
bad arguments); that is not a verdict on the figure.

It writes three things:

- `<dir>/.rasm/verify/sheet.png`: every frame it looked at, labelled. **Open it and look.**
- `<dir>/.rasm/verify/report.json`: every check with what was measured, what was expected, where and the fix.
- `<dir>/rasm.verify.json`: the stamp. The hash of the source, the engine and verifier versions, the result, and the
  ids of checks that failed, warned or were skipped. It only changes when one of those does. A run with `--quick`
  or `--styles` is a partial run: the report says so, and the stamp carries a `partial` list of what was left out.
  Only a stamp without that list records a full verification.

## How to use it

1. Run it after every meaningful change, not only at the end. `--quick` is fine while the shape is still moving;
   the full run is required before you call the figure done.
2. Read every FAIL and WARN. Each one says what was expected, what was measured, where (time, part, edge) and a
   fix. Fix the first failure first: later ones often follow from it, and later stages are skipped when an earlier
   one makes them meaningless (a skip always says why). "Where: figure.js line N" is always a line of your file;
   an error in the definition itself (an unknown field, a wrong value) has no line and names the field instead.
   A figure that did not load is shown by its folder: `rasm verify  lamp (did not load)`.
3. Look at the sheet. Passing means "nothing measurable is wrong". Only looking tells you whether it reads as the
   object (see "What it cannot see").
4. If the same check still fails after three attempts, stop. Show the person you work for the message and the
   sheet, and say what you tried. A fourth blind attempt usually makes the figure worse.
5. Report the result as it is: "verify: pass, 39 checks", or the warnings by name, or "not verified" and why.
   Never report a pass you did not get on the final file. If a check is wrong for your figure, say so; do not edit
   the figure to hide from it and do not touch the verifier.

## The stages

Cheapest first, so a broken file fails in milliseconds.

| Stage | Checks (id) | What a failure means |
|---|---|---|
| lint (no browser) | `lint.syntax` `lint.export` `lint.imports` `lint.determinism` `lint.network` `lint.dom` `lint.internals` `lint.names` `lint.size` | The source breaks a rule of the format: it does not parse, has no default export, imports something, uses `Math.random`, `Date.now` or a timer, reaches the network or the page, pokes at the engine's insides, or `update()` reads a state or hero id that does not exist (usually a typo; the message lists the real names). |
| load | `load.ready` `load.hang` `load.console` `load.network` `load.requests` `load.integrity` | `build()` threw (the message quotes the error and the line), the figure never finished loading (an endless loop), something was logged as an error, a request left the machine, or the figure replaced one of the engine's own methods. |
| structure | `structure.update` `structure.parts` `structure.weight` `structure.speed` `structure.hero` `structure.hero-visible` `structure.hero-size` `structure.empty` `structure.finite` `structure.open` `structure.engine` | `update()` threw; too few parts to read as an object (under 3 fails, under 5 warns) or too many; too slow to animate; no hero, a hero no pointer can reach because other parts cover it, or one too small to hit; a solid with no faces or NaN sizes; open meshes (a warning: fine for sheets and shells); a warning from the engine itself. |
| frames | `frames.in-frame` `frames.blank` `frames.contrast` `frames.fill` `frames.accent` `frames.intro` `frames.deterministic` | A part leaves the frame at some moment (the message names the part, the edge, the time and by how many pixels); nothing is drawn; the lines cannot be read; the figure is tiny or cramped in the frame; the accent colour is nowhere; the intro changes nothing; or the same time drew two different pictures. |
| demo | `demo.present` `demo.load` `demo.timing` `demo.in-frame` `demo.effect` | No demo (a warning: a video would show nothing happening), an invalid step, a step that can never play, a part that leaves the frame during the demo, or a demo that changes nothing on screen. |
| audit | `frames.audit` | The camera is pulled back and the pixels are counted: something is drawn outside the frame that the part positions did not account for. |
| looks | `looks.all` `looks.fixed-fill` | In one of the nine styles, light or dark, the figure is blank, unreadable, or loses its accent; or a part has a fixed fill colour that disappears against one theme's background. |
| interaction | `interaction.hover` `interaction.steady` `interaction.leave` `interaction.hover-clears` `interaction.again` `interaction.click` `interaction.response` `interaction.keyboard` `interaction.drag` `interaction.in-frame` `interaction.restore` `interaction.reduced` `interaction.phone` | A real mouse is moved onto the hero, pressed, moved away and dragged; Enter is pressed; the page is reloaded with reduced motion and at phone size. Failures: the hero cannot be hovered or runs away from the pointer, hover never ends, a second click is impossible, the figure does not visibly answer, a part leaves the frame when the camera is turned, the drawing is blank for visitors who asked for less motion, or it does not fit a phone. |

## The usual failures and what fixes them

| Message | Cause | Fix |
|---|---|---|
| "... leaves the frame at t=..." | A move in `update` or an intro reaches past the rest pose | `fit: { include: [[x, y, z]] }` with the far point of the move; or a smaller move |
| "The hero ... cannot be reached" | Another part is in front of it from the camera | Move the hero toward the front (-y) or right (+x), or raise it |
| "... does not visibly answer" | `update` ignores the pointer, or the move is a few pixels | Use `f.hover(id)`, `f.press(id)`, `f.on(id)` or a state, and make the move large enough to see |
| "The same moment drew two different pictures" | Something besides `f.t` and `f.s` decides the frame | Remove counters and variables that survive between frames |
| "The demo script is invalid" | A step breaks a rule | Do what the quoted engine message says |
| "... style and theme combinations failed" | A hard-coded colour (`fillWith('#...')`) or tones forced on every part | Leave fills and tones to the style |
| "update() reads a state that does not exist" | A typo in `f.s.name`, `f.hover('id')` ... | Use one of the names the message lists |
| "update() threw an error: rasm: .at() cannot be used inside update(f)" | A build-time call in `update` (it would change the rest pose for good) | The frame-time call the message names: `.offset()`, `.turn()`, `.grow()`, `.alpha()` |
| "... rasm: f.on() needs the id of a hero" / "there is no hero ..." | `f.hover`, `f.press`, `f.on` or `f.clicks` without an id, or with one that no part has | One of the hero ids the message lists |
| "The figure did not load: rasm: ..." | The engine refused something in the definition or in `build`: an unknown field or setting, a value of the wrong kind, an undefined argument | What the message says; it names the field or the call, and the line when the mistake is in `build` |
| "Only N parts" | A placeholder | Add the parts that make the silhouette specific |

## Reading the sheet

Rows, in order: the intro (start, half-way, landed, rest); the demo at its key moments; every style in light and
dark; the real-mouse frames (hover, click, dragged); the phone-sized frame. On each, ask:

- Is it the object? Would someone who was not told name it?
- Does every part sit where the real one sits: nothing floating, sunk or poking through?
- Is the hero obvious, and does what it does make sense?
- Is any area a tangle of lines? Is anything cut by the edge?
- Does it survive the other styles and the dark theme?

For a closer look at one frame: `rasm shot <dir> -o x.png --size 1400x1050 --dpr 2 [--t 3 --demo --style duo]`.

## What it cannot see

The verifier measures; it has no taste and no idea what the object is supposed to be. It does **not** catch:

- a figure that does not look like its subject, or looks cluttered or dull;
- a part that floats, or is misplaced but still inside the frame;
- a hero that does the wrong thing convincingly (the right response to the wrong idea).

Two of these are kept as seeded defects in the verifier's own exam (50 figures with one planted defect each, in
the project's repository), where it scores 48 of 50 and the two misses are exactly these. That is why the sheet exists and why looking at it is a step, not a courtesy.

When you can start a helper with no knowledge of the request, the strongest cheap test of likeness is a **blind
naming test**: make a small plain still and ask only "what object is this?".

```sh
rasm shot <dir> -o blind.png --size 480x360 --dpr 1 --style ink --theme light --stage 0
```

(`--dpr 1` keeps the picture at 480 x 360; a still is written at twice its size by default.)

If the answer is not your object (or a close synonym), the silhouette is not specific enough yet: add or enlarge
the parts that only this object has, and try again with a fresh helper.

## Can a figure cheat?

Not usefully. The verifier always loads this skill's own engine, never the copy beside the figure; lint refuses
access to the page and the engine's insides; the harness notices replaced engine methods; all pixel maths runs in
Node, outside the page; and the browser cannot reach the network. A figure that goes out of its way can still
mislead it in small ways (the project's repository lists them beside the exam), and none of them make a bad
drawing good. The only real way to pass is to be right.
