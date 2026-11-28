// Rasm: interactive 3D line illustrations in three.js.
//
//   import { mount } from './rasm/rasm.js';
//   import def from './figure.js';          // a figure is one module with a default export and no imports
//   mount(document.getElementById('figure'), def);
//
// A figure definition
//   id        'desk-lamp'                      lowercase, dashes
//   title     'Desk lamp'                      read by screen readers
//   style     'ink' | 'spot' | 'bits' | 'duo' | 'tint' | 'block' | 'xray' | 'dots' | 'sketch' | { extends, ...overrides }
//   accent    '#f5821f'                        the one colour; styles derive every other tone from it
//   theme     'auto' | 'light' | 'dark'
//   camera    { view: 'iso' | 'dimetric' | 'low' | 'high' | 'front' | 'side' | 'top', azimuth, elevation, zoom }
//   stage     { grid: true | step, footprint: true | margin, seams: false }   or false (seams: the lines where parts meet)
//   intro     'assemble' | 'trace' | 'wipe' | 'pop' | 'fade' | 'rise' | 'none'   or { type, dur, stagger, delay, from, dist, out }
//   duration  seconds of the scripted loop (demo and video); left out, it fits the intro and the demo
//   aspect    '4 / 3'                          the frame's shape when the host element has no height of its own
//   hero      false                            a still: no part answers the pointer
//   seed      1                                changes the random-looking detail of styles (digits, grain, pencil wobble)
//   fit       { pad: 0.14, include: [[x, y, z], ...] }   extra points the frame must contain (the widest pose)
//   build(k)  make the parts with the kit; may return an object of references, passed to update as f.refs
//   states    { name: { value, k, c } | { mode: 'tween', dur, ease } | { mode: 'step' } }
//   on        { hover(id, s), leave(id, s), down(id, s), up(id, s), click(id, s) }   s.set / add / toggle / kick / tap / get / target
//   update(f) pose the parts for time f.t: f.s.<state>, f.hover(id), f.press(id), f.on(id), f.clicks(id), f.since(id)
//             (seconds since the last click), f.parts, f.refs, f.intro, f.reduced, f.demo, f.duration,
//             f.ramp(t, t0, t1, ease), f.pulse(...), f.clamp, f.lerp, f.ease
//   demo      a scripted cursor that drives the same handlers as a real one (and is what video export records):
//             [{ at: 2.0, hover: 'lid' }, { at: 2.6, click: 'lid', aim: 'knob' }, { at: 3.4, hold: 'lid', dur: 1 },
//              { at: 5, move: [0.2, 0.8] }, { at: 5.4, turn: [-25, 6], dur: 0.9 }, { at: 8, leave: true }]
//   cursor    'hand' | 'arrow' | false        the drawn cursor of the demo
//
// mount(element, definition, options): options override the definition and the URL.
//   { style, theme, accent, demo, loop, cursor, reduced, t, stage, orbit, transparent, dpr, interactive, url: false }
// URL parameters on any page that mounts a figure: ?style= ?theme= ?accent=2f6bff ?t=1.5 (freeze) ?demo=1 ?loop=0
// ?cursor=arrow ?stage=0 ?orbit=0 ?reduced=1 ?transparent=1 ?dpr=2
//
// Events on the element (they bubble): rasm:ready (detail: the figure), rasm:hover, rasm:leave, rasm:down, rasm:up,
// rasm:click (detail: { id, t, source: 'mouse' | 'touch' | 'pen' | 'keyboard' | 'demo', figure }).
//
// The figure: .play() .pause() .seek(t) .set({ style, theme, accent, stage, demo, transparent }) .dispose()
// Inspection (what the verifier reads): window.__rasm.figures[0].inspect(), .seek(t), .locate(id)
// Guides: references/api.md, shapes.md, styles.md, motion.md, interaction.md, embedding.md, export.md, verify.md

import { Figure, figure, mount, VERSION } from './src/figure.js';
import { STYLES, STYLE_NAMES, TONE_NAMES, resolveLook, DEFAULT_ACCENT, hex, toHex, mix, contrast, luminance, toneAt, readable, inkOn } from './src/styles.js';
import * as shapes from './src/shapes.js';
import * as solids from './src/solids.js';
import * as anim from './src/anim.js';
import * as THREE from './three.js';

