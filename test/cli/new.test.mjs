import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rasm, scratch } from './helpers.mjs';

const read = (...p) => readFileSync(join(...p), 'utf8');
/** Load a generated figure in Node. The marker keeps `.js` an ES module on every Node 22, wherever the folder is. */
async function load(dir, ...p) {
  writeFileSync(join(dir, 'package.json'), '{ "type": "module" }\n');
  return (await import(pathToFileURL(join(dir, ...p)).href)).default;
}

test('new makes a figure, a page and a copy of the engine', async (t) => {
  const dir = scratch(t);
  const r = rasm(['new', 'Desk Lamp'], { cwd: dir });
  assert.equal(r.code, 0, r.err);
  const fig = join(dir, 'Desk Lamp');
  assert.deepEqual(readdirSync(fig).sort(), ['figure.js', 'index.html', 'rasm']);
  assert.ok(existsSync(join(fig, 'rasm', 'rasm.js')) && existsSync(join(fig, 'rasm', 'vendor', 'three.module.js')), 'the engine copy is complete');
  for (const f of ['figure.js', 'index.html']) assert.doesNotMatch(read(fig, f), /__[A-Z]+__/, `${f} has no placeholder left`);
  assert.match(read(fig, 'index.html'), /from '\.\/rasm\/rasm\.js'/);
  assert.match(read(fig, 'index.html'), /<title>Desk lamp<\/title>/);
  assert.match(r.out, /verify "Desk Lamp"/, 'the next command is printed, quoted where the name has a space');

  // The figure is one module without imports, so Node can load it as it is.
  const def = await load(dir, 'Desk Lamp', 'figure.js');
  assert.equal(def.id, 'desk-lamp');
  assert.equal(def.title, 'Desk lamp');
  assert.equal(def.style, 'spot');
  assert.equal(typeof def.build, 'function');
  assert.equal(typeof def.update, 'function');
  assert.ok(def.demo.some((s) => s.click === 'button'), 'the demo clicks the hero');
  assert.doesNotMatch(read(fig, 'figure.js').replace(/^\s*\/\/.*$/gm, ''), /\bimport\b|Math\.random|Date\.now/);
});

test('new refuses to overwrite, and --force replaces', (t) => {
  const dir = scratch(t);
  assert.equal(rasm(['new', 'a'], { cwd: dir }).code, 0);
  writeFileSync(join(dir, 'a', 'figure.js'), '// my work\n');
  const again = rasm(['new', 'a'], { cwd: dir });
  assert.equal(again.code, 2);
  assert.match(again.err, /already has figure\.js and index\.html\. Nothing was changed\..*--force/s);
  assert.equal(read(dir, 'a', 'figure.js'), '// my work\n', 'the existing file is untouched');
  const forced = rasm(['new', 'a', '--force'], { cwd: dir });
  assert.equal(forced.code, 0, forced.err);
  assert.match(read(dir, 'a', 'figure.js'), /export default/);
});

test('--id, --title and --style fill the template; odd characters stay safe', async (t) => {
  const dir = scratch(t);
  const title = `Maya's <desk> "lamp" \\ & co`;
  const r = rasm(['new', 'x', '--id', 'Reading Lamp!', '--title', title, '--style', 'bits'], { cwd: dir });
  assert.equal(r.code, 0, r.err);
  const def = await load(dir, 'x', 'figure.js');
  assert.equal(def.id, 'reading-lamp');
  assert.equal(def.title, title);
  assert.equal(def.style, 'bits');
  assert.match(read(dir, 'x', 'index.html'), /<title>Maya's &lt;desk&gt; "lamp" \\ &amp; co<\/title>/);
});

test('a folder that starts with a digit gets an id the engine accepts, and the command says so', async (t) => {
  const { figure } = await import('../../skills/rasm/engine/src/figure.js');
  const dir = scratch(t);
  const r = rasm(['new', '404-page'], { cwd: dir });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /The figure id is "fig-404-page": an id must start with a letter, so "fig-" was put in front of "404-page"/);
  assert.match(r.out, /--id <name>/, 'and how to choose another');
  const def = await load(dir, '404-page', 'figure.js');
  assert.equal(def.id, 'fig-404-page');
  assert.equal(def.title, '404 page', 'the title is made from the folder name, not from the prefixed id');
  assert.doesNotThrow(() => figure(def), 'the engine takes the scaffold as it is');
  assert.match(read(dir, '404-page', 'index.html'), /<title>404 page<\/title>/);

  // the same rule for an id given by hand, and no note when there is nothing to say
  const given = rasm(['new', 'x', '--id', '9lives'], { cwd: dir });
  assert.equal(given.code, 0, given.err);
  assert.equal((await load(dir, 'x', 'figure.js')).id, 'fig-9lives');
  assert.match(given.out, /"fig-" was put in front of "9lives"/);
  assert.doesNotMatch(rasm(['new', 'desk-lamp'], { cwd: dir }).out, /fig-/);

  // the engine's own message states the rule that was broken
  assert.throws(() => figure({ id: '404-page', build() {} }), /rasm: figure id must start with a lowercase letter .* got "404-page"/);
});

test('--engine shares one engine folder between figures', (t) => {
  const dir = scratch(t);
  const one = rasm(['new', 'site/lamp', '--engine', '../rasm'], { cwd: dir });
  assert.equal(one.code, 0, one.err);
  assert.match(one.out, /copied the engine to/);
  assert.ok(existsSync(join(dir, 'site', 'rasm', 'rasm.js')));
  assert.ok(!existsSync(join(dir, 'site', 'lamp', 'rasm')), 'no private copy');
  assert.match(read(dir, 'site', 'lamp', 'index.html'), /from '\.\.\/rasm\/rasm\.js'/);

  writeFileSync(join(dir, 'site', 'rasm', 'marker.txt'), 'same folder');
  const two = rasm(['new', 'site/kettle', '--engine', '../rasm'], { cwd: dir });
  assert.equal(two.code, 0, two.err);
  assert.match(two.out, /shares the engine already at/);
  assert.ok(existsSync(join(dir, 'site', 'rasm', 'marker.txt')), 'the shared engine was reused, not replaced');
  assert.match(read(dir, 'site', 'kettle', 'index.html'), /from '\.\.\/rasm\/rasm\.js'/);
});

test('--engine will not take over a folder that is something else', (t) => {
  const dir = scratch(t);
  assert.equal(rasm(['new', 'site/lamp'], { cwd: dir }).code, 0);
  const parent = rasm(['new', 'site/x', '--engine', '..'], { cwd: dir });
  assert.equal(parent.code, 2);
  assert.match(parent.err, /--engine must name a folder for the engine/);
  const other = rasm(['new', 'site/y', '--engine', '../lamp'], { cwd: dir });
  assert.equal(other.code, 2);
  assert.match(other.err, /is not a Rasm engine folder/);
  assert.ok(!existsSync(join(dir, 'site', 'x')) && !existsSync(join(dir, 'site', 'y')), 'a refused command creates nothing');
});

test('new on a path that is a file is refused', (t) => {
  const dir = scratch(t);
  writeFileSync(join(dir, 'taken'), '');
  const r = rasm(['new', 'taken'], { cwd: dir });
  assert.equal(r.code, 2);
  assert.match(r.err, /is a file/);
});
