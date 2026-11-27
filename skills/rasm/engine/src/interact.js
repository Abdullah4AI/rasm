// Pointer, touch, wheel and keyboard. The hero answers hover, press and click; a drag turns the camera a little and
// it eases back; ctrl+wheel or a two-finger pinch zooms; a double click (or double tap) resets the view.
// The page is never taken hostage: a plain wheel and a vertical swipe still scroll it. The only hint is the cursor.

import { clamp } from './anim.js';

/** How far a drag can turn the camera (degrees), how fast (degrees per CSS px), and the zoom range. */
export const ORBIT = { az: 38, up: 22, down: 16, perPx: [0.32, 0.22], zoomMin: 0.8, zoomMax: 2.5, restAfter: 1.6 };

const SLOP = { mouse: 5, pen: 6, touch: 10 };   // CSS px a press may wander and still be a click
const LINGER = 0.45;                            // seconds a tapped hero stays hovered after the finger lifts
const DOUBLE_TAP = 0.35;                        // seconds between the two taps of a double tap

export function attachPointer(fig) {
  const c = fig.canvas;
  // pan-y: the browser keeps vertical swipes (the page scrolls, and we get a pointercancel); horizontal drags and
  // two-finger pinches come to us. `none` would trap a reader's thumb on every figure in a long page.
  c.style.touchAction = 'pan-y';
  const pts = new Map();   // pointers that are down: id -> { x, y }
  let drag = null;         // the press in progress: { id, x, y, az, el, hero, moved, type }
  let pinch = null;        // { d, zoom } while two fingers are down
  let idle = 0, linger = -1, homing = false, kbd = false, lastTap = null;
  const heroIds = () => [...fig.heroes.keys()];
  const rel = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const src = (e) => e.pointerType || 'mouse';
  const restCursor = () => (fig.orbitOn ? 'grab' : 'default');

  /** A real hand has arrived: the scripted demo stops where it is and the figure is live from this moment. */
  const wake = () => {
    if (fig.demoOn) {
      fig.demoOn = false; fig.demoSteps = []; fig.demoEvents = []; fig.demoStops = []; fig.demoPresses = []; fig.demoTurns = []; fig.loopOut = 0;
      fig.states.truncate(fig.t);
      fig.states.now = fig.t;
      // let go of whatever the script was holding
      for (const id of heroIds()) {
        if (fig.states.channels.get(`press:${id}`)?.targetAt(Infinity) > 0.5) fig.fire('up', id, { source: 'demo' });
        if (fig.states.channels.get(`hover:${id}`)?.targetAt(Infinity) > 0.5) fig.fire('leave', id, { source: 'demo' });
      }
      fig.pointer.hover = null;
    }
    if (!fig.playing) fig.play();
  };
  const setHover = (id, source = 'mouse') => {
    if (id === fig.pointer.hover) return;
    fig.states.now = fig.t;
    if (fig.pointer.hover) fig.fire('leave', fig.pointer.hover, { source });
    fig.pointer.hover = id;
    if (id) fig.fire('hover', id, { source });
    c.style.cursor = id ? 'pointer' : drag?.moved && fig.orbitOn ? 'grabbing' : restCursor();
  };
  const release = (source) => {   // the press ends without a click
    if (drag?.hero && !drag.released) { drag.released = true; fig.states.now = fig.t; fig.fire('up', drag.hero, { source }); }
  };
  const resetView = () => { homing = true; idle = 0; };

  const onDown = (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    wake();
    const [x, y] = rel(e);
    pts.set(e.pointerId, { x, y });
    fig.pointer.x = x; fig.pointer.y = y; fig.pointer.inside = true;
    if (pts.size === 2) {   // a second finger: this is a pinch, not a press
      release(src(e));
      if (drag?.type === 'touch') setHover(null, 'touch');
      drag = null; fig.pointer.down = false;
      const [a, b] = [...pts.values()];
      pinch = { d: Math.max(8, Math.hypot(a.x - b.x, a.y - b.y)), zoom: fig.orbit.zoom };
      homing = false;
      return;
    }
    if (pts.size > 2) return;
    try { c.setPointerCapture(e.pointerId); } catch { /* synthetic events have no capture */ }
    const hero = fig.pick(x, y);
    drag = { id: e.pointerId, x, y, az: fig.orbit.az, el: fig.orbit.el, hero, moved: false, released: false, type: src(e) };
    fig.pointer.down = true; linger = -1; homing = false;
    setHover(hero, src(e));   // a finger has no hover of its own: touching the hero is the hover
    if (hero) { fig.states.now = fig.t; fig.fire('down', hero, { source: src(e) }); }
  };

  const onMove = (e) => {
    const [x, y] = rel(e);
    if (pts.has(e.pointerId)) pts.set(e.pointerId, { x, y });
    if (pinch && pts.size >= 2) {
      wake();
      const [a, b] = [...pts.values()];
      if (fig.orbitOn) fig.orbit.zoom = clamp(pinch.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.d), ORBIT.zoomMin, ORBIT.zoomMax);
      idle = 0;
      return;
    }
    if (e.pointerType === 'touch' && !drag) return;   // the finger left over from a pinch
    wake();
    fig.pointer.x = x; fig.pointer.y = y; fig.pointer.inside = true;
    if (drag) {
      if (e.pointerId !== drag.id) return;
      const dx = x - drag.x, dy = y - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) > (SLOP[drag.type] || SLOP.mouse)) {
        drag.moved = true;            // from here on it is a drag: no click, the press lets go
        // a finger that sets off up or down is scrolling the page (the browser is about to take the gesture)
        drag.scroll = drag.type === 'touch' && Math.abs(dy) > Math.abs(dx);
        release(drag.type);
        setHover(null, drag.type);
        if (!drag.scroll && fig.orbitOn) c.style.cursor = 'grabbing';
      }
      if (drag.moved && !drag.scroll && fig.orbitOn) {
        fig.orbit.az = clamp(drag.az - dx * ORBIT.perPx[0], -ORBIT.az, ORBIT.az);
        fig.orbit.el = clamp(drag.el + dy * ORBIT.perPx[1], -ORBIT.down, ORBIT.up);
        idle = 0;
      }
      return;
    }
    setHover(fig.pick(x, y), src(e));
  };

  const end = (e, cancelled) => {
    pts.delete(e.pointerId);
    if (pinch) { if (pts.size < 2) pinch = null; idle = 0; return; }
    if (!drag || e.pointerId !== drag.id) return;
    const was = drag, [x, y] = rel(e), touch = was.type === 'touch';
    drag = null;
    fig.pointer.down = false; idle = 0;
    fig.states.now = fig.t;
    if (cancelled) {   // the browser took the gesture (a vertical swipe scrolls the page): nothing was pressed or turned
      if (was.moved) { fig.orbit.az = was.az; fig.orbit.el = was.el; }
      if (was.hero && !was.released) fig.fire('up', was.hero, { source: was.type });
      setHover(null, was.type);
      c.style.cursor = restCursor();
      return;
    }
    if (!was.moved && was.hero) {
      fig.fire('up', was.hero, { source: was.type });
      if (fig.pick(x, y) === was.hero) fig.fire('click', was.hero, { source: was.type, pressed: true });
      if (touch) linger = fig.t + LINGER;   // keep the hover a moment so the answer can be seen, then let go
    } else if (!touch) setHover(fig.pick(x, y), was.type);
    if (touch && !was.moved && !was.hero) {   // a double tap on empty ground resets the view, like a double click
      if (lastTap && fig.t - lastTap.t < DOUBLE_TAP && Math.hypot(x - lastTap.x, y - lastTap.y) < 32) { resetView(); lastTap = null; }
      else lastTap = { t: fig.t, x, y };
    }
    if (!fig.pointer.hover) c.style.cursor = restCursor();
  };
  const onUp = (e) => end(e, false);
  const onCancel = (e) => end(e, true);
  const onLost = (e) => { if (drag && e.pointerId === drag.id) end(e, true); };   // capture taken away without an up
  const onLeave = (e) => {
    fig.pointer.inside = false;
    if (!drag && e.pointerType !== 'touch') setHover(null, src(e));
  };

  const onWheel = (e) => {
    if (!fig.orbitOn || !(e.ctrlKey || e.metaKey)) return;   // plain scrolling belongs to the page
    e.preventDefault();
    wake();
    homing = false;
    fig.orbit.zoom = clamp(fig.orbit.zoom * Math.exp(-e.deltaY * 0.0016), ORBIT.zoomMin, ORBIT.zoomMax);
  };
  const onDouble = () => { wake(); resetView(); };

  // ---- keyboard: Tab focuses the figure (a ring shows), Enter or Space presses the hero, arrows change hero
  let kbdHero = 0;
  const ring = (on) => {
    if (!on) { c.style.outline = 'none'; return; }
    c.style.outline = `2px solid ${ringColour(fig.look)}`;
    c.style.outlineOffset = '-4px';
  };
  const onKey = (e) => {
    const ids = heroIds();
    if (e.key === 'Escape') { wake(); resetView(); return; }
    if (!ids.length) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();   // Space must not scroll the page while the figure has the focus
      if (e.repeat) return;
      wake();
      const id = fig.pointer.hover || ids[Math.min(kbdHero, ids.length - 1)];
      fig.states.now = fig.t; fig.fire('click', id, { source: 'keyboard' });
    } else if (ids.length > 1 && ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key)) {
      e.preventDefault(); wake();
      const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
      const cur = ids.indexOf(fig.pointer.hover);
      kbdHero = ((cur >= 0 ? cur : kbdHero) + step + ids.length) % ids.length;
      kbd = true; setHover(ids[kbdHero], 'keyboard');
    }
  };
  const onFocus = () => {
    let visible = true;
    try { visible = c.matches(':focus-visible'); } catch { /* very old browsers: show the ring */ }
    if (!visible) return;   // focus from a click: no ring, and the pointer already says where the hover is
    kbd = true; ring(true);
    const ids = heroIds();
    if (ids.length && !fig.pointer.hover) { wake(); setHover(ids[Math.min(kbdHero, ids.length - 1)], 'keyboard'); }
  };
  const onBlur = () => {
    ring(false);
    if (kbd) { kbd = false; if (!fig.pointer.inside) setHover(null, 'keyboard'); }
  };

  // Called once per live frame with the seconds since the last one.
  fig.tickOrbit = (dt) => {
    if (linger >= 0 && fig.t >= linger) { linger = -1; if (!drag && !kbd) setHover(null, 'touch'); }
    if (drag || pinch) return;
    const o = fig.orbit;
    if (homing) {   // double click: glide home quickly, zoom included
      const k = Math.exp(-dt * 9);
      o.az *= k; o.el *= k; o.zoom = 1 + (o.zoom - 1) * k;
      if (Math.abs(o.az) < 0.02 && Math.abs(o.el) < 0.02 && Math.abs(o.zoom - 1) < 0.002) { o.az = 0; o.el = 0; o.zoom = 1; homing = false; }
      return;
    }
    idle += dt;
    if (idle < ORBIT.restAfter) return;   // ease the camera back to its rest angle once the hand lets go
    const k = Math.exp(-dt * 4.2);
    o.az = Math.abs(o.az) < 0.02 ? 0 : o.az * k;
    o.el = Math.abs(o.el) < 0.02 ? 0 : o.el * k;
  };

  if (fig.heroes.size) c.tabIndex = 0;
  c.style.cursor = restCursor();
  const on = [
    ['pointermove', onMove], ['pointerdown', onDown], ['pointerup', onUp], ['pointercancel', onCancel], ['lostpointercapture', onLost],
    ['pointerleave', onLeave], ['wheel', onWheel, { passive: false }], ['dblclick', onDouble], ['keydown', onKey], ['focus', onFocus], ['blur', onBlur],
  ];
  for (const [type, fn, opt] of on) c.addEventListener(type, fn, opt);
  return () => {
    for (const [type, fn, opt] of on) c.removeEventListener(type, fn, opt);
    fig.tickOrbit = null;
  };
}

