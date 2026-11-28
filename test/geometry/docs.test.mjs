// references/shapes.md is what an agent reads to choose a maker. This runs every line of code in it against the
// real kit, and checks the defaults and numbers it states, so the page cannot drift from the engine.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nodeKit } from './kit-harness.mjs';
import { Part } from '../../skills/rasm/engine/src/kit.js';
import { Shape2 } from '../../skills/rasm/engine/src/shapes.js';

const doc = readFileSync(new URL('../../skills/rasm/references/shapes.md', import.meta.url), 'utf8');

/** Run code with a fresh kit and return the parts it made. */
function run(code, label) {
  const { k, fig } = nodeKit();
  try { new Function('k', code)(k); } catch (e) { throw new Error(`${label}\n  ${code.split('\n').join('\n  ')}\n  threw: ${e.message}`); }
  return fig.allParts.filter((p) => p !== fig.root);
}

function checkParts(parts, label, openAllowed) {
  let open = 0;
  for (const p of parts) {
    if (p.kind !== 'solid') continue;
    assert.ok(p.stats.triangles > 0, `${label}: a solid has no faces`);
    assert.deepEqual([p.stats.nonManifold, p.stats.degenerate, p.stats.nonFinite], [0, 0, 0], `${label}: non-manifold, degenerate, non-finite`);
    if (p.stats.open > 0) open++;
  }
  assert.equal(open, openAllowed, `${label}: ${open} solids with open edges, ${openAllowed} lines marked "// open"`);
}

