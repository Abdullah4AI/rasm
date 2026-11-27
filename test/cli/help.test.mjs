import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rasm, SKILL } from './helpers.mjs';
import { STYLE_NAMES } from '../../skills/rasm/engine/src/styles.js';

const COMMANDS = ['new', 'verify', 'shot', 'sheet', 'video', 'serve', 'styles', 'doctor', 'version'];

test('no arguments prints the help and exits 0', () => {
  const r = rasm([]);
  assert.equal(r.code, 0);
  for (const c of COMMANDS) assert.match(r.out, new RegExp(`rasm ${c}\\b`), `help lists ${c}`);
  assert.match(r.out, /Exit codes/);
  assert.equal(r.err, '');
});

test('help, --help and -h print the same text', () => {
  const base = rasm(['help']).out;
  assert.equal(rasm(['--help']).out, base);
  assert.equal(rasm(['-h']).out, base);
});

test('every command has its own help, reachable two ways', () => {
  for (const c of COMMANDS) {
    const a = rasm(['help', c]);
    assert.equal(a.code, 0, c);
    assert.match(a.out, new RegExp(`^rasm ${c}\\b`), `${c} help starts with its usage line`);
    const b = rasm([c, '--help']);
    assert.equal(b.code, 0, c);
    assert.equal(b.out, a.out, `rasm ${c} --help equals rasm help ${c}`);
  }
});

test('an unknown command exits 2 and names the closest one', () => {
  const r = rasm(['shto']);
  assert.equal(r.code, 2);
  assert.equal(r.out, '');
  assert.match(r.err, /Unknown command "shto"/);
  assert.match(r.err, /rasm shot/);
  assert.equal(rasm(['help', 'nope']).code, 2);
});

test('version prints the engine version', () => {
  const engine = /VERSION\s*=\s*'([^']+)'/.exec(readFileSync(join(SKILL, 'engine', 'src', 'figure.js'), 'utf8'))[1];
  const r = rasm(['version']);
  assert.equal(r.code, 0);
  assert.match(r.out, new RegExp(`^rasm ${engine.replaceAll('.', '\\.')} `));
  assert.equal(rasm(['--version']).out, r.out);
});

test('styles lists exactly the styles the engine has', () => {
  const r = rasm(['styles', '--json']);
  assert.equal(r.code, 0);
  const list = JSON.parse(r.out);
  assert.deepEqual(list.map((s) => s.name), STYLE_NAMES);
  for (const s of list) assert.ok(s.about.length > 10, `${s.name} has a description`);
  const text = rasm(['styles']).out;
  for (const name of STYLE_NAMES) assert.match(text, new RegExp(`^  ${name}\\s`, 'm'));
});

test('long output survives a pipe (nothing is cut off at exit)', () => {
  const r = rasm(['help', 'video']);
  assert.match(r.out.trimEnd(), /RASM_FFMPEG=\/path\/to\/ffmpeg\)\.$/);
});
