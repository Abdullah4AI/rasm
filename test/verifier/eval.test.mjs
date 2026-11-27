// The verifier's own exam. It runs `verify` on every clean control and on every seeded-defect fixture and compares
// what it says with answer-key.json, then prints recall, false failures and seconds per figure.
//
//   node --test test/verifier
//
//   RASM_EVAL_CONCURRENCY=1   figures verified at once (default 4; each one launches its own browser)
//   RASM_EVAL_REPEAT=3        also run every control that many times and require identical checks and measurements
//   RASM_EVAL_ONLY=name,name  run only these figures
//   RASM_EVAL_FULL=1          run every figure even where the browser draws in software
//
// Where the browser draws in software (no GPU: most servers and CI runners) one figure takes several times longer,
// so by default only a sample is run there (2 controls and every fifth fixture), two at a time and with a far
// longer limit. The numbers quoted in the documents (48 of 50, 0 of 9) are from full runs on a machine with a GPU.

import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { verify } from '../../skills/rasm/scripts/lib/verify.mjs';
import { liveBrowsers, renderer, findChrome } from '../../skills/rasm/scripts/lib/cdp.mjs';
import { FIXTURES, render } from './make-fixtures.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const key = JSON.parse(readFileSync(join(HERE, 'answer-key.json'), 'utf8'));
const OUT = mkdtempSync(join(tmpdir(), 'rasm-eval-'));
const drawing = findChrome() ? await renderer().catch(() => ({ name: null, software: false })) : { name: null, software: false };
const sampled = drawing.software && !process.env.RASM_EVAL_FULL && !process.env.RASM_EVAL_ONLY;
const concurrency = Math.max(1, parseInt(process.env.RASM_EVAL_CONCURRENCY || (drawing.software ? '2' : '4'), 10));
const repeat = Math.max(0, parseInt(process.env.RASM_EVAL_REPEAT || '0', 10));
const only = process.env.RASM_EVAL_ONLY ? process.env.RASM_EVAL_ONLY.split(',') : sampled
  ? [...key.controls.slice(0, 2), ...Object.keys(key.fixtures).filter((_, i) => i % 5 === 0)]
  : null;
const wanted = (name) => !only || only.includes(name);
// a hard stop for a runaway figure; the table reports the real numbers against the 15 s target (with a GPU)
const MAX_SECONDS = drawing.software ? 600 : 30;

const rows = [];                // { kind, name, expected, got, ok, seconds, note }
const failedIds = (report) => report.checks.filter((c) => c.status === 'fail').map((c) => c.id);
const textOf = (c) => `${c.title}\n${c.detail}\n${c.fix}`;
const run = (kind, name, tag = '') => verify(join(HERE, kind, name), { out: join(OUT, `${kind}-${name}${tag}`), stamp: false });

test('the answer key, the fixture list and the files on disk agree', () => {
  const made = FIXTURES.map((f) => f.name).sort();
  assert.deepEqual(Object.keys(key.fixtures).sort(), made, 'answer-key.json and make-fixtures.mjs must list the same fixtures');
  assert.deepEqual(readdirSync(join(HERE, 'fixtures')).filter((d) => !d.startsWith('.')).sort(), made, 'fixtures/ must hold exactly the generated fixtures');
  for (const fx of FIXTURES) {
    assert.equal(readFileSync(join(HERE, 'fixtures', fx.name, 'figure.js'), 'utf8'), render(fx), `fixtures/${fx.name}/figure.js is out of date. Run: node test/verifier/make-fixtures.mjs --write`);
  }
  for (const c of key.controls) assert.ok(existsSync(join(HERE, 'control', c, 'figure.js')), `control/${c}/figure.js is missing`);
  assert.deepEqual(readdirSync(join(HERE, 'control')).filter((d) => !d.startsWith('.')).sort(), [...key.controls].sort(), 'every control folder must be listed in answer-key.json');
  assert.ok(FIXTURES.length >= 18, 'at least 18 seeded defects');
  assert.ok(key.controls.length >= 5, 'at least 5 controls');
});

