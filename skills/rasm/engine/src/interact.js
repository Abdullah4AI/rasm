// Pointer, wheel and keyboard. The hero answers hover and click; a drag turns the camera a little and it eases
// back; ctrl+wheel or a pinch zooms; a double click resets the view. The only hint is the cursor.

import { clamp } from './anim.js';

const AZ_LIMIT = 38, EL_UP = 22, EL_DOWN = 16, ZOOM_MIN = 0.8, ZOOM_MAX = 2.5, REST_AFTER = 1.6;

export function attachPointer(fig) {
  const c = fig.canvas;
  let drag = null;
  let idle = 0;
  const rel = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

  const wake = () => {
    if (fig.demoOn) { fig.demoOn = false; fig.demoSteps = []; fig.states.truncate(fig.t); }
    if (!fig.playing) fig.play();
  };
  const setHover = (id) => {
    if (id === fig.pointer.hover) return;
    fig.states.now = fig.t;
    if (fig.pointer.hover) fig.fire('leave', fig.pointer.hover);
    fig.pointer.hover = id;
    if (id) fig.fire('hover', id);
    c.style.cursor = id ? 'pointer' : drag?.moved ? 'grabbing' : fig.orbitOn ? 'grab' : 'default';
  };

  const onMove = (e) => {
    wake();
    const [x, y] = rel(e);
    fig.pointer.x = x; fig.pointer.y = y; fig.pointer.inside = true;
    if (drag) {
      const dx = x - drag.x, dy = y - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) > 5) { drag.moved = true; setHover(null); c.style.cursor = 'grabbing'; }
      if (drag.moved && fig.orbitOn) {
        fig.orbit.az = clamp(drag.az - dx * 0.32, -AZ_LIMIT, AZ_LIMIT);
        fig.orbit.el = clamp(drag.el + dy * 0.22, -EL_DOWN, EL_UP);
        idle = 0;
      }
      return;
    }
    setHover(fig.pick(x, y));
  };
  const onDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    wake();
    const [x, y] = rel(e);
    try { c.setPointerCapture(e.pointerId); } catch { /* synthetic events have no capture */ }
    drag = { x, y, az: fig.orbit.az, el: fig.orbit.el, hero: fig.pick(x, y), moved: false };
    fig.pointer.down = true;
  };
  const onUp = (e) => {
    if (!drag) return;
    const [x, y] = rel(e);
    const was = drag;
    drag = null;
    fig.pointer.down = false; idle = 0;
    if (!was.moved && was.hero && fig.pick(x, y) === was.hero) {
      setHover(was.hero);
      fig.states.now = fig.t;
      fig.fire('click', was.hero);
    } else setHover(fig.pick(x, y));
  };
  const onLeave = () => { fig.pointer.inside = false; if (!drag) setHover(null); };
  const onWheel = (e) => {
    if (!fig.orbitOn || !(e.ctrlKey || e.metaKey)) return; // plain scrolling belongs to the page
    e.preventDefault();
    wake();
    fig.orbit.zoom = clamp(fig.orbit.zoom * Math.exp(-e.deltaY * 0.0016), ZOOM_MIN, ZOOM_MAX);
  };
  const onDouble = () => { fig.orbit.zoom = 1; fig.orbit.az = 0; fig.orbit.el = 0; };
  const onKey = (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const id = fig.pointer.hover || [...fig.heroes.keys()][0];
    if (!id) return;
    e.preventDefault(); wake();
    fig.states.now = fig.t; fig.fire('click', id);
  };
  const onFocus = () => { const id = [...fig.heroes.keys()][0]; if (id && !fig.pointer.hover) { wake(); setHover(id); } };
  const onBlur = () => { if (!fig.pointer.inside) setHover(null); };

  // ease the camera back to its rest angle once the hand lets go
  fig.tickOrbit = (dt) => {
    if (drag) return;
    idle += dt;
    if (idle < REST_AFTER) return;
    const k = Math.exp(-dt * 4.2);
    fig.orbit.az = Math.abs(fig.orbit.az) < 0.02 ? 0 : fig.orbit.az * k;
    fig.orbit.el = Math.abs(fig.orbit.el) < 0.02 ? 0 : fig.orbit.el * k;
  };

  if (fig.heroes.size) c.tabIndex = 0;
  c.style.cursor = fig.orbitOn ? 'grab' : 'default';
  c.addEventListener('pointermove', onMove);
  c.addEventListener('pointerdown', onDown);
  c.addEventListener('pointerup', onUp);
  c.addEventListener('pointercancel', onUp);
  c.addEventListener('pointerleave', onLeave);
  c.addEventListener('wheel', onWheel, { passive: false });
  c.addEventListener('dblclick', onDouble);
  c.addEventListener('keydown', onKey);
  c.addEventListener('focus', onFocus);
  c.addEventListener('blur', onBlur);
  return () => {
    c.removeEventListener('pointermove', onMove); c.removeEventListener('pointerdown', onDown);
    c.removeEventListener('pointerup', onUp); c.removeEventListener('pointercancel', onUp);
    c.removeEventListener('pointerleave', onLeave); c.removeEventListener('wheel', onWheel);
    c.removeEventListener('dblclick', onDouble); c.removeEventListener('keydown', onKey);
    c.removeEventListener('focus', onFocus); c.removeEventListener('blur', onBlur);
  };
}
