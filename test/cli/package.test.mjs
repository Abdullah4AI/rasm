// What a stranger installs from GitHub: the plugin manifests, the licence files and the documents must agree
// with the code they describe.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { rasm, ROOT, SKILL } from './helpers.mjs';

const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
const json = (...p) => JSON.parse(read(...p));

test('the plugin manifest, package.json and the engine carry the same version', () => {
  const engine = /VERSION\s*=\s*'([^']+)'/.exec(readFileSync(join(SKILL, 'engine', 'src', 'figure.js'), 'utf8'))[1];
  assert.equal(json('.claude-plugin', 'plugin.json').version, engine, 'bump .claude-plugin/plugin.json with the engine, or installed copies never update');
  assert.equal(json('package.json').version, engine);
});

test('the marketplace lists the plugin that lives at the repository root', () => {
  const plugin = json('.claude-plugin', 'plugin.json');
  const market = json('.claude-plugin', 'marketplace.json');
  assert.equal(plugin.name, 'rasm');
  assert.match(plugin.name, /^[a-z0-9][a-z0-9-]*$/);
  assert.ok(plugin.description.length > 40 && plugin.author.name && plugin.license === 'MIT');
  assert.equal(market.name, 'rasm');
  assert.ok(market.owner.name);
  assert.equal(market.plugins.length, 1);
  assert.equal(market.plugins[0].name, plugin.name, 'entry name and manifest name must match (install id rasm@rasm)');
  assert.equal(market.plugins[0].source, './');
  assert.equal(market.plugins[0].version, undefined, 'the version lives in plugin.json only');
  assert.ok(existsSync(join(ROOT, 'skills', 'rasm', 'scripts', 'rasm.mjs')), 'the skill sits in the default skills/ folder');
});

test('package.json: private, ES modules, Node 22+, no dependencies', () => {
  const pkg = json('package.json');
  assert.equal(pkg.private, true);
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.engines.node, '>=22');
  for (const key of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) assert.equal(pkg[key], undefined, `no ${key}`);
  for (const script of ['test', 'verify:examples', 'doctor']) assert.ok(pkg.scripts[script], `npm run ${script}`);
  assert.ok(!existsSync(join(ROOT, 'node_modules')), 'nothing is installed');
});

test('licences: MIT for the project, three.js quoted in full', () => {
  assert.match(read('LICENSE'), /^MIT License\n\nCopyright \(c\) 2026 Abdullah4AI\n/);
  const three = readFileSync(join(SKILL, 'engine', 'vendor', 'LICENSE-three.txt'), 'utf8').trim();
  assert.ok(read('THIRD_PARTY_NOTICES.md').includes(three), 'THIRD_PARTY_NOTICES.md carries the licence text kept beside the vendored files');
});

test('links to files in the READMEs and the export guide point at something', () => {
  const later = /^docs\//;   // images that are generated after the code is merged
  for (const doc of ['README.md', 'README.ar.md', join('skills', 'rasm', 'references', 'export.md')]) {
    const text = read(doc);
    for (const [, target] of text.matchAll(/\]\((?!https?:|#|mailto:)([^)#\s]+)(?:#[^)]*)?\)/g)) {
      if (later.test(target)) continue;
      assert.ok(existsSync(join(ROOT, dirname(doc), target)), `${doc} links to ${target}, which does not exist`);
    }
  }
});

test('every `rasm <command>` named in the documents is a real command', () => {
  const known = new Set(['new', 'verify', 'shot', 'sheet', 'video', 'serve', 'styles', 'doctor', 'version', 'help']);
  const help = rasm(['help']).out;
  for (const c of known) assert.match(help, new RegExp(`rasm ${c}\\b`));
  for (const doc of ['README.md', 'README.ar.md', join('skills', 'rasm', 'references', 'export.md')]) {
    const named = [...read(doc).matchAll(/(?:`|^)rasm ([a-z]+)\b|rasm\.mjs ([a-z]+)\b/gm)].map((m) => m[1] || m[2]);
    assert.ok(named.length > 5, `${doc} shows commands`);
    for (const c of named) assert.ok(known.has(c), `${doc} mentions \`rasm ${c}\`, which is not a command`);
  }
});

test('the style table in the README matches the engine', async () => {
  const { STYLE_NAMES } = await import('../../skills/rasm/engine/src/styles.js');
  for (const doc of ['README.md', 'README.ar.md']) {
    const listed = [...read(doc).matchAll(/^\| `([a-z]+)` \|/gm)].map((m) => m[1]);
    assert.deepEqual(listed, STYLE_NAMES, `${doc} lists the styles in the engine's order`);
  }
});