describe('verifier eval', { concurrency }, () => {
  for (const name of key.controls.filter(wanted)) {
    test(`control ${name}: passes with no failure and no warning`, async () => {
      const report = await run('control', name);
      const bad = report.checks.filter((c) => c.status === 'fail' || c.status === 'warn');
      rows.push({ kind: 'control', name, expected: 'pass', got: bad.length ? bad.map((c) => `${c.status} ${c.id}`).join(', ') : 'pass', ok: !bad.length, seconds: report.seconds });
      assert.deepEqual(bad.map((c) => `${c.status} ${c.id}: ${c.title} | ${c.detail}`), [], `the verifier over-flags the clean figure "${name}"`);
      assert.equal(report.result, 'pass');
      assert.ok(report.seconds < MAX_SECONDS, `${name} took ${report.seconds}s`);
    });
  }

  for (const [name, want] of Object.entries(key.fixtures).filter(([n]) => wanted(n))) {
    test(`fixture ${name}: ${want.undetected ? 'known miss' : `fails ${want.check}`}`, async () => {
      const report = await run('fixtures', name);
      const failed = failedIds(report);
      const hit = report.checks.find((c) => c.id === want.check && c.status === 'fail');
      const silent = hit ? want.says.filter((re) => !new RegExp(re, 'i').test(textOf(hit))) : [];
      const noise = failed.filter((id) => id !== want.check && !(want.also || []).includes(id));
      const caught = !!hit && !silent.length;
      rows.push({ kind: 'fixture', name, expected: want.check, got: failed.join(', ') || 'pass', ok: caught, seconds: report.seconds, note: want.undetected ? 'known miss' : noise.length ? `noise: ${noise.join(', ')}` : '' });
      if (want.undetected) {
        assert.ok(!caught, `"${name}" is now caught by ${want.check}. Remove "undetected" from its entry in answer-key.json.`);
        return;
      }
      assert.ok(hit, `"${name}" must fail ${want.check}; the verifier failed [${failed.join(', ') || 'nothing'}]`);
      assert.deepEqual(silent, [], `${want.check} failed for "${name}", but its message does not describe the defect. Message:\n${textOf(hit)}`);
      assert.deepEqual(noise, [], `"${name}" has one defect but the verifier also failed: ${noise.join(', ')}`);
      assert.equal(report.result, 'fail');
      assert.ok(report.seconds < MAX_SECONDS, `${name} took ${report.seconds}s`);
    });
  }

  if (repeat > 1) {
    for (const name of key.controls.filter(wanted)) {
      test(`control ${name}: ${repeat} runs give identical checks and measurements`, async () => {
        const seen = [];
        for (let i = 0; i < repeat; i++) {
          const r = await run('control', name, `-r${i}`);
          seen.push({ checks: r.checks.map((c) => `${c.id}=${c.status}`), measures: r.measures });
        }
        for (let i = 1; i < repeat; i++) {
          assert.deepEqual(seen[i].checks, seen[0].checks, `run ${i + 1} of "${name}" judged differently from run 1`);
          assert.deepEqual(seen[i].measures, seen[0].measures, `run ${i + 1} of "${name}" measured different pixels from run 1`);
        }
      });
    }
  }
});

after(() => {
  const pad = (s, n) => String(s).padEnd(n);
  const sorted = [...rows].sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'control' ? -1 : 1));
  const lines = ['', `${pad('figure', 30)}${pad('expected', 26)}${pad('caught', 8)}${pad('sec', 7)}verifier failed`];
  for (const r of sorted) lines.push(`${pad(r.name, 30)}${pad(r.expected, 26)}${pad(r.kind === 'control' ? (r.ok ? 'clean' : 'FLAGGED') : r.ok ? 'yes' : 'NO', 8)}${pad(r.seconds.toFixed(1), 7)}${r.kind === 'control' ? r.got : r.got}${r.note ? `   (${r.note})` : ''}`);
  const fx = rows.filter((r) => r.kind === 'fixture'), ct = rows.filter((r) => r.kind === 'control');
  const secs = rows.map((r) => r.seconds).sort((a, b) => a - b);
  const full = ct.map((r) => r.seconds).sort((a, b) => a - b);
  const med = (a) => (a.length ? a[Math.floor(a.length / 2)] : 0);
  lines.push('');
  if (fx.length) lines.push(`Recall on seeded defects: ${fx.filter((r) => r.ok).length}/${fx.length} (${((100 * fx.filter((r) => r.ok).length) / fx.length).toFixed(1)}%)${fx.some((r) => r.note === 'known miss') ? `, ${fx.filter((r) => r.note === 'known miss').length} of the misses documented in the answer key` : ''}`);
  if (ct.length) lines.push(`False failures on controls: ${ct.filter((r) => !r.ok).length}/${ct.length}`);
  if (rows.length) lines.push(`Seconds per figure (${concurrency} at a time): controls median ${med(full).toFixed(1)}, max ${(full[full.length - 1] || 0).toFixed(1)}; all figures median ${med(secs).toFixed(1)}, max ${secs[secs.length - 1].toFixed(1)}; target under 15`);
  if (sampled) lines.push(`A sample: this browser draws in software (${drawing.name}), where a figure takes several times longer. RASM_EVAL_FULL=1 runs every figure.`);
  lines.push(`Browsers still open: ${liveBrowsers()}`);
  console.log(lines.join('\n'));
  rmSync(OUT, { recursive: true, force: true });
});

test('verifying leaves nothing behind in the figure folders', { skip: !!process.env.RASM_EVAL_ONLY }, () => {
  // registered last; node:test runs top-level tests in order, so the eval above has finished
  for (const kind of ['control', 'fixtures']) for (const d of readdirSync(join(HERE, kind))) {
    assert.ok(!existsSync(join(HERE, kind, d, 'rasm.verify.json')), `${kind}/${d}/rasm.verify.json was written although stamp was false`);
    assert.ok(!existsSync(join(HERE, kind, d, '.rasm')), `${kind}/${d}/.rasm was written although \`out\` pointed elsewhere`);
  }
  assert.equal(liveBrowsers(), 0, 'every browser the eval launched must be closed');
});
