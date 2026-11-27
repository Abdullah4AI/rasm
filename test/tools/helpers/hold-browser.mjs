// Launched by cdp.test.mjs as a separate process: opens a browser, says where it is, then either waits to be
// signalled or dies of an uncaught error. Not a test by itself.
import { launch } from '../../../skills/rasm/scripts/lib/cdp.mjs';

const mode = process.argv[2] || 'wait';
const browser = await launch();
process.stdout.write(JSON.stringify({ pid: browser.pid, profile: browser.profile }) + '\n');
if (mode === 'throw') setTimeout(() => { throw new Error('the tool crashed on purpose'); }, 0);
else if (mode === 'exit') process.exit(3);
else setInterval(() => {}, 1000);
