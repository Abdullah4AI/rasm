// What only a real browser can show: every code block of the three references runs, and real mouse, touch, wheel
// and keyboard input does what references/interaction.md says. One headless browser for the whole file.
// Nothing here sleeps: every wait is for something the page reports. Skipped when no Chromium-family browser is installed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { launch, findChrome } from '../../skills/rasm/scripts/lib/cdp.mjs';
import { serve } from '../../skills/rasm/scripts/lib/serve.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKILL = join(ROOT, 'skills', 'rasm');
const DOCS = ['motion.md', 'interaction.md', 'embedding.md'];
const skip = findChrome() ? false : 'no Chrome, Chromium, Edge or Brave found (set RASM_CHROME)';

/** Fenced code blocks of a reference: [{ doc, line, lang, tag, body }]. */
function blocksOf(doc) {
  const lines = readFileSync(join(SKILL, 'references', doc), 'utf8').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^```(\S*)\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    const start = i + 1;
    while (++i < lines.length && !lines[i].startsWith('```'));
    out.push({ doc, line: start, lang: m[1], tag: m[2].trim(), body: lines.slice(start, i).join('\n') + '\n' });
  }
  return out;
}
const BLOCKS = DOCS.flatMap(blocksOf);
const figures = BLOCKS.filter((b) => b.lang === 'js' && b.tag === 'figure');
const pages = BLOCKS.filter((b) => b.lang === 'html');
const snippets = BLOCKS.filter((b) => b.lang === 'js' && b.tag === 'page');
const commands = BLOCKS.filter((b) => b.lang === 'sh');
const idOf = (b) => /\bid:\s*'([a-z0-9-]+)'/.exec(b.body)[1];

// scripts/lib/cdp.mjs guards every call with a timer of up to 20 s that it never clears; left alone, those timers
// would keep this process alive long after the last test. Timers made in this file's process do not hold it open.
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (...args) => { const timer = realTimeout(...args); timer.unref?.(); return timer; };