test('every fenced code block in shapes.md runs and builds sound parts', () => {
  const blocks = [...doc.matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.ok(blocks.length >= 8, `found ${blocks.length} code blocks`);
  let lines = 0, made = 0;
  blocks.forEach((code, i) => {
    const statements = code.split('\n').filter((l) => l.trim());
    lines += statements.length;
    const parts = run(code, `code block ${i + 1}`);
    assert.ok(parts.length >= 1, `code block ${i + 1} makes at least one part`);
    made += parts.length;
    checkParts(parts, `code block ${i + 1}`, statements.filter((l) => l.includes('// open')).length);
  });
  assert.ok(lines >= 50 && made >= 45, `${lines} example lines ran and made ${made} parts`);
});

test('every recipe in the "How do I make" table runs and builds what it says', () => {
  const section = doc.slice(doc.indexOf('## How do I make'), doc.indexOf('## Pitfalls'));
  const rows = section.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| I want') && !l.startsWith('| ---'));
  assert.ok(rows.length >= 35, `found ${rows.length} recipes`);
  for (const row of rows) {
    const cells = row.split(' | ');
    const want = cells[0].replace(/^\| /, '');
    const code = row.slice(row.indexOf('`') + 1, row.lastIndexOf('`'));
    assert.ok(code.startsWith('k.') && !code.includes('`'), `the recipe for "${want}" is one expression: ${code}`);
    const { k, fig } = nodeKit();
    let result;
    try { result = new Function('k', `return (${code});`)(k); } catch (e) { throw new Error(`the recipe for "${want}" threw: ${e.message}\n  ${code}`); }
    assert.ok(result instanceof Part, `the recipe for "${want}" returns a part`);
    const parts = fig.allParts.filter((p) => p !== fig.root);
    assert.equal(parts.length, 1, `the recipe for "${want}" makes one part`);
    if (result.kind === 'solid') checkParts(parts, `the recipe for "${want}"`, 0);
    else assert.ok(result.stats.segments > 0, `the recipe for "${want}" draws lines`);
  }
});

test('every maker and method named in shapes.md exists', () => {
  const { k } = nodeKit();
  const names = new Set([...doc.matchAll(/\bk\.([a-zA-Z]+)/g)].map((m) => m[1]));
  for (const name of names) assert.ok(name in k, `k.${name} is mentioned in shapes.md but is not on the kit`);
  for (const name of new Set([...doc.matchAll(/\bk\.geo\.([a-zA-Z]+)/g)].map((m) => m[1]))) assert.equal(typeof k.geo[name], 'function', `k.geo.${name}`);
  // the raw makers the page lists by name
  const list = doc.slice(doc.indexOf('The names are'), doc.indexOf('with the same arguments'));
  const raw = [...list.matchAll(/`([a-zA-Z]+)`/g)].map((m) => m[1]);
  assert.ok(raw.length >= 15, `raw makers listed: ${raw}`);
  for (const name of raw) assert.equal(typeof k.geo[name], 'function', `k.geo.${name} is listed in shapes.md`);
  // the page covers every shape maker, solid maker and path helper the kit has
  const skip = ['geo', 'face', 'stroke', 'outline', 'strokes', 'group', 'grid', 'ringOf'];
  for (const name of Object.keys(k)) if (!skip.includes(name)) assert.ok(names.has(name), `k.${name} is on the kit but shapes.md does not mention it`);
  for (const method of ['at', 'on', 'sit', 'rot']) assert.equal(typeof Part.prototype[method], 'function', `part.${method}()`);
  for (const method of ['hole', 'translate', 'rotate', 'scale', 'mirror', 'center', 'round', 'offset', 'bounds']) assert.equal(typeof Shape2.prototype[method], 'function', `shape.${method}()`);
});

test('the defaults and numbers stated in shapes.md are the real ones', () => {
  const { k } = nodeKit();
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  const has = (shape, x, y) => shape.outer.some((p) => near(p[0], x) && near(p[1], y));
  // 2D
  assert.equal(k.circle(1).outer.length, 48);
  assert.equal(k.ellipse(2, 1).outer.length, 48);
  assert.ok(has(k.circle(1), 1, 0), 'a vertex of a circle lies on +x');
  assert.equal(k.rrect(4, 2, 0.5).outer.length, 4 * 9, 'rrect: 8 steps per corner');
  assert.ok(has(k.ngon(5, 1), 1, 0), 'ngon: a corner on +x');
  assert.ok(has(k.star(5, 1, 0.5), 0, 1), 'star: a tip on +y');
  assert.ok(has(k.sector(1, 20, 160), 0, 0), 'sector: its corner is the origin');
  assert.ok(near(Math.min(...k.gear(12, 1).outer.map((p) => Math.hypot(p[0], p[1]))), 0.82), 'gear: tooth depth 0.18 r');
  assert.equal(k.sector(1, 0, 360).holes.length + k.sector(1, 0, 360, 0.5).holes.length, 1, 'a full sector is a disc, or a ring with r0');
  const r4 = k.rrect(4, 2, [0.5, 0, 0, 0]);
  assert.ok(!has(r4, -2, -1) && has(r4, 2, -1) && has(r4, 2, 1) && has(r4, -2, 1), 'rrect: the first radius is the bottom-left corner');
  assert.ok(near(k.path('M0 0h8v4h-8z', { size: 2 }).bounds().w, 2), 'path: size sets the longer side');
  assert.ok(near(k.poly([[0, 0], [2, 0], [2, 2]]).bounds().minX, 0), 'poly is not re-centred');
  assert.ok(k.rect(2, 2).offset(0.5).area > 4 && k.ring(2, 1).offset(0.1).holes[0].every((p) => Math.hypot(p[0], p[1]) < 0.91), 'offset grows the outline and shrinks holes');
  assert.ok(near(k.rect(2, 1).translate(1, 0).rotate(90).bounds().cy, 1), 'rotate is counter-clockwise');
  // paths
  assert.equal(k.arc(1, 0, 360).length, 49);
  assert.equal(k.helix(1, 1, 1).length, 49);
  assert.equal(k.bezier([[0, 0, 0], [1, 1, 0], [2, 0, 0]]).length, 25);
  assert.equal(k.hang([0, 0, 0], [1, 0, 0], 0.2).length, 25);
  assert.deepEqual(k.arc(1, 0, 90, { plane: 'xz' }).at(-1).map((v) => Math.round(v * 1e9) / 1e9), [0, 0, 1]);
  assert.deepEqual(k.arc(1, 0, 90, { plane: 'yz' }).at(-1).map((v) => Math.round(v * 1e9) / 1e9), [0, 0, 1]);
  assert.ok(near(k.helix(1, 0.5, 3).at(-1)[2], 1.5), 'helix rises pitch per turn');
  assert.equal(k.polyline([[0, 0, 0], [2, 0, 0], [2, 2, 0]], { round: 0.5 }).length, 2 + 7, 'polyline: 6 steps per quarter turn');
  // solids
  const tris = (part) => part.stats.triangles, verts = (part) => part.stats.vertices;
  assert.equal(tris(k.sphere(1)), 2208);
  assert.equal(tris(k.torus(1, 0.3)), 2560);
  assert.equal(verts(k.cylinder(1, 1)), 2 * 48);
  assert.equal(verts(k.cone(1, 1)), 48 + 2);
  assert.equal(verts(k.pyramid(4, 1, 1)), 4 + 2);
  assert.equal(verts(k.tube([[0, 0, 0], [0, 0, 1]], 0.2)), 2 * 16);
  assert.equal(verts(k.lathe([[1, 0], [1, 1]])), 2 * 48 + 2);
  assert.equal(verts(k.capsule(0.5, 2)), 20 * 40 + 2);
  assert.equal(tris(k.surface((u, v) => [u, v, 0])), 2 * 24 * 24);
  assert.equal(verts(k.box(2, 2, 1, { round: 0.2 })), 4 * 6, 'box: 4 fillet steps');
  assert.equal(verts(k.box(2, 2, 1, { round: 0.2, seg: 1 })), 4 * 3, 'seg 1 is a flat bevel');
  assert.equal(k.rbox(2, 1.4, 1, 0.3).fig.allParts.length > 0 && k.geo.rbox(2, 1.4, 1, 0.3).rims.length, 6);
  assert.equal(k.geo.rbox(2, 1.4, 1, 0.3, { rims: 'top' }).rims.length, 1);
  assert.equal(k.pyramid(4, 1, 1).bounds().max[0], 1, 'pyramid: a corner of the base on +x');
  assert.equal(k.wedge(2, 3, 1).bounds().max[2], 1);
  // a default part draws edges sharper than 32 degrees: a 12-sided cylinder (30 degrees a side) is smooth; a round
  // maker with fewer sides raises its own crease so it stays round, unless a crease is given
  assert.equal(k.cylinder(1, 1, { seg: 12 }).stats.hard, 24);
  assert.equal(k.cylinder(1, 1, { seg: 10 }).stats.hard, 20);
  assert.equal(k.cylinder(1, 1, { seg: 10, crease: 32 }).stats.hard, 30);
  assert.equal(k.cylinder(1, 0.5, { seg: 6 }).stats.hard, 18, 'a 6-sided cylinder is a hexagonal bar: every edge is drawn');
  assert.equal(k.cylinder(1, 0.5, { seg: 8 }).stats.hard, 24, 'an 8-sided cylinder is an octagonal post');
  assert.equal(k.cylinder(1, 0.5, { seg: 9 }).stats.hard, 18, 'from 9 sides a cylinder is round: its two rims only');
  assert.equal(k.tube([[0, 0, 0], [2, 0, 0]], 0.1, { seg: 8 }).stats.hard, 16, 'an 8-sided tube: its two end rims only');
  assert.equal(k.prism(k.ngon(8, 1), 1).stats.hard, 24, 'a prism keeps its facets');
  assert.equal(k.cylinder(1, 1, { seg: 12, crease: 20 }).stats.hard, 36);
  // faceted solids show every facet: a low pyramid on a slab (its slopes meet the top at 17 degrees)
  const low = [[[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0], [0, 0, 1], [2, 0, 1], [2, 2, 1], [0, 2, 1], [1, 1, 1.3]], [[0, 1, 2, 3], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7], [4, 5, 8], [5, 6, 8], [6, 7, 8], [7, 4, 8]]];
  assert.equal(k.polyhedron(...low).stats.hard, 16);
  assert.equal(k.polyhedron(...low, { crease: 32 }).stats.hard, 12);
  assert.equal(k.hull(low[0]).stats.hard, 16);
  // lathe and loft keep their z values; tube and friends keep all their coordinates
  assert.equal(k.lathe([[1, 2], [1, 3]]).bounds().min[2], 2);
  assert.equal(k.loft([{ shape: k.rect(1, 1), z: 2 }, { shape: k.rect(1, 1), z: 3 }]).bounds().min[2], 2);
  assert.ok(near(k.tube([[5, 5, 5], [6, 5, 5]], 0.5).sit().bounds().min[2], 0), '.sit() grounds a part');
  // sweep: the shape's y axis is up, so a wide flat shape lies flat along a level path
  const flat = k.sweep(k.rect(1, 0.2), [[0, 0, 0], [3, 0, 0]]).size.map((v) => Math.round(v * 1e6) / 1e6);
  assert.deepEqual(flat, [3, 1, 0.2]);
  // a lathe slice starts on +x and turns counter-clockwise
  const slice = k.lathe([[1, 0], [1, 1]], { angle: 90 }).bounds();
  assert.ok(slice.min[0] > -1e-6 && slice.min[1] > -1e-6 && near(slice.max[0], 1) && Math.abs(slice.max[1] - 1) < 1e-6);
});

