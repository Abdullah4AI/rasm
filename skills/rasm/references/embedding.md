# Embedding

Putting a figure in a page: the plain page, `mount()` and its options, the `<rasm-figure>` element, an iframe, URL
parameters, sizing, theming from the host page, events and disposal.
Every code block on this page is run by the project's test suite, so what it shows is what the engine does.

## The plain page

`rasm new <dir>` writes this next to `figure.js`, with a copy of the engine in `rasm/`. It needs a web server
(`rasm serve <dir>`), because modules do not load from `file://`.

```html index.html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Storage jar</title>
<style>
  html, body { margin: 0; height: 100%; }
  #figure { width: 100%; height: 100%; }
</style>
</head>
<body>
<div id="figure"></div>
<script type="module">
  import { mount } from './rasm/rasm.js';
  import figure from './figure.js';
  mount(document.getElementById('figure'), figure);
</script>
</body>
</html>
```

## mount(element, definition, options)

Returns the figure. Options win over the figure's own settings and over the URL.

| option | |
|---|---|
| `style` | `'ink'`, `'spot'`, `'bits'`, `'duo'`, `'tint'`, `'block'`, `'xray'`, `'dots'`, `'sketch'` |
| `theme` | `'auto'` (follows the visitor's light or dark setting), `'light'`, `'dark'` |
| `accent` | `'#2f6bff'` |
| `demo` | `true` plays the scripted demo, in a loop |
| `loop` | `false` plays the demo once |
| `cursor` | `'hand'`, `'arrow'`, `false`: the drawn cursor of the demo |
| `reduced` | `true` shows the settled drawing at once (default: the visitor's reduced-motion setting) |
| `t` | freeze the clock at this second |
| `stage` | `false` hides the floor grid and the footprint |
| `orbit` | `false`: no camera turning or zoom |
| `interactive` | `false`: no pointer, touch or keyboard at all |
| `transparent` | `true`: no plate behind the drawing, the page shows through around it |
| `dpr` | device pixel ratio to draw at (default: the screen's, at most 2) |
| `url` | `false`: ignore the URL parameters (use it when a page holds several figures) |

```js page
// the figure that mount() returned
fig.pause();                                // stop the clock
fig.seek(1.5);                              // draw exactly t = 1.5 s (and stay there)
fig.play();                                 // carry on from there
fig.set({ style: 'bits', theme: 'dark', accent: '#00a36c' });   // change the look in place; also stage, demo, transparent
const info = fig.inspect();                 // plain JSON: style, theme, t, duration, introEnd, size, camera, parts, heroes, states, warnings
console.assert(info.style === 'bits' && info.theme === 'dark' && info.accent === '#00a36c' && info.introEnd === fig.introEnd);
fig.set({ style: 'spot', theme: 'light', accent: '#2f6bff' });
```

## The element

Importing the engine once defines `<rasm-figure>`. It loads the module in `src`, mounts it in itself and disposes it
when it is removed from the page.

```html element.html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Two jars</title>
<style>
  body { margin: 24px; font: 16px system-ui; }
  rasm-figure { width: min(100%, 520px); aspect-ratio: 4 / 3; margin-bottom: 16px; }
</style>
<script type="module" src="./rasm/rasm.js"></script>
</head>
<body>
<rasm-figure id="one" src="./figure.js"></rasm-figure>
<rasm-figure id="two" src="./figure.js" look="bits" theme="dark" accent="#f5821f" demo cursor="arrow"></rasm-figure>
</body>
</html>
```

Attributes: `src`, `look` (the style; `style` is taken by HTML), `theme`, `accent`, `demo`, `loop="0"`, `cursor`,
`stage="0"`, `orbit="0"`, `transparent`, `reduced`. Changing `look`, `theme`, `accent`, `demo`, `stage` or
`transparent` later updates the figure in place; changing anything else loads it again. The figure is the element's
`.figure`. If loading fails the element gets a `data-rasm-error` attribute with the message and fires `rasm:error`.
URL parameters are ignored by the element, so several can share a page.

## An iframe

Any page that mounts a figure can be framed. It reads its look from its own URL, so one page serves every variant.

```html iframe.html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>A framed jar</title>
</head>
<body>
<iframe src="./index.html?style=tint&theme=dark&demo=1&cursor=arrow" title="A storage jar; clicking the lid opens it"
  width="480" height="360" style="border: 0" loading="lazy"></iframe>
</body>
</html>
```

| URL parameter | |
|---|---|
| `?style=bits` `?theme=dark` `?accent=2f6bff` | the look (the accent without `#`) |
| `?demo=1` `?loop=0` `?cursor=arrow` `?cursor=0` | the scripted demo |
| `?t=1.5` | freeze the clock |
| `?reduced=1` | the settled drawing at once |
| `?stage=0` `?orbit=0` `?transparent=1` `?dpr=2` | as the options above |

## Size and shape

- The figure fills its element and follows it when it is resized. Give the element a size with CSS.
- An element with no height of its own gets `aspect-ratio: 4 / 3` (or the figure's `aspect: '16 / 9'`).
- The drawing is fitted to the element with `fit.pad` of margin (0.14 of the drawing's size) whatever the shape, so
  one figure works in a wide banner and in a tall phone frame.
- It draws at the screen's pixel ratio, at most 2. `dpr` overrides that.

```js page
el.style.width = '300px'; el.style.height = '400px';     // a tall frame
fig.seek(4);                                              // any frame picks up the new size
const size = fig.inspect().size, frame = fig.inspect().frame;
console.assert(size.width === 300 && size.height === 400);
console.assert(frame.margin.left > 6 && frame.margin.right > 6 && frame.margin.top > 6 && frame.margin.bottom > 6);
el.style.width = ''; el.style.height = '';
```

## Taking the look from the host page

`theme: 'auto'` (the default) follows the visitor's light or dark setting and switches live. To follow the page's own
theme switch or brand colour, pass them in and call `set` when they change:

```js page
document.documentElement.style.setProperty('--brand', '#d6336c');
const brand = getComputedStyle(document.documentElement).getPropertyValue('--brand').trim();
fig.set({ accent: brand, theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light' });
console.assert(fig.inspect().accent === '#d6336c');
// a figure draws its own plate; this is its colour, should the page want to match it
document.body.style.background = fig.inspect().plate;
// or drop the plate: the page shows through around the drawing (faces stay in the plate colour, so they still hide lines)
fig.set({ transparent: true });
console.assert(getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)');
fig.set({ transparent: false, accent: '#2f6bff' });
document.body.style.background = '';
```

## Events

`rasm:ready`, `rasm:hover`, `rasm:leave`, `rasm:down`, `rasm:up` and `rasm:click` bubble from the figure's element
(`interaction.md` lists their details). `rasm:ready` is sent during `mount`, so listen on a parent, or first:

```js page
const host = document.getElementById('second');     // another empty element of the page
let ready = null;
document.addEventListener('rasm:ready', (e) => { ready = e.detail; }, { once: true });
const another = mount(host, def, { url: false, style: 'ink' });
console.assert(ready === another && window.__rasm.figures.includes(another));
```

## Several figures, and taking one away

Figures on one page are independent: each has its own canvas, clock and states. Each also holds a WebGL context, and
a browser allows about 16 of those per page. A figure that is no longer shown must be disposed, which stops its
clock, removes its listeners and canvas and **releases the context at once**:

```js page
const before = window.__rasm.figures.length;
for (let i = 0; i < 20; i++) {
  const temp = mount(document.getElementById('third'), def, { url: false });
  temp.dispose();
}
console.assert(window.__rasm.figures.length === before);
console.assert(fig.canvas.getContext('webgl2').isContextLost() === false);   // the first figure was not pushed out
```

In a framework, call `dispose()` where the component unmounts. `<rasm-figure>` does it by itself.
