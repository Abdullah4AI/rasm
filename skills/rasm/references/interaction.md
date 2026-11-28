# Interaction

What the pointer, a finger and the keyboard do to a figure, how a figure answers, and what the page hears.
Every code block on this page is run by the project's test suite, so what it shows is what the engine does.

## What each input does

| input | what happens |
|---|---|
| pointer over the hero | the cursor becomes a pointer; `hover` |
| press on the hero | `down` at once: the hero is held down while the button is |
| release without having moved | `up`, then `click`. A press may wander 5 px with a mouse, 6 with a pen, 10 with a finger and still be a click |
| drag, from anywhere (the hero too) | the press lets go without a click and the camera turns: 0.32 degrees per px sideways up to 38 either way, 0.22 per px up and down within -16..22. It eases back 1.6 s after release |
| pointer leaves mid-drag | the drag carries on outside the canvas and ends where the button is released |
| ctrl or cmd + wheel, trackpad pinch | zoom between 0.8 and 2.5 |
| plain wheel | nothing: the page scrolls |
| double click | the view glides home (angle and zoom) |
| tap on the hero | `hover` and `down` as the finger lands, `up` and `click` as it lifts; the hover stays 0.45 s so the answer can be seen, then `leave` |
| finger drag sideways | turns the camera |
| finger swipe up or down | the page scrolls; nothing is pressed, clicked or turned |
| two fingers | pinch to zoom the figure |
| double tap on empty ground | the view glides home |
| Tab | the figure takes the focus, a focus ring shows and its first hero is highlighted (`hover`) |
| Enter or Space | `click` on the highlighted hero (Space does not scroll the page) |
| arrow keys | the next or previous hero, when there are several |
| Escape | the view glides home |

**Scrolling is never taken away.** A plain wheel is left alone, and the canvas has `touch-action: pan-y`: the browser
keeps vertical swipes for the page and hands horizontal drags and pinches to the figure. `touch-action: none` would
trap a thumb on every figure of a long page; `auto` would give the figure no drags at all.

The focus ring only shows for keyboard focus, not for a click. It is drawn in the accent colour when that stands out
from the plate by 3:1, otherwise in near-black or near-white.

## Heroes

The hero is the part that takes the accent and answers the pointer. `part.name('lid').hero()` uses the part's name as
the hero id. **Parts that share an id act as one**: `knob.hero('lid')` puts the knob in the lid's family, so hovering
either is one hover and `f.hover('lid')` moves both. `part.accent()` gives the look without the behaviour.

- **A group can be the hero**: `k.group(panel, screen).name('lid').hero()` makes every part in the group the hero,
  whether it was added before or after the call. Turn or move the group in `update` and the whole hero moves.
- **A hero needs faces.** The pointer hits faces, so `.hero()` on a stroke (`k.stroke`, `k.outline`) or on a ghost
  throws, and so does `.ghost()` on a hero. Lines and glass become part of a hero by sitting in a hero group
  together with a solid; a flat hero is `k.face(shape)`, not `k.outline(shape)`.
- **Children of a hero answer as the hero**: a knob added to a hero lid is one target with it. It takes the accent
  colour too when it has the same id (`knob.hero('lid')`) or when the hero is the group that holds both.
- **A clone of a hero is a hero with the same id**: `knob.clone().move(1, 0, 0)` gives a second knob of the same
  family. For repeats that each answer on their own, give each its own numbered id instead.

**What the pointer hits**: the faces of solid parts that are drawn, at more than half opacity. Lines, ghosts,
hidden parts and parts faded below one half are passed through; a hero painted in the plate colour
(`.fillWith('plate')`) is still hit, and still hides what is behind it. A hero can answer without the accent
look: `.hero('frame').accent(false)`.

**A hit area** is a solid that is only a target: `k.box(4.6, 1.2, 2.6).hit('bike')` is not drawn, hides nothing
and does not count for the frame, and the pointer hits it as it hits the hero `bike`. Use one where the drawn hero
is a poor target: a whole object that should answer anywhere, the air between the spokes of a wheel, a part only
a few pixels wide. Place it like any solid, round the thing to click; a part in front of it still blocks the
pointer. The scripted cursor and the keyboard go to the drawn parts of the hero first.

A part in front of the hero blocks the pointer, exactly as it hides the hero's lines. `fig.locate('lid')` returns a
point in CSS px where the hero is really under the pointer (the middle of it when that is visible), or `null` when it
is completely covered: `rasm verify` fails a figure whose hero cannot be reached.

## How a figure answers

Four states come with every hero. Read them in `update(f)`:

| | | spring |
|---|---|---|
| `f.hover(id)` | 0..1 while the pointer is over the hero | `k: 210, c: 22` |
| `f.press(id)` | 0..1 while it is held down (at least 0.13 s, so a quick tap still shows) | `k: 520, c: 30` |
| `f.on(id)` | a toggle: every click flips it between 0 and 1 | `k: 170, c: 20` |
| `f.clicks(id)` | how many clicks so far | a step |

