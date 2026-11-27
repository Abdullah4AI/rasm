// A child that stands on its parent (knob.on(lid); lid.add(knob)) used to ride the parent's intro travel and add its
// own on top, so it started twice as far out as the frame has room for: the dial recipe failed its own verify with
// '"dial" touches the edge of the frame during the intro'. Each part now travels its own distance, in world space.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withFigure, skip } from './helpers.mjs';

const FIGURE = `export default {
  id: 'intro-travel',
  style: 'ink',
  hero: false,
  intro: { type: 'assemble', dist: 1, dur: 1, stagger: 0.5, delay: 0 },   // base at 0 s, lid at 0.5 s, knob at 1 s
  fit: { pad: 0.6 },
  build(k) {
    const base = k.box(3, 2, 1).name('base');
    const lid = k.box(3, 2, 0.3).on(base).name('lid');
    const knob = k.cylinder(0.2, 0.2).on(lid).name('knob');
    lid.add(knob);
    // a part inside a group that lies on its side: "from above" must still mean from above
    const laid = k.group().at(4, 0, 0.5).rot(90, 0, 0).name('laid');
    laid.add(k.box(0.4, 0.4, 0.4).name('inside').intro({ delay: 0, dur: 1 }));
  },
};
`;

test('a child travels its own intro distance, not its parent\'s as well; travel is a direction in the world', { skip }, async () => {
  await withFigure(FIGURE, async (s, loaded) => {
    assert.ok(loaded.ok, loaded.error);
    const z = (name) => s.fig(`f.named.get(${JSON.stringify(name)}).bounds({ own: true }).min[2]`);
    const y = (name) => s.fig(`f.named.get(${JSON.stringify(name)}).bounds({ own: true }).min[1]`);
    const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-4, `${what}: ${a}, expected ${b}`);
    await s.seek(10);
    const rest = { lid: await z('lid'), knob: await z('knob'), inside: [await y('inside'), await z('inside')] };
    near(rest.lid, 1, 'the lid rests on the base'); near(rest.knob, 1.3, 'the knob rests on the lid');

    await s.seek(0.75);                                  // the lid is a quarter into its glide, the knob has not set off
    const lidUp = (await z('lid')) - rest.lid;
    near(lidUp, 0.75 ** 3, 'the lid is on its way down (outCubic)');
    near((await z('knob')) - rest.knob, 1, 'the knob waits one full distance above its rest place, not 1 + the lid\'s 0.42');

    await s.seek(1.5);                                   // the lid has landed, the knob is half-way
    near((await z('lid')) - rest.lid, 0, 'the lid has landed');
    near((await z('knob')) - rest.knob, 0.5 ** 3, 'the knob glides down by itself');

    await s.seek(0.5);                                   // the part in the turned group: half-way through its own glide
    near((await z('inside')) - rest.inside[1], 0.5 ** 3, 'it comes from above ...');
    near((await y('inside')) - rest.inside[0], 0, '... and not along the axis of the group it lies in');
    assert.equal((await s.inspect()).error, null);
  });
});