export {
  Figure, figure, mount, VERSION, shapes, solids, anim, THREE,
  // styles: the presets, and the colour helpers a custom style can be checked with (references/styles.md)
  STYLES, STYLE_NAMES, TONE_NAMES, resolveLook, DEFAULT_ACCENT, hex, toHex, mix, contrast, luminance, toneAt, readable, inkOn,
};

// <rasm-figure src="./figure.js" look="bits" theme="dark" accent="#2f6bff" demo></rasm-figure>
// Attributes: src, look (the style), theme, accent, demo, loop="0", cursor, stage="0", orbit="0", transparent, reduced.
// Changing look, theme, accent, demo, stage or transparent later updates the figure in place; changing anything else reloads it.
// The mounted figure is the element's `.figure`. A failure sets data-rasm-error and fires a bubbling rasm:error.
if (typeof customElements !== 'undefined' && !customElements.get('rasm-figure')) {
  const LIVE = { look: 'style', theme: 'theme', accent: 'accent', demo: 'demo', stage: 'stage', transparent: 'transparent' };
  const on = (v) => v !== null && v !== '0' && v !== 'false';   // a bare attribute is on; "0" or "false" is off
  customElements.define('rasm-figure', class extends HTMLElement {
    static get observedAttributes() { return ['src', 'look', 'theme', 'accent', 'demo', 'loop', 'cursor', 'stage', 'orbit', 'transparent', 'reduced']; }

    connectedCallback() { this.started = true; this.load(); }

    disconnectedCallback() {
      this.started = false;
      this.loadId = (this.loadId || 0) + 1;   // a load still under way must not mount into a removed element
      this.figure?.dispose(); this.figure = null;
    }

    attributeChangedCallback(name, was, now) {
      if (!this.started || was === now) return;
      if (!this.figure || !(name in LIVE)) { this.load(); return; }
      try {
        const v = name === 'demo' || name === 'transparent' ? on(now) : name === 'stage' ? now !== '0' && now !== 'false' : now;
        if (v === null) { this.load(); return; }   // look, theme or accent removed: back to what the figure says
        this.figure.set({ [LIVE[name]]: v });
      } catch (e) { this.fail(e); }
    }

    options() {
      const a = (name) => this.getAttribute(name);
      const o = { url: false };
      if (this.hasAttribute('look')) o.style = a('look');
      if (this.hasAttribute('theme')) o.theme = a('theme');
      if (this.hasAttribute('accent')) o.accent = a('accent');
      if (this.hasAttribute('cursor')) o.cursor = a('cursor');
      for (const flag of ['demo', 'transparent', 'reduced']) if (this.hasAttribute(flag)) o[flag] = on(a(flag));
      for (const flag of ['loop', 'stage', 'orbit']) if (this.hasAttribute(flag)) o[flag] = on(a(flag));
      return o;
    }

    async load() {
      const id = this.loadId = (this.loadId || 0) + 1;
      this.figure?.dispose(); this.figure = null;
      this.removeAttribute('data-rasm-error');
      if (!this.style.display) this.style.display = 'block';
      const src = this.getAttribute('src');
      try {
        if (!src) throw new Error('rasm: <rasm-figure> needs a src attribute that points at a figure module, for example src="./figure.js".');
        const mod = await import(new URL(src, document.baseURI).href);
        if (id !== this.loadId) return;   // removed, or asked to load something else, while the module was on its way
        if (!mod.default) throw new Error(`rasm: ${src} has no default export. A figure module ends with: export default { id, build(k) { ... } }`);
        this.figure = mount(this, mod.default, this.options());
      } catch (e) { if (id === this.loadId) this.fail(e); }
    }

    fail(e) {
      const message = String(e?.message || e);
      this.setAttribute('data-rasm-error', message);
      console.error(e);
      this.dispatchEvent(new CustomEvent('rasm:error', { bubbles: true, detail: { message } }));
    }
  });
}