let browser, server, site;
before(async () => {
  if (skip) return;
  site = mkdtempSync(join(tmpdir(), 'rasm-docs-'));
  for (const b of figures) writeFileSync(join(site, `${idOf(b)}.js`), b.body);
  writeFileSync(join(site, 'figure.js'), figures.find((b) => idOf(b) === 'jar').body);   // the pages import ./figure.js
  for (const b of pages) writeFileSync(join(site, b.tag), b.body);
  // a page with several figures, one of them below the fold, and the custom element
  writeFileSync(join(site, 'several.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>several</title>
<style>html, body { margin: 0; } .fig { width: 480px; height: 360px; margin-left: 40px; }</style></head><body>
<div style="height: 60px"></div><div id="a" class="fig"></div><div style="height: 40px"></div><div id="b" class="fig"></div>
<div style="height: 1600px"></div><div id="c" class="fig"></div><div style="height: 300px"></div>
<rasm-figure id="el" class="fig" src="/jar.js" look="bits" theme="dark"></rasm-figure><div style="height: 900px"></div>
<script type="module">
  window.heard = []; window.readies = [];
  document.addEventListener('rasm:ready', (e) => window.readies.push(e.target.id + ':' + e.detail.def.id));
  for (const type of ['ready', 'hover', 'leave', 'down', 'up', 'click', 'error']) document.addEventListener('rasm:' + type, (e) => {
    const d = e.detail || {};
    window.heard.push({ type, on: e.target.id, id: d.id ?? null, t: typeof d.t === 'number' ? d.t : null, source: d.source ?? null, figure: (type === 'ready' ? d : d.figure)?.def?.id ?? null });
  });
  window.wheels = [];
  window.addEventListener('wheel', (e) => window.wheels.push({ ctrl: e.ctrlKey, prevented: e.defaultPrevented }));
  const rasm = await import('/rasm/rasm.js');
  window.rasm = rasm;
  window.jar = (await import('/jar.js')).default;
  window.sw = (await import('/wall-switch.js')).default;
  window.A = rasm.mount(document.getElementById('a'), window.jar, { url: false });
  window.B = rasm.mount(document.getElementById('b'), window.sw, { url: false });
  window.C = rasm.mount(document.getElementById('c'), window.sw, { url: false });
  window.loaded = true;
</script></body></html>`);
  server = await serve({ '/': site, '/rasm/': join(SKILL, 'engine'), '/__rasm/': join(SKILL, 'engine'), '/__harness/': join(SKILL, 'scripts', 'harness') });
  browser = await launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
  if (site) rmSync(site, { recursive: true, force: true });
});

const noErrors = (page, what) => {
  assert.deepEqual(page.errors, [], `${what}: errors in the console`);
  assert.deepEqual(page.failed, [], `${what}: failed requests`);
};
const twoFrames = (p) => p.eval('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');

// ---------------------------------------------------------------- the references

test('every code block in the references is one of the kinds this file runs', () => {
  for (const b of BLOCKS) {
    const kind = `${b.lang} ${b.tag}`.trim();
    assert.ok((b.lang === 'js' && (b.tag === 'figure' || b.tag === 'page')) || (b.lang === 'html' && /^[a-z]+\.html$/.test(b.tag)) || b.lang === 'sh',
      `${b.doc}:${b.line} is a "${kind}" block. Use "js figure", "js page", "html name.html" or "sh" so that it is run.`);
  }
  assert.ok(figures.length >= 2 && pages.length >= 3 && snippets.length >= 5 && commands.length >= 1);
  for (const doc of DOCS) assert.ok(BLOCKS.some((b) => b.doc === doc), `${doc} has code`);
});

test('references: every figure loads, plays its whole demo without an error or a warning, repeats a frame exactly and loops without a jump', { skip }, async () => {
  const p = await browser.newPage({ width: 600, height: 450 });
  try {
    for (const b of figures) {
      const where = `${b.doc}:${b.line} (${idOf(b)})`;
      for (const demo of ['', '&demo=1']) {
        await p.goto(`${server.url}/__harness/index.html?figure=/${idOf(b)}.js&t=0${demo}`);
        await p.waitFor('window.__harness && window.__harness.state !== "loading"', { what: `${where} to load` });
        assert.equal(await p.eval('window.__harness.error'), null, where);
        const r = await p.eval(`(() => {
          const f = window.__figure, out = { warnings: f.inspect().warnings, duration: f.duration, error: null, steps: 0 };
          for (let t = 0; t <= f.duration + 1e-9; t += 0.25) { f.seek(t); out.steps++; }
          out.error = f.inspect().error;
          const shot = (t) => { f.seek(t); return f.canvas.toDataURL(); };
          const mid = f.duration * 0.26, once = shot(mid);
          f.seek(f.duration * 0.8); f.seek(0.4);
          out.same = shot(mid) === once;
          out.loops = !f.demoOn || shot(0) === shot(f.duration);
          // at each hover and click the tip of the drawn cursor is on a point where the hero is really under it
          out.misses = !f.demoOn ? [] : f.demoEvents.filter((e) => e.kind === 'hover' || e.kind === 'click').filter((e) => {
            f.seek(e.t);
            const m = /translate\\(([-\\d.]+)px, ([-\\d.]+)px\\)/.exec(f.cursor.rasm.pointer.style.transform);
            return !(f.cursor.style.display === 'block' && m && f.pick(+m[1], +m[2]) === e.id);
          }).map((e) => e.kind + '@' + e.t);
          out.cursorGone = !f.demoOn || (f.seek(f.duration), f.cursor.style.display === 'none' || f.cursor.rasm.pointer.style.opacity === '0.000');
          return out;
        })()`);
        assert.equal(r.error, null, `${where}: update() threw`);
        assert.deepEqual(r.warnings, [], where);
        assert.ok(r.steps > 8, where);
        assert.ok(r.same, `${where}: the same t drew two different pictures${demo ? ' (demo on)' : ''}`);
        assert.ok(r.loops, `${where}: the frame at t = duration differs from the frame at t = 0`);
        assert.deepEqual(r.misses, [], `${where}: the cursor is not on the hero at these steps`);
        assert.ok(r.cursorGone, `${where}: the cursor is still in the picture at the end of the loop`);
        noErrors(p, where);
      }
    }
  } finally { await p.close(); }
});

test('references: every page loads and mounts its figures', { skip }, async () => {
  const p = await browser.newPage({ width: 900, height: 700 });
  try {
    for (const b of pages) {
      const where = `${b.doc}:${b.line} (${b.tag})`;
      await p.goto(`${server.url}/${b.tag}`);
      if (b.tag === 'index.html') {
        await p.waitFor('window.__rasm && window.__rasm.figures.length === 1', { what: where });
        assert.deepEqual(await p.eval('(() => { const f = window.__rasm.figures[0]; return [f.def.id, f.container.id, f.playing]; })()'), ['jar', 'figure', true]);
      } else if (b.tag === 'element.html') {
        await p.waitFor('window.__rasm && window.__rasm.figures.length === 2 && !!document.getElementById("two").figure', { what: where });
        const r = await p.eval(`(() => { const one = document.getElementById('one'), two = document.getElementById('two'); const box = one.getBoundingClientRect();
          return { one: [one.figure.styleName, one.figure.demoOn, Math.round(box.width / box.height * 100) / 100], two: [two.figure.styleName, two.figure.theme, two.figure.inspect().accent, two.figure.demoOn, two.figure.cursorKind] }; })()`);
        assert.deepEqual(r, { one: ['spot', false, 1.33], two: ['bits', 'dark', '#f5821f', true, 'arrow'] });
      } else if (b.tag === 'iframe.html') {
        await p.waitFor('(() => { const w = document.querySelector("iframe").contentWindow; return !!(w.__rasm && w.__rasm.figures.length === 1); })()', { what: where });
        const r = await p.eval('(() => { const f = document.querySelector("iframe").contentWindow.__rasm.figures[0]; return [f.styleName, f.theme, f.demoOn, f.cursorKind, f.pipe.cssW, f.pipe.cssH]; })()');
        assert.deepEqual(r, ['tint', 'dark', true, 'arrow', 480, 360]);
      } else assert.fail(`${where}: this test does not know what to expect of ${b.tag}`);
      noErrors(p, where);
    }
  } finally { await p.close(); }
});

test('references: every page snippet runs and its assertions hold', { skip }, async () => {
  const p = await browser.newPage({ width: 900, height: 700 });
  try {
    for (const b of snippets) {
      const where = `${b.doc}:${b.line}`;
      await p.goto(`${server.url}/index.html`);
      await p.waitFor('window.__rasm && window.__rasm.figures.length === 1', { what: 'index.html' });
      await p.eval(`(async () => {
        for (const id of ['second', 'third']) { const d = document.createElement('div'); d.id = id; d.style.cssText = 'width:320px;height:240px'; document.body.appendChild(d); }
        const fig = window.__rasm.figures[0], el = fig.container;
        const { mount } = await import('/rasm/rasm.js');
        const def = (await import('/figure.js')).default;
        ${b.body}
        return true;
      })()`);
      noErrors(p, where);
    }
  } finally { await p.close(); }
});

test('references: the commands run', { skip }, async () => {
  const lines = commands.flatMap((b) => b.body.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')));
  await Promise.all(lines.map((line, i) => new Promise((done, fail) => {
    // every reference writes commands the same way: `rasm <command> <dir> ...` (SKILL.md says what `rasm` stands for)
    const m = /^rasm (.*) -o (\S+\.png)(.*)$/.exec(line);
    assert.ok(m, `this test only knows "rasm <command> <dir> ... -o file.png ...", got: ${line}`);
    assert.ok(m[1].includes('<dir>'), `the figure's folder is written <dir>: ${line}`);
    const out = join(site, `cmd-${i}.png`);
    const args = [join(SKILL, 'scripts', 'rasm.mjs'), ...m[1].replace('<dir>', site).split(/\s+/), '-o', out, ...m[3].trim().split(/\s+/).filter(Boolean)];
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    child.stdout.on('data', (d) => { text += d; }); child.stderr.on('data', (d) => { text += d; });
    child.on('error', fail);
    child.on('exit', (code) => {
      try { assert.equal(code, 0, `${line}\n${text}`); assert.ok(existsSync(out) && statSync(out).size > 2000, `${line}: no picture`); done(); } catch (e) { fail(e); }
    });
  })));
});

