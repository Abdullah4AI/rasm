// The commands in the skill's documents must run as written in the shells people have: bash and zsh (the default on
// macOS). The first commands used to be `RASM="node .../rasm.mjs"; $RASM doctor`, which zsh refuses, because it does
// not split a variable into words.
//
// Run: node --test test/docs/

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKILL = join(ROOT, 'skills', 'rasm');
const skillMd = readFileSync(join(SKILL, 'SKILL.md'), 'utf8');
const first = /```sh\n([\s\S]*?)```/.exec(skillMd)[1];
const lines = first.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
const real = (text) => text.replaceAll('<this skill folder>', SKILL);
const has = (shell) => { const r = spawnSync(shell, ['-c', 'exit 0']); return !r.error && r.status === 0; };

test('SKILL.md starts with a definition of `rasm` and one command per line', () => {
  assert.match(lines[0], /^rasm\(\) \{ node "<this skill folder>\/scripts\/rasm\.mjs" "\$@"; \}$/, 'a shell function, the form that works in bash and zsh');
  const commands = lines.slice(1);
  assert.ok(commands.length >= 5);
  for (const line of commands) {
    assert.match(line, /^rasm (doctor|new|verify|shot|sheet|video|serve|help|styles|version)\b/, line);
    assert.doesNotMatch(line.replace(/#.*$/, ''), /[<>]/, `no placeholder that a shell would read as a redirection: ${line}`);
  }
});

test('no document runs the tool through a shell variable', () => {
  const docs = [join(SKILL, 'SKILL.md'), ...readdirSync(join(SKILL, 'references')).filter((n) => n.endsWith('.md')).map((n) => join(SKILL, 'references', n))];
  for (const file of docs) assert.doesNotMatch(readFileSync(file, 'utf8'), /\$\{?RASM\b/, `${file} uses $RASM, which zsh does not split into words`);
});

for (const shell of ['zsh', 'bash']) {
  test(`the first commands of SKILL.md run as written in ${shell}`, { skip: has(shell) ? false : `${shell} is not installed` }, (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'rasm-docs-sh-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    // every line parses ...
    const parsed = spawnSync(shell, ['-n', '-c', real(first)], { encoding: 'utf8' });
    assert.equal(parsed.status, 0, parsed.stderr);
    // ... and the lines that need neither a browser nor ffmpeg really run: the definition, new, help
    const run = [lines[0], ...lines.slice(1).filter((l) => /^rasm (new|help)\b/.test(l))];
    assert.ok(run.some((l) => l.startsWith('rasm new')) && run.some((l) => l.startsWith('rasm help')), 'the block shows new and help');
    const r = spawnSync(shell, ['-c', real(run.join('\n'))], { cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: `${dirname(process.execPath)}:${process.env.PATH}` } });
    assert.equal(r.status, 0, `${shell} exited ${r.status}\n${r.stderr}${r.stdout}`);
    assert.match(r.stdout, /Created figures\/desk-lamp\//);
    assert.match(r.stdout, /rasm verify \[<dir> \.\.\.\]/, 'the help of one command');
    assert.ok(existsSync(join(dir, 'figures', 'desk-lamp', 'figure.js')));
    // the one-line form for a tool call that starts a fresh shell each time
    const oneLine = /`(rasm\(\) \{[^`]*\}; rasm [^`]*)`/.exec(skillMd);
    assert.ok(oneLine, 'SKILL.md shows the definition and a command on one line');
    const again = spawnSync(shell, ['-c', real(oneLine[1]).replace(/rasm verify .*$/, 'rasm version')], { cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: `${dirname(process.execPath)}:${process.env.PATH}` } });
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /^rasm \d+\.\d+\.\d+ \(verifier /);
  });
}
