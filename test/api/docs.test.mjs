// references/api.md is what an agent reads to place parts. Every fenced js block in it runs here against the real
// kit, and the numbers it states are checked, so the page cannot drift from the engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nodeKit, box } from './helpers.mjs';

const doc = readFileSync(new URL('../../skills/rasm/references/api.md', import.meta.url), 'utf8');
const blocks = [...doc.matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1]);

/** Run a block with a fresh kit; return what it declared (every `const name = `) and the parts it made. */
function run(code, label) {
  const { k, fig } = nodeKit();
  const names = [...code.matchAll(/^\s*const (\w+) = /gm)].map((m) => m[1]);
  let vars;
  try { vars = new Function('k', `${code}\nreturn { ${names.join(', ')} };`)(k); } catch (e) { throw new Error(`${label}\n  ${code.split('\n').join('\n  ')}\n  threw: ${e.message}`); }
  return { vars, parts: fig.allParts.filter((p) => p !== fig.root) };
}

test('every fenced code block in api.md runs against the real kit', () => {
  assert.ok(blocks.length >= 2, `found ${blocks.length} code blocks`);
  blocks.forEach((code, i) => assert.ok(run(code, `code block ${i + 1}`).parts.length >= 1, `code block ${i + 1} makes a part`));
});

test('api.md, Tree: a child stands on its parent in either order, and at() is read in the parent\'s space', () => {
  const tree = blocks.find((b) => b.includes('lid.add(knob)'));
  assert.ok(tree, 'the block that stands a knob on a lid');
  const { vars } = run(tree, 'the lid and knob block');
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
  assert.ok(near(box(vars.knob), [-0.2, -0.2, 1.7, 0.2, 0.2, 1.9]), `the knob stands on the lid: ${box(vars.knob)}`);
  assert.ok(near(box(vars.peg), [0.9, -0.1, 1.7, 1.1, 0.1, 2.1]), `the peg stands on the lid: ${box(vars.peg)}`);
  assert.equal(vars.knob.parent, vars.lid);
  assert.equal(vars.peg.parent, vars.lid);

  const group = blocks.find((b) => b.includes('const head = k.group()'));
  assert.ok(group, 'the block that builds a group in its own coordinates');
  const made = run(group, 'the group block');
  assert.match(group, /ends at 0, 0\.7, 2\.6/);
  assert.deepEqual(box(made.vars.head), [-0.5, 0.2, 2.6, 0.5, 1.2, 3.6], 'the box is centred on x 0, y 0.7 and stands at z 2.6');
});

test('api.md, Rotation order: the worked example does what its comments say', () => {
  const block = blocks.find((b) => b.includes('const rolled'));
  assert.ok(block, 'the block with the post that is laid down');
  const { vars } = run(block, 'the rotation block');
  const r = (part) => box(part).map((v) => Math.round(v * 1000) / 1000);
  assert.deepEqual(r(vars.post), [-0.2, -3, -0.2, 0.2, 0, 0.2], 'laid down: y from -3 to 0');
  const rolled = r(vars.rolled);
  assert.deepEqual([rolled[1], rolled[4]], [-3, 0], 'rot(90, 0, 30) still points to the front: it only rolled');
  assert.ok(rolled[3] - rolled[0] < 0.6, `and it is no wider than a rolled post: ${rolled}`);
  const aimed = r(vars.aimed);
  assert.ok(aimed[3] > 1.6 && aimed[1] > -2.75 && aimed[1] < -2.65, `rot(90, 30, 0) is aimed towards +x: ${aimed}`);
  assert.deepEqual(r(vars.nested), aimed, 'the nested group gives the same pose');

  // turn() adds to the rest angles
  const { k, fig } = nodeKit();
  const laid = k.box(0.4, 0.4, 3).rot(90, 0, 0);
  fig.phase = 'update';
  laid.turn(0, 0, 30).sync();
  assert.deepEqual(box(laid).map((v) => Math.round(v * 1000) / 1000), rolled, 'turn(0, 0, 30) on the laid-down post rolls it');
});
