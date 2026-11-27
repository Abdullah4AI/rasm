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
//   stage     { grid: true | step, footprint: true | margin }   or false
//   intro     'assemble' | 'trace' | 'wipe' | 'pop' | 'fade' | 'rise' | 'none'   or { type, dur, stagger, delay, from, dist }
//   duration  seconds of the scripted loop (demo and video)
//   fit       { pad: 0.14, include: [[x, y, z], ...] }   extra points the frame must contain (the widest pose)
//   build(k)  make the parts with the kit; may return an object of references, passed to update as f.refs
//   states    { name: { value, k, c } | { mode: 'tween', dur, ease } | { mode: 'step' } }
//   on        { hover(id, s), leave(id, s), click(id, s) }      s.set / s.add / s.toggle / s.kick / s.tap / s.get / s.target
//   update(f) pose the parts for time f.t: f.s.<state>, f.hover(id), f.press(id), f.on(id), f.clicks(id), f.parts, f.refs,
//             f.ramp(t, t0, t1, ease), f.pulse(...), f.clamp, f.lerp, f.ease
//   demo      [{ at: 2.0, hover: 'lid' }, { at: 2.6, click: 'lid' }, { at: 4, leave: true }]   a scripted cursor
//
// URL parameters on any page that mounts a figure: ?style= ?theme= ?accent=2f6bff ?t=1.5 (freeze) ?demo=1 ?stage=0
// ?orbit=0 ?reduced=1 ?transparent=1 ?dpr=2
//
// Inspection (what the verifier reads): window.__rasm.figures[0].inspect(), .seek(t), .set({ style, theme, accent }), .locate(id)

import { Figure, figure, mount, VERSION } from './src/figure.js';
import { STYLES, STYLE_NAMES, resolveLook, DEFAULT_ACCENT, hex, toHex, mix } from './src/styles.js';
import * as shapes from './src/shapes.js';
import * as solids from './src/solids.js';
import * as anim from './src/anim.js';
import * as THREE from './three.js';

export { Figure, figure, mount, VERSION, STYLES, STYLE_NAMES, resolveLook, DEFAULT_ACCENT, hex, toHex, mix, shapes, solids, anim, THREE };

// <rasm-figure src="./figure.js" look="bits" theme="dark" accent="#2f6bff" demo></rasm-figure>
if (typeof customElements !== 'undefined' && !customElements.get('rasm-figure')) {
  customElements.define('rasm-figure', class extends HTMLElement {
    async connectedCallback() {
      if (this.figure || this.loading) return;
      this.loading = true;
      if (!this.style.display) this.style.display = 'block';
      const src = this.getAttribute('src');
      try {
        if (!src) throw new Error('rasm: <rasm-figure> needs a src attribute that points at a figure module.');
        const mod = await import(new URL(src, document.baseURI).href);
        const opts = { url: false };
        if (this.hasAttribute('look')) opts.style = this.getAttribute('look');
        if (this.hasAttribute('theme')) opts.theme = this.getAttribute('theme');
        if (this.hasAttribute('accent')) opts.accent = this.getAttribute('accent');
        if (this.hasAttribute('demo')) opts.demo = true;
        if (this.hasAttribute('transparent')) opts.transparent = true;
        this.figure = mount(this, mod.default, opts);
      } catch (e) {
        this.setAttribute('data-rasm-error', String(e.message || e));
        console.error(e);
      } finally { this.loading = false; }
    }
    disconnectedCallback() { this.figure?.dispose(); this.figure = null; }
  });
}
