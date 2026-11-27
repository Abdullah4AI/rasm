// Defects that fresh users of the skill ran into while drawing real objects (a rocket, an excavator, a bicycle),
// pinned so they cannot return. Real figures in a real browser, measured in pixels (skipped without a browser).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openSession } from '../../skills/rasm/scripts/lib/session.mjs';
import { findChrome } from '../../skills/rasm/scripts/lib/cdp.mjs';
import { decodePng } from '../../skills/rasm/scripts/lib/png.mjs';
import { diffCount } from '../../skills/rasm/scripts/lib/pixels.mjs';

const skip = findChrome() ? false : 'no Chromium-family browser found';

async function withFigure(source, fn, size = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'rasm-trials-'));
  writeFileSync(join(dir, 'figure.js'), source);
  const s = await openSession(dir, { width: 900, height: 675, dpr: 1, ...size });
  try { return await fn(s, dir); } finally { await s.close(); rmSync(dir, { recursive: true, force: true }); }
}
const shot = async (s) => decodePng(await s.shot());
const load = async (s, params) => { const r = await s.load(params); assert.ok(r.ok, r.error); return r; };
const px = (img, x, y) => { const i = (Math.round(y) * img.width + Math.round(x)) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test('a part that is being faded lets what is behind it through, in step with its opacity', { skip }, async () => {
  // Two plates stand in front of a small box and fade away over four seconds. The box must come up gradually:
  // it used to stay fully hidden until the plates were gone, then pop in. The box's own share of the picture is
  // the difference to the same scene without it.
  const src = (withBox) => `export default { id: 'fade', style: 'ink', theme: 'light', intro: 'none', hero: false, duration: 4, stage: false,
  build(k) {
    k.box(1.2, 1.2, 1.2).at(1.5, 1.5, 0.4).name('behind')${withBox ? '' : '.hide()'};
    k.box(7, 7, 0.4).at(0, 0, 0);
    k.box(6, 0.2, 5).at(0.4, -1.4, 0.4).name('plate');
    k.box(0.2, 6, 5).at(3.2, 0.4, 0.4).name('plate2');
  },
  update(f) { const a = 1 - f.clamp(f.t / 4, 0, 1); f.parts.plate.alpha(a); f.parts.plate2.alpha(a); },
};\n`;
  const frames = async (withBox) => withFigure(src(withBox), async (s) => {
    await load(s, { t: 0, stage: 0 });
    const out = {};
    for (const t of [0, 2, 4]) { await s.seek(t); out[t] = await shot(s); }
    return out;
  });
  const a = await frames(true), b = await frames(false);
  const own = (t) => { let sum = 0; for (let i = 1; i < a[t].data.length; i += 4) sum += Math.abs(a[t].data[i] - b[t].data[i]); return sum; };
  assert.ok(own(4) > 20000, `with the plates gone the box must be drawn (its ink: ${own(4)})`);
  assert.ok(own(0) < own(4) * 0.03, `at full opacity the plates must hide the box (its ink: ${own(0)} of ${own(4)})`);
  const half = own(2) / own(4);
  assert.ok(half > 0.3 && half < 0.7, `at half opacity the box should show at about half strength, got ${(half * 100).toFixed(0)}%`);
});

test('the glow of a lit part stays off plain parts that sit in front of it', { skip }, async () => {
  const src = `export default { id: 'glow', style: 'bits', theme: 'dark', intro: 'none', stage: false,
  build(k) {
    k.box(3, 1.2, 3).name('body').hero();
    k.cylinder(0.2, 0.12, { axis: 'y', seg: 40 }).at(0, -0.66, 1.4).name('window').pattern(false);   // small: well inside the blur
  },
};\n`;
  await withFigure(src, async (s) => {
    await load(s, { t: 0, stage: 0 });
    const img = await shot(s);
    const at = async (x, y, z) => s.fig(`f.project(${x}, ${y}, ${z})`);
    const plate = px(img, 5, 5);
    const win = px(img, ...(await at(0, -0.72, 1.4)));
    const body = px(img, ...(await at(1.2, -0.6, 2.6)));
    const halo = px(img, ...(await at(-1.5, -0.6, 3.14)));           // just above the top-left corner, on the plate
    assert.ok(dist(body, plate) > 150, `the body should be painted in the accent colour, got rgb(${body})`);
    assert.ok(dist(halo, plate) > 20, `the body should glow onto the plate around it, got rgb(${halo}) on rgb(${plate})`);
    assert.ok(dist(win, plate) < 12, `the window on the lit body must stay plain, got rgb(${win}) on a plate of rgb(${plate})`);
  });
});

test('a row of type is printed only on walls that can carry it', { skip }, async () => {
  // the same parts with and without print: a long wall changes, a round cap and a stub of a wall do not
  const fig = (parts) => `export default { id: 'walls', style: 'bits', theme: 'dark', intro: 'none', hero: false, stage: false,\n  build(k) {\n${parts}\n  },\n};\n`;
  const pair = async (withPrint, without) => {
    const a = await withFigure(fig(withPrint), async (s) => { await load(s, { t: 0, stage: 0 }); return shot(s); });
    const b = await withFigure(fig(without), async (s) => { await load(s, { t: 0, stage: 0 }); return shot(s); });
    return diffCount(a, b, 24);
  };
  const slab = await pair(`    k.box(5, 2.2, 1.0);`, `    k.box(5, 2.2, 1.0).pattern(false);`);
  assert.ok(slab > 300, `a long wall should carry a row of type (${slab} px differ from the same wall without print)`);
  const cap = await pair(`    k.box(5, 2.2, 1.0).pattern(false);\n    k.cylinder(0.7, 0.5, { axis: 'y', seg: 40 }).at(0, -1.6, 0.9);`,
    `    k.box(5, 2.2, 1.0).pattern(false);\n    k.cylinder(0.7, 0.5, { axis: 'y', seg: 40 }).at(0, -1.6, 0.9).pattern(false);`);
  assert.equal(cap, 0, `the round cap of a cylinder must stay clean (${cap} px of print on it)`);
  const stub = await pair(`    k.box(5, 2.2, 1.0).pattern(false);\n    k.box(0.22, 0.22, 0.8).at(0, -1.7, 0);`,
    `    k.box(5, 2.2, 1.0).pattern(false);\n    k.box(0.22, 0.22, 0.8).at(0, -1.7, 0).pattern(false);`);
  assert.equal(stub, 0, `a wall with room for two or three glyphs must stay clean (${stub} px of print on it)`);
});

test('the last frame of a loop is the first one again, changing digits included', { skip }, async () => {
  const src = `export default { id: 'loop', style: 'bits', theme: 'dark', intro: 'none', hero: false, duration: 5.3, stage: false,
  build(k) { k.box(7, 6, 1.0); k.box(5, 4, 1.0).at(0, 0, 1); k.box(3, 2, 1.0).at(0, 0, 2); },
};\n`;
  await withFigure(src, async (s) => {
    await load(s, { t: 0, stage: 0 });
    const first = await shot(s);
    await s.seek(2.2);
    const middle = await shot(s);
    await s.fig('(f.frame(f.duration), true)');
    const last = await shot(s);
    assert.ok(diffCount(first, middle, 24) > 0, 'some digits should change during the loop (otherwise this test proves nothing)');
    assert.equal(diffCount(first, last, 8), 0, 'the frame at t = duration must equal the frame at t = 0');
  });
});

test('the dashed footprint is never cut by the frame', { skip }, async () => {
  // A long flat object: its footprint keeps a margin of a tenth of the LONG side all round, which reaches past the
  // padding the frame gives the object itself. Seen in a wide and in a tall frame.
  const src = `export default { id: 'foot', style: 'ink', theme: 'light', intro: 'none', hero: false, stage: { grid: false },
  build(k) { k.box(9, 1.5, 0.3); },
};\n`;
  for (const size of [{ width: 900, height: 675 }, { width: 500, height: 800 }]) {
    await withFigure(src, async (s) => {
      await load(s, { t: 0 });
      const img = await shot(s);
      const plate = px(img, 2, 2);
      let touching = 0;
      const check = (x, y) => { if (dist(px(img, x, y), plate) > 14) touching++; };
      for (let x = 0; x < img.width; x++) { check(x, 0); check(x, 1); check(x, img.height - 1); check(x, img.height - 2); }
      for (let y = 0; y < img.height; y++) { check(0, y); check(1, y); check(img.width - 1, y); check(img.width - 2, y); }
      assert.equal(touching, 0, `${size.width} x ${size.height}: ${touching} px of the drawing touch the edge of the frame`);
      const foot = await s.fig(`f.screenBox(f.stage.footprint)`);
      assert.ok(foot[0] > 4 && foot[1] > 4 && foot[2] < img.width - 4 && foot[3] < img.height - 4, `${size.width} x ${size.height}: the footprint reaches the frame edge: [${foot.map((v) => v.toFixed(0))}]`);
    }, size);
  }
});

test('pose(t) places the parts for a moment without drawing it', { skip }, async () => {
  // The verifier measures where every part is at dozens of moments. Drawing each of them is wasted work, and on a
  // machine that draws in software it took so long that later questions timed out and a sound figure failed.
  const src = `export default { id: 'pose', style: 'ink', theme: 'light', hero: false, intro: 'none', duration: 4, stage: false,
  build(k) { k.box(1, 1, 1).name('lift'); k.box(3, 3, 0.2).at(0, 0, -0.2); },
  update(f) { f.parts.lift.offset(0, 0, f.t); },
};\n`;
  await withFigure(src, async (s) => {
    await load(s, { t: 0, stage: 0 });
    const before = await shot(s);
    const r = await s.fig(`(() => { const drawn = f.frames, y0 = f.screenBox(f.named.get('lift'))[1]; f.pose(2); return { drew: f.frames - drawn, t: f.inspect().t, moved: y0 - f.screenBox(f.named.get('lift'))[1] }; })()`);
    assert.equal(r.drew, 0, 'pose() must not draw');
    assert.equal(r.t, 2, 'the clock is at the posed moment');
    assert.ok(r.moved > 40, `the part is where it belongs at that moment (it rose ${r.moved.toFixed(0)} px on screen)`);
    assert.equal(diffCount(before, await shot(s), 8), 0, 'the canvas still shows the last drawn frame');
    await s.seek(2);
    assert.ok(diffCount(before, await shot(s), 24) > 500, 'seek() draws the posed moment');
  });
});

test("fillWith('shade') is dark in every theme, where 'ink' follows the lines", { skip }, async () => {
  // Three trials painted an opening, dark glass or a tyre with 'ink' and got a white patch on dark pages.
  const src = `export default { id: 'shade', style: 'spot', intro: 'none', hero: false, stage: false,
  build(k) {
    k.box(2, 2, 0.4).at(-1.5, 0, 0).name('ink').fillWith('ink');
    k.box(2, 2, 0.4).at(1.5, 0, 0).name('shade').fillWith('shade');
  },
};\n`;
  const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  await withFigure(src, async (s) => {
    const read = async (theme) => {
      await load(s, { t: 0, stage: 0, theme });
      const img = await shot(s);
      const top = async (name) => px(img, ...(await s.fig(`(() => { const b = f.named.get('${name}').bounds(); return f.project((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, b.max[2]); })()`)));
      return { ink: await top('ink'), shade: await top('shade'), plate: px(img, 4, 4) };
    };
    const light = await read('light'), dark = await read('dark');
    assert.ok(dist(light.ink, light.shade) < 6, `on a light page the two are the same dark fill: rgb(${light.ink}) and rgb(${light.shade})`);
    assert.ok(lum(light.shade) < lum(light.plate) - 100, 'on a light page the shade is far darker than the page');
    assert.ok(lum(dark.ink) > 170, `on a dark page 'ink' is light, as the lines are: rgb(${dark.ink})`);
    assert.ok(lum(dark.shade) < 110, `on a dark page 'shade' stays dark: rgb(${dark.shade})`);
    assert.ok(dist(dark.shade, dark.plate) > 30, `... and can still be told from the page: rgb(${dark.shade}) on rgb(${dark.plate})`);
  });
});
