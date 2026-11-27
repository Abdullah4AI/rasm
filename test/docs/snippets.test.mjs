// Documentation cannot rot: every complete figure shown in the skill's Markdown is loaded in a real browser.
// A fenced js block that starts with "export default {" is treated as a figure. It must load, build, run a few
// frames across its timeline (with the demo on, if it has one) and log no errors.
//
// Run: node --test test/docs/        (needs a Chromium-family browser; skipped with a note when none is found)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, mkdirSync, writeFileSync, rmSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { openSession } from '../../skills/rasm/scripts/lib/session.mjs';
import { findChrome } from '../../skills/rasm/scripts/lib/cdp.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKILL = join(ROOT, 'skills', 'rasm');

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
  const re = /```js\n(export default \{[\s\S]*?\n\};?)\n```/g;
  let m;
  while ((m = re.exec(text))) {
    const line = text.slice(0, m.index).split('\n').length + 1;
    const id = /id:\s*'([^']+)'/.exec(m[1])?.[1] || `block-${line}`;
    found.push({ file, line, id, code: m[1] });
  }
  return found;
}

const all = [...markdownFiles(SKILL), join(ROOT, 'README.md')].filter((f) => { try { statSync(f); return true; } catch { return false; } }).flatMap(figuresIn);

test('the docs contain runnable figures', () => {
  assert.ok(all.length >= 1, 'expected at least one complete figure in the Markdown files');
});

const chrome = findChrome();
for (const fig of all) {
  test(`${relative(ROOT, fig.file)}:${fig.line} "${fig.id}" runs`, { skip: chrome ? false : 'no Chromium-family browser found' }, async () => {
    const dir = join(tmpdir(), `rasm-doc-${process.pid}-${fig.id}-${fig.line}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'figure.js'), fig.code + '\n');
    const s = await openSession(dir, { width: 600, height: 450 });
    try {
      const hasDemo = /\bdemo\s*:/.test(fig.code);
      const r = await s.load({ t: 0, demo: hasDemo });
      assert.ok(r.ok, `did not load: ${r.error}\n${r.errors.join('\n')}`);
      const info = await s.inspect();
      for (const t of [0, info.introEnd * 0.5, info.introEnd + 1, info.duration * 0.6, info.duration - 0.05]) {
        await s.seek(t);
        const now = await s.inspect();
        assert.equal(now.error, null, `update() failed at t=${t}: ${now.error}`);
      }
      assert.deepEqual(s.page.errors, [], 'console errors');
      assert.ok(info.totals.parts >= 1);
    } finally {
      await s.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
