// The browser driver must not be kept alive by a helper process that outlives the browser.
//
// A browser starts helpers of its own (a crash handler among them) that inherit its output. Now and then one of
// them outlives the browser. While the driver read the browser's messages through a pipe, such an orphan held the
// pipe open and the tool (and a whole test run) never exited. The driver now sends those messages to a file.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir, platform } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CDP = pathToFileURL(resolve(dirname(fileURLToPath(import.meta.url)), '../../skills/rasm/scripts/lib/cdp.mjs')).href;
const skip = platform() === 'win32' ? 'the stand-in browser is a POSIX shell script' : false;

test('a helper process that outlives the browser cannot keep the tool from exiting', { skip }, async () => {
  // The stand-in browser starts a helper that inherits its output and lives for a minute, then exits at once.
  const dir = mkdtempSync(join(tmpdir(), 'rasm-fake-browser-'));
  const pidFile = join(dir, 'helper.pid');
  const fake = join(dir, 'browser.sh');
  writeFileSync(fake, `#!/bin/sh\nsleep 60 &\necho "$!" > "${pidFile}"\nexit 3\n`);
  chmodSync(fake, 0o755);
  const script = `import { launch } from ${JSON.stringify(CDP)};
launch({ timeout: 4000 }).then(() => console.log('launched'), (e) => console.log('refused: ' + e.message.split('\\n')[0]));`;
  const tool = spawn(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, RASM_CHROME: fake }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  tool.stdout.on('data', (d) => { out += d; });
  tool.stderr.on('data', (d) => { out += d; });
  const started = Date.now();
  const exited = await new Promise((done) => {
    const timer = setTimeout(() => { tool.kill('SIGKILL'); done(false); }, 12000);
    tool.once('exit', () => { clearTimeout(timer); done(true); });
  });
  const helper = existsSync(pidFile) ? parseInt(readFileSync(pidFile, 'utf8'), 10) : 0;
  let helperAlive = false;
  if (helper) { try { process.kill(helper, 0); helperAlive = true; process.kill(helper, 'SIGKILL'); } catch { /* already gone */ } }
  rmSync(dir, { recursive: true, force: true });
  assert.ok(helperAlive, 'the stand-in helper should still have been running (otherwise this test proves nothing)');
  assert.match(out, /refused: .*exited at once/, `the launch should be refused with the reason, got: ${out.trim()}`);
  assert.ok(exited, `the tool was still running ${((Date.now() - started) / 1000).toFixed(1)} s after its browser had gone: it is waiting for the helper`);
});

test('a browser that starts silent is started once more before the launch is given up', { skip }, async () => {
  // The stand-in browser says nothing the first time it is started and announces a debugging address the second
  // time (one nobody listens on, so the launch still ends in an error: a different one, which proves the retry).
  const dir = mkdtempSync(join(tmpdir(), 'rasm-fake-browser-'));
  const count = join(dir, 'starts');
  const fake = join(dir, 'browser.sh');
  writeFileSync(fake, `#!/bin/sh\necho x >> "${count}"\nif [ "$(wc -l < "${count}" | tr -d ' ')" = "1" ]; then exec sleep 30; fi\necho "DevTools listening on ws://127.0.0.1:9/devtools/browser/none" >&2\nexec sleep 30\n`);
  chmodSync(fake, 0o755);
  const script = `import { launch } from ${JSON.stringify(CDP)};
launch({ timeout: 1500 }).then(() => console.log('launched'), (e) => console.log('refused: ' + e.message.split('\\n')[0]));`;
  const tool = spawn(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, RASM_CHROME: fake }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  tool.stdout.on('data', (d) => { out += d; });
  tool.stderr.on('data', (d) => { out += d; });
  const exited = await new Promise((done) => {
    const timer = setTimeout(() => { tool.kill('SIGKILL'); done(false); }, 20000);
    tool.once('exit', () => { clearTimeout(timer); done(true); });
  });
  const starts = existsSync(count) ? readFileSync(count, 'utf8').trim().split('\n').length : 0;
  rmSync(dir, { recursive: true, force: true });
  assert.ok(exited, `the tool should have ended by itself. Output: ${out.trim()}`);
  assert.equal(starts, 2, 'the silent browser was started a second time');
  assert.match(out, /refused: Could not connect to the browser debugging port/, `the second start got further than the first, got: ${out.trim()}`);
});
