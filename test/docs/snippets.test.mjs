// Documentation cannot rot, and what it teaches must be exemplary: every complete figure shown in the skill's
// Markdown is put through the verifier itself and must come out with no failure AND no warning.
//
// A fenced js block that holds "export default {" and a build() is a figure; lines before the export (constants,
// a helper function) belong to it. Each one gets what `rasm verify --quick` runs: lint, load, structure, every part
// in frame over the whole timeline, the scripted demo, the pixel audit and all nine styles in light and dark.
// The real-mouse stage is not run here, to keep this file well under a minute; CI runs the full verify on the
// examples and on a fresh template.
//
// Run: node --test test/docs/        (needs a Chromium-family browser; skipped with a note when none is found)

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, mkdirSync, writeFileSync, rmSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { verify, formatReport } from '../../skills/rasm/scripts/lib/verify.mjs';
import { findChrome } from '../../skills/rasm/scripts/lib/cdp.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKILL = join(ROOT, 'skills', 'rasm');

// Figures in documents that are not yet exemplary, with the reason. They are still run, as `todo`: their state is
// printed with every run and cannot be forgotten, but it does not fail the suite. Remove an entry when its figure
// passes; the aim is an empty list.
const NOT_YET = {
  'skills/rasm/references/styles.md "desk-lamp"': 'the hero bulb is completely covered by the shade (structure.hero-visible), and the figure has no demo',
  'skills/rasm/references/styles.md "night-console"': 'three parts and no demo: two warnings',
};

function markdownFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (name !== 'engine' && name !== 'scripts' && name !== 'node_modules') out.push(...markdownFiles(p)); }
    else if (name.endsWith('.md')) out.push(p);
  }
  return out;
}

export function figuresIn(file) {
  const text = readFileSync(file, 'utf8');
  const found = [];
  // ```js or ```js figure (the tag the motion references use), up to the closing fence
  const re = /```js(?: figure)?\n([\s\S]*?)\n```/g;
  let m;
  while ((m = re.exec(text))) {
    const code = m[1];
    if (!/^export default \{/m.test(code) || !/\bbuild\s*\(/.test(code)) continue;
    const line = text.slice(0, m.index).split('\n').length + 1;
    const id = /\bid:\s*'([^']+)'/.exec(code)?.[1] || `block-${line}`;
    found.push({ file, line, id, code });
  }
  return found;
}

const all = [...markdownFiles(SKILL), join(ROOT, 'README.md')].filter((f) => { try { statSync(f); return true; } catch { return false; } }).flatMap(figuresIn);

test('the docs contain runnable figures, and every one has an id of its own', () => {
  assert.ok(all.length >= 12, `expected the figures of SKILL.md, the README and the references, found ${all.length}`);
  const ids = all.map((f) => f.id);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], 'two documented figures share an id');
  // the recipe whose code starts before `export default` (constants and a helper) must not slip through the net
  assert.ok(all.some((f) => f.id === 'recipe-fan' && /^const RATE/m.test(f.code)), 'the fan recipe, with the lines above its export');
  for (const key of Object.keys(NOT_YET)) assert.ok(all.some((f) => `${relative(ROOT, f.file)} "${f.id}"` === key), `NOT_YET lists ${key}, which is not in the documents any more: remove the entry`);
});

const chrome = findChrome();
describe('every documented figure passes rasm verify --quick with no failure and no warning', { concurrency: 4 }, () => {
  for (const fig of all) {
    const key = `${relative(ROOT, fig.file)} "${fig.id}"`;
    const opts = { skip: chrome ? false : 'no Chromium-family browser found', ...(NOT_YET[key] ? { todo: NOT_YET[key] } : {}) };
    test(`${relative(ROOT, fig.file)}:${fig.line} "${fig.id}"`, opts, async () => {
      const dir = join(tmpdir(), `rasm-doc-${process.pid}-${fig.id}-${fig.line}`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'figure.js'), fig.code + '\n');
      try {
        const report = await verify(dir, { quick: true, stamp: false });
        const said = formatReport(report, { cwd: dir });
        assert.equal(report.counts.fail, 0, said);
        assert.equal(report.counts.warn, 0, said);
        assert.equal(report.result, 'pass');
        assert.equal(report.figure, fig.id);
        assert.ok(report.checks.some((c) => c.id === 'looks.all' && c.status === 'pass'), 'all nine styles were looked at');
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});
