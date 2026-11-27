// "Unknown fields are rejected, so a typo cannot hide" (references/api.md) used to hold for the top level only:
// inside camera, fit, stage, theme and on, a wrong name or a wrong shape of value was ignored without a word.
// figure() is the engine's own check; it runs in Node.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { figure } from '../../skills/rasm/engine/src/figure.js';
import { thrown, withFigure, skip } from './helpers.mjs';

const check = (patch) => thrown(() => figure({ id: 'x', build() {}, ...patch }));

// [what the author wrote, what the message must say]
const REFUSED = [
  // the reviewer's cases
  [{ camera: 'front' }, /^rasm: camera must be an object such as \{ view: 'front' \}.*got "front"\. For that view write camera: \{ view: 'front' \}\./],
  [{ camera: { azimut: 20, zooom: 2 } }, /^rasm: camera has an unknown setting "azimut"\. Did you mean "azimuth"\? Settings of camera: view, azimuth, elevation, zoom\./],
  [{ fit: { include: [0, 0, 5] } }, /^rasm: fit\.include must be a list of points, each \[x, y, z\].*got \[0,0,5\]\. One point still needs the outer brackets/],
  [{ fit: { includes: [[0, 0, 5]], padding: 0.2 } }, /^rasm: fit has an unknown setting "includes"\. Did you mean "include"\? Settings of fit: pad, include\./],
  [{ stage: 'none' }, /^rasm: stage must be false \(no floor grid, no footprint\) or an object \{ grid, footprint, seams \}, got "none"\./],
  [{ stage: { gird: false } }, /^rasm: stage has an unknown setting "gird"\. Did you mean "grid"\? Settings of stage: grid, footprint, seams\./],
  [{ theme: 'night' }, /^rasm: there is no theme "night"\. Themes: auto, light, dark/],
  [{ on: { press() {} } }, /^rasm: on\.press is not an event, so it would never be called\. Events: hover, leave, down, up, click\. Did you mean on\.down\?.*f\.press\(id\)/],
  // the rest of each nested field
  [{ camera: { view: 'isometric' } }, /^rasm: there is no camera view "isometric"\. Views: iso, dimetric, low, high, front, side, top\./],
  [{ camera: { zoom: 0 } }, /^rasm: camera\.zoom must be a number above 0 .*got 0\./],
  [{ camera: { zoom: '2' } }, /^rasm: camera\.zoom must be a number above 0 .*got "2"\./],
  [{ camera: { azimuth: '20' } }, /^rasm: camera\.azimuth must be a number of degrees/],
  [{ camera: { elevation: 120 } }, /^rasm: camera\.elevation must be a number of degrees from 0 \(eye level\) to 90 \(straight down\), got 120\./],
  [{ camera: ['front'] }, /^rasm: camera must be an object/],
  [{ fit: [[0, 0, 5]] }, /^rasm: fit must be an object such as \{ pad: 0\.2, include: \[\[0, 0, 5\]\] \}/],
  [{ fit: { pad: -0.4 } }, /^rasm: fit\.pad must be a number, zero or more .*got -0\.4\. To come closer use camera: \{ zoom \}\./],
  [{ fit: { include: [[0, 0]] } }, /^rasm: fit\.include must be a list of points, each \[x, y, z\]/],
  [{ fit: { include: [[0, 0, NaN]] } }, /^rasm: fit\.include must be a list of points/],
  [{ stage: { grid: 'fine' } }, /^rasm: stage\.grid must be true, false or the size of one square/],
  [{ stage: { footprint: -1 } }, /^rasm: stage\.footprint must be true, false or its margin/],
  [{ stage: { seams: 0 } }, /^rasm: stage\.seams must be true or false, got 0\./],
  [{ stage: 0 }, /^rasm: stage must be false/],
  [{ on: { click: 'open' } }, /^rasm: on\.click must be a function, on: \{ click\(id, s\) \{ \.\.\. \} \}, got "open"\./],
  [{ on: { clik() {} } }, /^rasm: on\.clik is not an event.*Did you mean on\.click\?/],
  [{ on: { mouseover() {} } }, /Did you mean on\.hover\?/],
  [{ on() {} }, /^rasm: on must be an object of handlers/],
  [{ states: 'open' }, /^rasm: states must be an object of named states/],
  [{ states: { open: 'yes' } }, /^rasm: state "open" must be a number or \{ value, k, c \}/],
  [{ states: { open: { mode: 'twen' } } }, /^rasm: there is no state mode "twen"\. Modes: spring, tween, step\./],
  [{ states: { open: { durr: 1 } } }, /^rasm: state "open" has an unknown setting "durr"/],
  [{ intro: 5 }, /^rasm: intro must be a name \(assemble, trace, wipe, pop, fade, rise, none\) or an object/],
  [{ intro: 'slide' }, /^rasm: there is no intro "slide"\. Intros: /],
  [{ intro: { type: 'pop', durr: 1 } }, /^rasm: intro has an unknown setting "durr"/],
  [{ intro: { dur: -1 } }, /^rasm: intro: dur must be a number, zero or more/],
  [{ title: 42 }, /^rasm: title must be a string .*got 42\./],
  [{ style: 5 }, /^rasm: style must be a name \(ink, spot, .*\) or an object like \{ extends: 'spot'/],
  [{ style: 'neon' }, /^rasm: there is no style "neon"\. Styles: /],
  [{ accent: 'orange' }, /^rasm: accent "orange" is not a colour\. Write it as '#rrggbb'/],
  [{ accent: '' }, /^rasm: accent "" is not a colour/],
  [{ duration: '6' }, /^rasm: duration must be a positive number of seconds, got "6"\./],
  [{ duration: 0 }, /^rasm: duration must be a positive number of seconds, got 0\./],
  [{ update: 'spin' }, /^rasm: update must be a function, update\(f\) \{ \.\.\. \}, got "spin"\./],
  [{ demo: { at: 2, click: 'lid' } }, /^rasm: demo must be a list of steps like \[\{ at: 2, click: "lid" \}\]/],
  [{ aspect: 'wide' }, /^rasm: aspect must be the frame's width \/ height, such as '4 \/ 3'/],
  [{ seed: 'abc' }, /^rasm: seed must be a number, got "abc"\./],
  [{ hero: 'lid' }, /^rasm: in the definition, hero can only be false/],
  [{ colour: '#f00' }, /^rasm: figure has an unknown field "colour"\. Known fields: id, title, /],
  [{ durration: 9 }, /^rasm: figure has an unknown field "durration"\. Did you mean "duration"\?/],
];

test('a wrong name or a wrong shape of value inside the definition is refused, with the field and what it takes', () => {
  for (const [patch, says] of REFUSED) {
    const message = check(patch);
    assert.ok(message, `${JSON.stringify(patch)} was accepted`);
    assert.match(message, says, JSON.stringify(patch));
    assert.match(message, /^rasm: /);
  }
});

test('every documented form of every field is accepted', () => {
  const ACCEPTED = [
    {}, { title: 'A lamp' }, { style: 'bits' }, { style: { extends: 'spot', plate: '#0b1020' } }, { accent: '#2f6bff' }, { accent: '#f80' },
    { theme: 'auto' }, { theme: 'light' }, { theme: 'dark' },
    { camera: {} }, { camera: { view: 'front' } }, { camera: { view: 'top', zoom: 1.4 } }, { camera: { azimuth: -62, elevation: 14 } }, { camera: { elevation: 0 } }, { camera: { elevation: 90 } },
    { stage: false }, { stage: true }, { stage: {} }, { stage: { grid: 0.5, footprint: 1, seams: false } }, { stage: { grid: false, footprint: false } },
    { intro: 'none' }, { intro: { type: 'assemble', dur: 0.6, stagger: 0.14, delay: 0.2, from: [1, 0, 0], dist: 2, out: false } }, { intro: { out: 1.2 } },
    { duration: 7.5 }, { fit: {} }, { fit: { pad: 0 } }, { fit: { pad: 0.3, include: [[0, 0, 5], [1, -2, 0]] } }, { fit: { include: [] } },
    { states: {} }, { states: { open: 0.5, tilt: { mode: 'tween', dur: 0.35, ease: 'outCubic' }, count: { mode: 'step' }, spring: { value: 0, k: 120, c: 14 } } },
    { on: {} }, { on: { hover() {}, leave() {}, down() {}, up() {}, click() {} } }, { update() {} },
    { demo: [] }, { demo: [{ at: 2, click: 'lid' }] }, { cursor: 'arrow' }, { hero: false }, { aspect: '1 / 1' }, { aspect: '16/9' }, { aspect: 1.5 }, { seed: 7 },
  ];
  for (const patch of ACCEPTED) assert.equal(check(patch), null, JSON.stringify(patch));
});

test('in the browser the refusal is what the author is told, before build() runs', { skip }, async () => {
  const source = `export default {
  id: 'm-on-press',
  build(k) { k.box(3, 2, 1).name('body'); k.cylinder(0.5, 0.6).at(0.6, 0, 1).name('knob').hero(); },
  states: { lit: { mode: 'tween', dur: 0.4 } },
  on: { press(id, s) { s.toggle('lit'); } },
};
`;
  await withFigure(source, async (s, loaded) => {
    assert.equal(loaded.ok, false);
    assert.match(loaded.error, /^rasm: on\.press is not an event, so it would never be called\. Events: hover, leave, down, up, click\. Did you mean on\.down\?/);
  });
});