A figure without `update` gets a default answer: the hero lifts a little on hover and dips on press. For anything
more, write handlers and your own states (`motion.md` has a complete example):

```js figure
// A wall switch. The built-in toggle f.on('rocker') tilts the rocker and lights the lamp; a click handler adds a
// state of the figure's own: a kick that makes the rocker rattle as it lands.
export default {
  id: 'wall-switch',
  title: 'A wall switch; a click flips it and lights the lamp',
  style: 'spot',
  accent: '#f5821f',
  duration: 6,
  states: { rattle: { value: 0, k: 420, c: 9 } },

  build(k) {
    const plate = k.box(2.2, 0.3, 3.2, { r: 0.12 }).name('plate');
    const rocker = k.box(0.9, 0.32, 1.5, { r: 0.06 }).at(0, -0.3, 0.6).pivot(0, 0, 0.75).name('rocker').hero();
    const lamp = k.face(k.circle(0.16, 28), { plane: 'xz' }).at(0, -0.152, 2.65).name('lamp').accent();
    k.outline(k.circle(0.08, 16), { plane: 'xz' }).at(-0.75, -0.152, 0.35).name('screw-a');
    k.outline(k.circle(0.08, 16), { plane: 'xz' }).at(0.75, -0.152, 2.85).name('screw-b');
    return { rocker, lamp };
  },

  on: {
    click(id, s) { s.kick('rattle', id === 'rocker' ? 3 : 0); },   // every handler gets the hero id and the handle `s`
  },

  update(f) {
    const { rocker, lamp } = f.refs;
    rocker.turn(-8 + 16 * f.on('rocker') + 2 * f.hover('rocker') - 3 * f.press('rocker') + 10 * f.s.rattle, 0, 0);
    lamp.alpha(0.15 + 0.85 * f.on('rocker'));
  },

  demo: [
    { at: 2.0, hover: 'rocker' },
    { at: 2.6, click: 'rocker' },
    { at: 3.6, leave: true },
  ],
};
```

Handlers: `on.hover`, `on.leave`, `on.down`, `on.up`, `on.click`. Each is called as `(id, s)` at the moment of the
event; `s` is described in `motion.md`. They run for the real pointer, the keyboard and the scripted demo alike.

## What the page hears

Every event is also sent to the page as a bubbling DOM event on the figure's element:

| event | `event.detail` |
|---|---|
| `rasm:ready` | the figure (sent once, during `mount`, so listen on a parent or add the listener first) |
| `rasm:hover`, `rasm:leave`, `rasm:down`, `rasm:up`, `rasm:click` | `{ id, t, source, figure }`: the hero id, the clock time, `'mouse'`, `'pen'`, `'touch'`, `'keyboard'` or `'demo'`, and the figure |

```js page
// `el` is the element the figure was mounted in, `fig` the figure
const heard = [];
el.addEventListener('rasm:click', (e) => heard.push(`${e.detail.id} by ${e.detail.source} at ${e.detail.t.toFixed(1)}s`));
document.addEventListener('rasm:hover', (e) => heard.push(`hover in #${e.target.id}`));   // events bubble

fig.seek(4);                                         // a settled moment, so the hero can be found
const [x, y] = fig.locate('lid');                    // canvas px where the hero is really visible
const box = fig.canvas.getBoundingClientRect();
const at = { bubbles: true, clientX: box.left + x, clientY: box.top + y, pointerId: 1, pointerType: 'mouse', button: 0 };
fig.canvas.dispatchEvent(new PointerEvent('pointermove', at));
fig.canvas.dispatchEvent(new PointerEvent('pointerdown', at));
fig.canvas.dispatchEvent(new PointerEvent('pointerup', at));
console.assert(heard.join('; ') === 'hover in #figure; lid by mouse at 4.0s', heard.join('; '));
console.assert(fig.inspect().states['clicks:lid'] === 1 && fig.inspect().cursor === 'pointer');
```

## Switching it off

```js page
// `second` and `third` are two more empty elements of the page.
// No pointer, touch or keyboard at all (a still illustration); or keep hover and click but never turn or zoom:
const still = mount(document.getElementById('second'), def, { interactive: false, url: false });
const fixed = mount(document.getElementById('third'), def, { orbit: false, url: false });
console.assert(still.canvas.tabIndex === -1 && fixed.canvas.tabIndex === 0);
still.dispose(); fixed.dispose();
```

`?orbit=0` does the same as `orbit: false` from the URL.

## Accessibility

The canvas has `role="img"` and the figure's `title` as its label, so write the title as a sentence that says what
the picture shows and what the hero does. With a hero the canvas can be focused and pressed from the keyboard.
Visitors who ask for less motion get the settled drawing at once (`motion.md`).