test('the pitfalls in shapes.md describe what really happens', () => {
  const { k } = nodeKit();
  // fillets are reduced to fit, silently
  const thin = k.box(1, 1, 0.2, { round: 5 });
  assert.equal(thin.stats.open, 0);
  assert.ok(Math.abs(thin.bounds().max[2] - 0.2) < 1e-6 && thin.stats.triangles > 12, 'the fillet was cut down to fit a height of 0.2');
  // thickness grows behind the surface: a sheet facing up at z = 1 fills downward
  assert.ok(Math.abs(k.surface((u, v) => [u, v, 1], 2, 2, { thickness: 0.25 }).bounds().min[2] - 0.75) < 1e-6);
  assert.ok(Math.abs(k.surface((u, v) => [u, v, 1], 2, 2, { thickness: 0.25, flip: true }).bounds().max[2] - 1.25) < 1e-6);
  // refusals named on the page
  assert.throws(() => k.loft([{ shape: k.ring(2, 1), z: 0 }, { shape: k.circle(1), z: 1 }]), /has a hole/);
  assert.throws(() => k.lathe([[1, 0], [-1, 1]]), /must not be negative/);
  assert.throws(() => k.lathe([[0, 0], [1, 0], [1.3, 1.4], [1.4, 1.4], [0.9, 0.12], [0, 0.12]]), /lathe profile crosses itself near \[radius, z\]/);
  assert.throws(() => k.lathe([[1, 0], [1.4, 0], [1.4, 0.8], [1, 0.8], [1, 0]]), /pass \{ closed: true \}/);
  assert.throws(() => k.lathe([[0.5, 0.4], [1.3, 0.4]]), /no thickness/);
  assert.throws(() => k.prism(k.shape([[0, 0], [2, 2], [2, 0], [0, 1.5]]), 1), /crosses itself near \[/);
  assert.throws(() => k.prism(k.rect(2, 2).hole(k.circle(0.5), 1, 0), 1), /a hole crosses the outline/);
  assert.throws(() => k.prism(k.rect(4, 2).hole(k.circle(0.5), 0.2, 0).hole(k.circle(0.5), -0.2, 0), 1), /two holes of its shape overlap/);
  assert.throws(() => k.prism(k.rect(4, 2).hole(k.rect(1, 1), 1.5, 0), 1), /a hole touches the outline .*use plate\.cut\(shape, x, y\) instead of hole\(\)/);
  // ... and the notch that message points to
  assert.equal(k.prism(k.rect(4, 2).cut(k.rect(1, 1), 1.5, 0), 1).stats.open, 0);
  assert.throws(() => k.prism(k.rect(4, 2).hole(k.circle(0.5)).hole(k.circle(0.5)), 1), /two holes of its shape touch .*same hole is there twice/);
  // a polyhedron with a corner in the middle of an edge that only one face lists has a crack
  const cube = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1], [0.5, 0, 0]];
  assert.ok(k.polyhedron(cube, [[0, 3, 2, 1, 8], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]).stats.open > 0);
  assert.equal(k.polyhedron(cube, [[0, 3, 2, 1, 8], [4, 5, 6, 7], [0, 8, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]).stats.open, 0);
  // path keeps one outline, paths returns them all
  assert.equal(k.paths('M0 4H2V12H0Z M0 0H2V2H0Z').length, 2);
  assert.ok(Math.abs(k.path('M0 4H2V12H0Z M0 0H2V2H0Z').area - 16) < 1e-9);
});
