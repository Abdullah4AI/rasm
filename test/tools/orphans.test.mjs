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