/** The focus ring: the accent when it stands out from the plate (3:1 or better), otherwise near-black or near-white. */
function ringColour(look) {
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const lum = (rgb) => 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
  const css = (rgb) => `rgb(${rgb.map((v) => Math.round(clamp(v) * 255)).join(' ')})`;
  const plate = lum(look.plate), accent = lum(look.accent);
  const ratio = (Math.max(plate, accent) + 0.05) / (Math.min(plate, accent) + 0.05);
  if (ratio >= 3) return css(look.accent);
  return plate > 0.4 ? '#15151a' : '#ffffff';
}

/**
 * Let the live clock sleep while nobody can see the figure: scrolled out of view, or in a hidden tab.
 * A figure below the fold therefore starts its intro when it first scrolls into view, not before.
 * @returns {() => void} stop watching
 */
export function watchVisibility(fig) {
  if (typeof document === 'undefined') return () => {};
  const io = typeof IntersectionObserver !== 'undefined'
    ? new IntersectionObserver((list) => { onScreen = list[list.length - 1].isIntersecting; sync(); })
    : null;
  // Until the observer has reported once (it always does, within a frame) the figure counts as out of view,
  // so a figure that starts below the fold never ticks before it is seen.
  let onScreen = !io, shown = document.visibilityState !== 'hidden';
  const sync = () => {
    fig.asleep = !(onScreen && shown);
    if (!fig.asleep) fig.loop?.();
    else if (fig.raf) { cancelAnimationFrame(fig.raf); fig.raf = 0; }   // the frame already asked for is not drawn
  };
  io?.observe(fig.container);
  const onVis = () => { shown = document.visibilityState !== 'hidden'; sync(); };
  document.addEventListener('visibilitychange', onVis);
  sync();
  return () => { io?.disconnect(); document.removeEventListener('visibilitychange', onVis); };
}