// ---------------------------------------------------------------- real input

async function several({ touch = false } = {}) {
  const p = await browser.newPage({ width: 900, height: 900 });
  if (touch) await p.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await p.goto(`${server.url}/several.html`);
  await p.waitFor('window.loaded === true', { what: 'several.html' });
  await p.eval('(A.seek(4), B.seek(4), window.heard.length = 0, true)');   // settled, clocks stopped until the first input
  const api = {
    p,
    at: (fig, id) => p.eval(`(() => { const r = ${fig}.canvas.getBoundingClientRect(), q = ${fig}.locate(${JSON.stringify(id)}); return [r.left + q[0], r.top + q[1]]; })()`),
    box: (fig) => p.eval(`(() => { const r = ${fig}.canvas.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()`),
    target: (fig, name) => p.eval(`(${fig}.states.channels.get(${JSON.stringify(name)})?.targetAt(Infinity) ?? 0)`),
    heard: () => p.eval('(() => { const e = window.heard.slice(); window.heard.length = 0; return e; })()'),
    touch: (type, pts) => p.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i, radiusX: 4, radiusY: 4, force: 1 })) }),
    key: async (k, code, vk) => { for (const type of ['rawKeyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk }); },
  };
  return api;
}
const names = (list) => list.map((e) => e.type).join(',');

test('mouse: hover, press, click and leave; two figures stay independent; events bubble with useful detail', { skip }, async () => {
  const s = await several(), { p } = s;
  try {
    const pt = await s.at('A', 'lid');
    await p.mouse.move(5, 5);
    await p.mouse.move(pt[0], pt[1], { steps: 4 });
    assert.equal(await p.eval('A.pointer.hover'), 'lid');
    assert.equal(await s.target('A', 'hover:lid'), 1);
    assert.equal(await p.eval('getComputedStyle(A.canvas).cursor'), 'pointer');
    assert.equal(await p.eval('B.pointer.hover'), null, 'the other figure is untouched');
    let e = await s.heard();
    assert.equal(e.length, 1);
    assert.deepEqual({ ...e[0], t: e[0].t >= 4 }, { type: 'hover', on: 'a', id: 'lid', t: true, source: 'mouse', figure: 'jar' });
    await p.mouse.press();
    assert.equal(await s.target('A', 'press:lid'), 1, 'held down while the button is');
    await p.mouse.release();
    assert.equal(names(await s.heard()), 'down,up,click');
    assert.deepEqual([await s.target('A', 'clicks:lid'), await s.target('A', 'on:lid'), await s.target('A', 'press:lid'), await s.target('A', 'open')], [1, 1, 0, 1]);
    assert.equal(await p.eval('A.pointer.hover'), 'lid', 'still hovered: the mouse has not moved');
    const b = await s.box('A');
    await p.mouse.move(b[0] + 12, b[1] + 12, { steps: 3 });
    e = await s.heard();
    assert.equal(names(e), 'leave');
    assert.equal(await p.eval('getComputedStyle(A.canvas).cursor'), 'grab');
    const pb = await s.at('B', 'rocker');
    await p.mouse.click(pb[0], pb[1]);
    assert.deepEqual([await s.target('B', 'clicks:rocker'), await s.target('A', 'clicks:lid')], [1, 1]);
    e = await s.heard();
    assert.ok(e.length === 4 && e.every((x) => x.on === 'b' && x.figure === 'wall-switch'), JSON.stringify(e));
    noErrors(p, 'mouse');
  } finally { await p.close(); }
});

test('mouse: a press that wanders is still a click, a drag is not; the camera turns within its limits and eases home', { skip }, async () => {
  const s = await several(), { p } = s;
  try {
    const pt = await s.at('A', 'lid'), b = await s.box('A');
    await p.mouse.move(pt[0], pt[1]);
    await p.mouse.press(); await p.mouse.move(pt[0] + 3, pt[1] + 2); await p.mouse.release();
    assert.equal(await s.target('A', 'clicks:lid'), 1, '3 px of wander is a click');
    await s.heard();
    await p.mouse.move(pt[0], pt[1]);
    await p.mouse.press(); await p.mouse.move(pt[0] + 9, pt[1], { steps: 3 });
    assert.equal(await s.target('A', 'press:lid'), 0, 'a drag lets the press go at once');
    assert.equal(await p.eval('A.pointer.hover'), null);
    assert.equal(await p.eval('getComputedStyle(A.canvas).cursor'), 'grabbing');
    await p.mouse.release();
    assert.ok(!(await s.heard()).some((x) => x.type === 'click'), 'a drag from the hero does not click');
    assert.equal(await s.target('A', 'clicks:lid'), 1);
    // degrees per pixel, limits, and a drag that leaves the canvas
    await p.eval('(A.orbit.az = 0, A.orbit.el = 0, true)');
    const x0 = b[0] + 30, y0 = b[1] + 300;
    await p.mouse.move(x0, y0); await p.mouse.press();
    await p.mouse.move(x0 + 60, y0 + 20, { steps: 4 });
    const o1 = await p.eval('[A.orbit.az, A.orbit.el]');
    assert.ok(Math.abs(o1[0] + 19.2) < 1e-9 && Math.abs(o1[1] - 4.4) < 1e-9, `0.32 and 0.22 degrees per px, got ${o1}`);
    await p.mouse.move(x0 + 430, y0 + 300, { steps: 5 });
    assert.deepEqual(await p.eval('[A.orbit.az, A.orbit.el]'), [-38, 22]);
    await p.mouse.move(x0 - 400, y0 - 300, { steps: 5 });
    assert.deepEqual(await p.eval('[A.orbit.az, A.orbit.el]'), [38, -16]);
    await p.mouse.move(b[0] + b[2] + 200, b[1] + b[3] + 300, { steps: 3 });
    assert.deepEqual(await p.eval('[A.orbit.az, A.orbit.el, A.pointer.down]'), [-38, 22, true], 'the drag carries on outside the canvas');
    await p.mouse.release();
    assert.equal(await p.eval('A.pointer.down'), false, 'and ends where the button is released');
    assert.deepEqual(await p.eval('[B.orbit.az, B.orbit.el]'), [0, 0]);
    // ease back: the idle clock is driven by hand, so nothing waits. A touch normally starts a paused figure's
    // clock again; here it may not, or the time this machine takes between two steps would count as idle time.
    await p.eval('(A.pause(), A.play = () => A, A.orbit.az = 0, A.orbit.el = 0, true)');
    await p.mouse.move(x0, y0); await p.mouse.press(); await p.mouse.move(x0 + 60, y0, { steps: 3 }); await p.mouse.release();
    await p.eval('(A.pause(), true)');
    assert.ok(Math.abs(await p.eval('(A.tickOrbit(1.5), A.orbit.az)') + 19.2) < 1e-9, 'stays turned for 1.6 s');
    const trail = await p.eval('(() => { const out = []; A.tickOrbit(0.2); for (let i = 0; i < 60; i++) { A.tickOrbit(0.05); out.push(A.orbit.az); } return out; })()');
    assert.ok(trail.every((v, i) => i === 0 || Math.abs(v) <= Math.abs(trail[i - 1])), 'eases back without overshoot');
    assert.equal(trail[trail.length - 1], 0, 'to exactly 0');
    noErrors(p, 'drag');
  } finally { await p.close(); }
});

test('wheel: a plain wheel scrolls the page, ctrl + wheel zooms the figure; a double click brings the view home', { skip }, async () => {
  const s = await several(), { p } = s;
  try {
    const b = await s.box('A'), cx = b[0] + 240, cy = b[1] + 180;
    await p.mouse.move(cx, cy);
    await p.mouse.wheel(cx, cy, 120);
    await p.waitFor('window.wheels.length === 1', { what: 'the wheel event' });
    assert.deepEqual(await p.eval('[window.wheels[0].prevented, A.orbit.zoom]'), [false, 1]);
    await p.waitFor('window.scrollY > 0', { what: 'the page to scroll' });
    await p.eval('(window.scrollTo(0, 0), true)');
    await p.mouse.wheel(cx, cy, -200, { ctrl: true });
    await p.waitFor('window.wheels.length === 2', { what: 'the ctrl + wheel event' });
    const z = await p.eval('[window.wheels[1].prevented, A.orbit.zoom, window.scrollY]');
    assert.ok(z[0] === true && Math.abs(z[1] - Math.exp(0.32)) < 1e-9 && z[2] === 0, JSON.stringify(z));
    for (let i = 0; i < 10; i++) await p.mouse.wheel(cx, cy, -400, { ctrl: true });
    await p.waitFor('window.wheels.length === 12');
    assert.equal(await p.eval('A.orbit.zoom'), 2.5);
    for (let i = 0; i < 10; i++) await p.mouse.wheel(cx, cy, 400, { ctrl: true });
    await p.waitFor('window.wheels.length === 22');
    assert.equal(await p.eval('A.orbit.zoom'), 0.8);
    // the glide home is driven by hand below: the double click may not start the figure's own clock (see the drag test)
    await p.eval('(A.pause(), A.play = () => A, A.orbit.az = -16, A.orbit.el = 3, A.orbit.zoom = 1.4, true)');
    for (const n of [1, 2]) for (const type of ['mousePressed', 'mouseReleased']) {
      await p.send('Input.dispatchMouseEvent', { type, x: b[0] + 30, y: b[1] + 300, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: n });
    }
    await p.eval('(A.pause(), true)');
    const trail = await p.eval('(() => { const out = []; for (let i = 0; i < 80; i++) { A.tickOrbit(0.02); out.push([A.orbit.az, A.orbit.el, A.orbit.zoom]); } return out; })()');
    assert.ok(Math.abs(trail[0][0]) > 8, 'it glides, it does not jump');
    assert.deepEqual(trail[trail.length - 1], [0, 0, 1]);
    noErrors(p, 'wheel');
  } finally { await p.close(); }
});

test('touch: a tap is hover + click, a vertical swipe scrolls the page, a sideways drag turns, two fingers zoom', { skip }, async (t) => {
  const s = await several({ touch: true }), { p } = s;
  try {
    assert.equal(await p.eval('getComputedStyle(A.canvas).touchAction'), 'pan-y');
    const pt = await s.at('A', 'lid'), b = await s.box('A');
    await s.touch('touchStart', [pt]);
    assert.deepEqual([await s.target('A', 'hover:lid'), await s.target('A', 'press:lid')], [1, 1], 'finger down: hover and press at once');
    await s.touch('touchEnd', []);
    const e = await s.heard();
    assert.equal(names(e), 'hover,down,up,click');
    assert.ok(e.every((x) => x.source === 'touch'));
    assert.equal(await s.target('A', 'hover:lid'), 1, 'the hover lingers so the answer can be seen');
    await p.eval('(A.pause(), A.t += 0.5, A.tickOrbit(0), true)');   // half a second later on the figure's clock
    assert.equal(names(await s.heard()), 'leave');
    assert.deepEqual([await s.target('A', 'hover:lid'), await p.eval('A.pointer.hover'), await s.target('A', 'clicks:lid')], [0, null, 1]);
    // Can this browser scroll a page with a synthetic swipe at all? Tried on the bare page, away from every figure.
    // Headless Chrome on Linux cannot, and there a swipe over the hero would prove nothing either way.
    const bare = await p.eval(`(() => { for (const [x, y] of [[450, 890], [450, 870], [6, 450], [894, 450], [450, 6]]) { const el = document.elementFromPoint(x, y); if (el && el.tagName !== 'CANVAS') return [x, y]; } return null; })()`);
    let swipes = false;
    if (bare) {
      await p.send('Input.synthesizeScrollGesture', { x: bare[0], y: bare[1], yDistance: -200, xDistance: 0, gestureSourceType: 'touch', speed: 2400 });
      swipes = await p.waitFor('window.scrollY > 100', { timeout: 4000 * p.patience, what: 'a swipe on the bare page' }).then(() => true, () => false);
      await p.eval('(window.scrollTo(0, 0), true)');
      await s.heard();
    }
    if (process.platform === 'darwin') assert.ok(swipes, 'on macOS a synthetic swipe scrolls the bare page (otherwise the next check would be skipped without a word)');
    if (!swipes) t.diagnostic('this browser does not scroll a page under a synthetic swipe, so the vertical swipe over the hero was not tested here');
    else {
      // a vertical swipe that starts on the hero
      await p.send('Input.synthesizeScrollGesture', { x: pt[0], y: pt[1], yDistance: -400, xDistance: 0, gestureSourceType: 'touch', speed: 2400 });
      await p.waitFor('window.scrollY > 300', { what: 'the page to scroll under the swipe' });   // the scroll lands a frame or more after the gesture
      assert.ok(await p.eval('window.scrollY') > 300, 'the page scrolled');
      assert.ok(!(await s.heard()).some((x) => x.type === 'click'), 'a swipe is not a click');
      assert.deepEqual([await s.target('A', 'press:lid'), await s.target('A', 'hover:lid'), await p.eval('A.orbit.az'), await p.eval('A.orbit.el')], [0, 0, 0, 0], 'nothing pressed, hovered or turned');
      await p.eval('(window.scrollTo(0, 0), true)');
    }
    // a sideways drag
    const y = b[1] + 300;
    await s.touch('touchStart', [[b[0] + 60, y]]);
    for (let i = 1; i <= 6; i++) await s.touch('touchMove', [[b[0] + 60 + i * 20, y + i]]);
    await twoFrames(p);   // touch moves are delivered on animation frames
    assert.equal(await p.eval('A.orbit.az'), -38, '120 px sideways reaches the limit');
    await s.touch('touchEnd', []);
    assert.deepEqual(await p.eval('[window.scrollX, window.scrollY]'), [0, 0]);
    // pinch
    await p.eval('(A.orbit.az = 0, A.orbit.el = 0, true)');
    const cx = b[0] + 240, cy = b[1] + 180;
    await s.touch('touchStart', [[cx - 40, cy]]);
    await s.touch('touchStart', [[cx - 40, cy], [cx + 40, cy]]);
    for (let i = 1; i <= 5; i++) await s.touch('touchMove', [[cx - 40 - i * 8, cy], [cx + 40 + i * 8, cy]]);
    await twoFrames(p);
    assert.ok(Math.abs(await p.eval('A.orbit.zoom') - 2) < 0.02, 'fingers twice as far apart: zoom 2');
    await s.touch('touchMove', [[cx - 200, cy], [cx + 200, cy]]);
    await twoFrames(p);
    assert.equal(await p.eval('A.orbit.zoom'), 2.5);
    await s.touch('touchEnd', [[cx + 200, cy]]);
    await s.touch('touchMove', [[cx + 100, cy + 40]]);
    await twoFrames(p);
    assert.equal(await p.eval('A.orbit.az'), 0, 'the finger left over after a pinch does not turn the camera');
    await s.touch('touchEnd', []);
    assert.deepEqual([await p.eval('window.scrollY'), await s.target('A', 'clicks:lid')], [0, 1]);
    // double tap on empty ground. Two taps are a double tap when they are close on the figure's clock, and a touch
    // starts that clock: here it may not, or a slow machine would put more than the allowed gap between the taps.
    await p.eval('(A.pause(), A.play = () => A, true)');
    for (let i = 0; i < 2; i++) { await s.touch('touchStart', [[b[0] + 30, b[1] + 330]]); await s.touch('touchEnd', []); }
    await p.eval('(A.pause(), true)');
    assert.equal(await p.eval('(() => { for (let i = 0; i < 80; i++) A.tickOrbit(0.02); return A.orbit.zoom; })()'), 1);
    noErrors(p, 'touch');
  } finally { await p.close(); }
});

test('keyboard: Tab shows a focus ring and highlights the hero, Enter and Space press it, a mouse click shows no ring', { skip }, async () => {
  const s = await several(), { p } = s;
  try {
    await s.key('Tab', 'Tab', 9);
    const f1 = await p.eval('(() => { const c = getComputedStyle(A.canvas); return [document.activeElement === A.canvas, c.outlineStyle, c.outlineWidth, A.pointer.hover]; })()');
    assert.deepEqual(f1, [true, 'solid', '2px', 'lid']);
    await s.key('Enter', 'Enter', 13);
    assert.equal(await s.target('A', 'clicks:lid'), 1);
    await s.key(' ', 'Space', 32);
    assert.deepEqual([await s.target('A', 'clicks:lid'), await p.eval('window.scrollY')], [2, 0], 'Space presses and does not scroll');
    const e = await s.heard();
    assert.equal(e.map((x) => `${x.type}/${x.source}`).join(' '), 'hover/keyboard click/keyboard click/keyboard');
    await s.key('Tab', 'Tab', 9);
    const f2 = await p.eval('[document.activeElement === B.canvas, getComputedStyle(A.canvas).outlineStyle, getComputedStyle(B.canvas).outlineStyle, A.pointer.hover, B.pointer.hover]');
    assert.deepEqual(f2, [true, 'none', 'solid', null, 'rocker'], 'the ring and the highlight move with the focus');
    const b = await s.box('A');
    await p.mouse.click(b[0] + 12, b[1] + 12);
    assert.deepEqual(await p.eval('[document.activeElement === A.canvas, getComputedStyle(A.canvas).outlineStyle, A.pointer.hover]'), [true, 'none', null]);
    noErrors(p, 'keyboard');
  } finally { await p.close(); }
});

test('the clock sleeps off screen and in a hidden tab, and wakes without a jump', { skip }, async () => {
  const s = await several(), { p } = s;
  try {
    await p.waitFor('A.asleep === false', { what: 'the visible figure to be told it is in view' });
    assert.equal(await p.eval('C.asleep'), true, 'the figure below the fold sleeps');
    assert.deepEqual(await p.eval('[C.playing, C.raf, C.t]'), [true, 0, 0], 'no frame is scheduled and its clock has not moved');
    await p.eval('(document.getElementById("c").scrollIntoView(), true)');
    await p.waitFor('C.asleep === false && C.raf !== 0', { what: 'figure C to wake when it scrolls into view' });
    assert.ok(await p.eval('C.t') < 0.5, 'its intro starts now');
    await p.eval('(A.play(), true)');
    await p.waitFor('A.asleep === true && A.raf === 0', { what: 'figure A, now scrolled away, to sleep' });
    const t0 = await p.eval('A.t');
    // It stays asleep for a good second: time that must not be added to its clock. After waking the clock may
    // have moved by the time it has been awake, however slow this machine draws, and by no more.
    await p.waitFor('new Promise((done) => setTimeout(() => done(true), 1100))', { what: 'a second asleep' });
    assert.equal(await p.eval('A.t'), t0, 'the clock stands still while the figure sleeps');
    const w0 = await p.eval('(window.scrollTo(0, 0), performance.now())');
    await p.waitFor('A.asleep === false && A.raf !== 0', { what: 'figure A to wake' });
    await twoFrames(p);
    const [tA, wA] = await p.eval('[A.t, performance.now()]');
    assert.ok(tA - t0 <= (wA - w0) / 1000 + 0.05, `it carries on from the moment it stopped at (its clock moved ${(tA - t0).toFixed(2)} s in the ${((wA - w0) / 1000).toFixed(2)} s since it was scrolled back)`);
    // a hidden tab, as the page sees it
    await p.eval(`(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); return true; })()`);
    await twoFrames(p);
    assert.deepEqual(await p.eval('[A.asleep, A.raf, B.asleep]'), [true, 0, true]);
    const t1 = await p.eval('A.t');
    await p.waitFor('new Promise((done) => setTimeout(() => done(true), 600))', { what: 'a while hidden' });
    const w1 = await p.eval(`(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')); return performance.now(); })()`);
    assert.deepEqual(await p.eval('[A.asleep, A.raf !== 0]'), [false, true]);
    await twoFrames(p);
    const [tB, wB] = await p.eval('[A.t, performance.now()]');
    assert.ok(tB - t1 <= (wB - w1) / 1000 + 0.05, `the time spent hidden is not added to the clock (it moved ${(tB - t1).toFixed(2)} s in ${((wB - w1) / 1000).toFixed(2)} s visible)`);
    noErrors(p, 'sleep');
  } finally { await p.close(); }
});

test('dispose frees the WebGL context: 20 figures come and go and the others keep theirs', { skip }, async () => {
  const s = await several(), { p } = s;
  try {
    const r = await p.eval(`(() => {
      const before = window.__rasm.figures.length;
      for (let i = 0; i < 20; i++) {
        const d = document.createElement('div'); d.className = 'fig'; document.body.appendChild(d);
        const f = rasm.mount(d, window.sw, { url: false, t: 2 });
        f.dispose(); f.dispose();   // twice is harmless
        d.remove();
      }
      return { same: window.__rasm.figures.length === before, canvases: document.querySelectorAll('canvas').length === before, cursors: document.querySelectorAll('.rasm-cursor').length === before };
    })()`);
    assert.deepEqual(r, { same: true, canvases: true, cursors: true });
    await twoFrames(p);
    assert.deepEqual(await p.eval('[A, B, C].map((f) => f.pipe.gl.getContext().isContextLost())'), [false, false, false]);
    assert.ok(await p.eval('(A.seek(4), A.inspect().perf.frames > 0)'));
    assert.deepEqual(p.console.filter((c) => /WebGL|context/i.test(c.text)).map((c) => c.text), [], 'no "too many contexts" warning');
    noErrors(p, 'dispose');
  } finally { await p.close(); }
});

test('<rasm-figure>: mounts, follows its attributes, disposes when removed, reports a bad src', { skip }, async () => {
  const s = await several(), { p } = s;
  try {
    await p.waitFor('!!document.getElementById("el").figure', { what: '<rasm-figure> to mount' });
    assert.deepEqual(await p.eval('(() => { const el = document.getElementById("el"); return [el.figure.def.id, el.figure.styleName, el.figure.theme, getComputedStyle(el).display]; })()'), ['jar', 'bits', 'dark', 'block']);
    assert.deepEqual(await p.eval('window.readies.slice().sort()'), ['a:jar', 'b:wall-switch', 'c:wall-switch', 'el:jar'], 'rasm:ready bubbled from every figure, the element included');
    const live = await p.eval('(() => { const el = document.getElementById("el"), f = el.figure; el.setAttribute("look", "ink"); el.setAttribute("theme", "light"); el.setAttribute("accent", "#00a36c"); return [el.figure === f, f.styleName, f.theme, f.inspect().accent]; })()');
    assert.deepEqual(live, [true, 'ink', 'light', '#00a36c'], 'look, theme and accent change in place');
    const gone = await p.eval('(() => { const el = document.getElementById("el"), n = window.__rasm.figures.length; el.remove(); return [window.__rasm.figures.length - n, el.figure]; })()');
    assert.deepEqual(gone, [-1, null]);
    await p.eval('(() => { for (const [id, src] of [["bad", "/nope.js"], ["nosrc", null]]) { const el = document.createElement("rasm-figure"); el.id = id; if (src) el.setAttribute("src", src); document.body.appendChild(el); } return true; })()');
    await p.waitFor('document.getElementById("bad").hasAttribute("data-rasm-error")', { what: 'the error of the bad src' });
    assert.match(await p.eval('document.getElementById("nosrc").getAttribute("data-rasm-error")'), /needs a src attribute/);
    assert.deepEqual(await p.eval('window.heard.filter((x) => x.type === "error").map((x) => x.on).sort()'), ['bad', 'nosrc']);
  } finally { await p.close(); }
});

test('demo: steps are announced as the clock passes them, and a real pointer takes over', { skip }, async () => {
  const s = await several(), { p } = s;
  try {
    await p.eval(`(() => { const d = document.createElement('div'); d.id = 'd'; d.className = 'fig'; document.body.insertBefore(d, document.body.firstChild); window.D = rasm.mount(d, window.jar, { url: false, demo: true, t: 2.95 }); window.heard.length = 0; return true; })()`);
    assert.deepEqual(await p.eval('[D.states.channels.get("clicks:lid").targetAt(99), D.states.channels.get("hover:lid").targetAt(2.5)]'), [2, 1], 'the states know the whole script from the start');
    assert.equal(await p.eval('D.cursor.style.display'), 'block');
    await p.eval('(D.play(), true)');
    await p.waitFor('window.heard.some((x) => x.type === "click")', { what: 'the scripted click, 0.05 s away' });
    const e = await s.heard();
    assert.equal(e.map((x) => `${x.type}@${x.t}/${x.source}`).join(' '), 'click@3/demo');
    const b = await s.box('D');
    await p.mouse.move(b[0] + 12, b[1] + 12);
    assert.deepEqual(await p.eval('[D.demoOn, D.cursor.style.display, D.states.channels.get("hover:lid").targetAt(Infinity), D.playing]'), [false, 'none', 0, true]);
    noErrors(p, 'demo');
  } finally { await p.close(); }
});
