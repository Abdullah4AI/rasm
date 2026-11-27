// Renderer regressions: each test is a defect that an adversarial review found once, pinned so it cannot return.
// They run real figures in a real browser and measure pixels (needs a Chromium-family browser; skipped without one).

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

/** Write a figure module to a temp folder, open it, run fn(session), clean up. */
async function withFigure(source, fn, size = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'rasm-render-'));
  writeFileSync(join(dir, 'figure.js'), source);
  const s = await openSession(dir, { width: 900, height: 675, dpr: 1, ...size });
  try { return await fn(s, dir); } finally { await s.close(); rmSync(dir, { recursive: true, force: true }); }
}
const shot = async (s) => decodePng(await s.shot());
/** Pixels much darker than the light plate: the object's own lines in the ink style (guides are far paler). */
const strong = (img, limit = 110) => { let n = 0; for (let i = 0; i < img.data.length; i += 4) if (img.data[i] < limit && img.data[i + 1] < limit && img.data[i + 2] < limit) n++; return n; };
const figure = (body, extra = '') => `export default { id: 'r', style: 'ink', theme: 'light', intro: 'none', hero: false, ${extra}\n  build(k) {\n${body}\n  },\n};\n`;

/**
 * Share of the object's outer silhouette that has no line on it. The figure is drawn on a transparent plate in the
 * ink style with the stage off, so alpha is the object and dark pixels are its lines: every boundary pixel of the
 * alpha mask should have a line within `reach` pixels.
 */
async function missingOutline(source, reach = 2) {
  return withFigure(source, async (s) => {
    const r = await s.load({ t: 0, transparent: 1, stage: 0, style: 'ink', theme: 'light' });
    assert.ok(r.ok, r.error);
    const img = decodePng(await s.shot({ transparent: true }));
    const W = img.width, H = img.height, d = img.data;
    const solid = (x, y) => x >= 0 && y >= 0 && x < W && y < H && d[(y * W + x) * 4 + 3] > 127;
    const line = (x, y) => { if (x < 0 || y < 0 || x >= W || y >= H) return false; const i = (y * W + x) * 4; return d[i + 3] > 127 && d[i] < 150; };
    let edge = 0, bare = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!solid(x, y) || (solid(x - 1, y) && solid(x + 1, y) && solid(x, y - 1) && solid(x, y + 1))) continue;
      edge++;
      let found = false;
      for (let j = -reach; j <= reach && !found; j++) for (let i = -reach; i <= reach; i++) if (line(x + i, y + j)) { found = true; break; }
      if (!found) bare++;
    }
    return { edge, bare, share: edge ? bare / edge : 1 };
  });
}

test('round parts keep their whole outline when a facet is exactly edge-on', { skip }, async () => {
  // the cases an adversarial review found broken: the number of sides puts a facet edge-on to the default camera,
  // or the view is square-on to a rounded corner
  const cases = {
    'cylinder, 12 sides': figure(`    k.cylinder(1.5, 2, { seg: 12 });`),
    'cylinder, 36 sides': figure(`    k.cylinder(1.5, 2, { seg: 36 });`),
    'capsule, 12 sides': figure(`    k.capsule(0.8, 4, { seg: 12 });`),
    'lathe wall, 12 sides': figure(`    k.lathe([[1, 0], [1, 2]], { seg: 12 });`),
    'rounded box, front view': figure(`    k.box(4, 3, 1, { r: 0.3 });`, `camera: { view: 'front' },`),
    'rounded box, side view': figure(`    k.box(4, 3, 1, { r: 0.3 });`, `camera: { view: 'side' },`),
    'cylinder, 48 sides (the default)': figure(`    k.cylinder(1.5, 2);`),
  };
  for (const [name, src] of Object.entries(cases)) {
    const m = await missingOutline(src);
    assert.ok(m.edge > 300, `${name}: the silhouette was not found (${m.edge} px)`);
    assert.ok(m.share < 0.02, `${name}: ${(m.share * 100).toFixed(1)}% of the silhouette has no line (${m.bare} of ${m.edge} px)`);
  }
});

test('the floor grid never washes out a line of the object', { skip }, async () => {
  // two equal boxes whose edges lie exactly on grid lines; one is farther from the camera than the grid's origin,
  // which is where the guide lines used to be drawn on top
  const src = figure(`    k.box(4, 4, 2).at(-4, 4, 0);\n    k.box(4, 4, 2).at(4, -4, 0);`, `stage: { grid: 1, footprint: false },`);
  await withFigure(src, async (s) => {
    await s.load({ t: 0 });
    const on = await shot(s);
    await s.set({ stage: false });
    const off = await shot(s);
    let lines = 0, lost = 0;
    for (let i = 0; i < off.data.length; i += 4) {
      if (off.data[i] >= 110) continue;          // not one of the object's lines
      lines++;
      if (on.data[i] > 135) lost++;              // the same pixel is clearly paler with the stage on
    }
    assert.ok(lines > 1500, `the boxes were not drawn (${lines} line px)`);
    assert.ok(lost < 0.01 * lines, `${lost} of ${lines} line px turn pale when the stage is on`);
  });
});

test('a large face is one clean patch (no welded-shut triangles)', { skip }, async () => {
  await withFigure(figure(`    k.box(8, 6, 0.2);\n    k.face(k.rect(6, 4)).at(0, 0, 0.201).name('big');\n    k.face(k.circle(2.6)).at(0, 0, 0.3).name('disc');\n    k.face(k.rect(0.02, 0.02)).at(3.5, 2.5, 0.201).name('tiny');`), async (s) => {
    await s.load({ t: 0 });
    const info = await s.inspect();
    for (const name of ['big', 'disc', 'tiny']) {
      const p = info.parts.find((q) => q.name === name);
      assert.ok(p, `part ${name} exists`);
      assert.equal(p.nonManifold, 0, `${name}: non-manifold edges`);
      assert.equal(p.degenerate, 0, `${name}: degenerate triangles`);
    }
  });
});

test('parts that share a plane get no seam speckle', { skip }, async () => {
  const body = `    k.box(3, 2, 1).at(0, 0, 0);\n    k.box(2, 3, 1).at(1.2, 0.8, 0);\n    const slab = k.box(3, 3, 0.6).at(5, 0, 0);\n    k.cylinder(0.8, 0.6).at(5, -1.5, 0);\n    void slab;`;
  const render = (seams) => withFigure(figure(body, seams ? 'stage: { grid: false, footprint: false },' : 'stage: { grid: false, footprint: false, seams: false },'), async (s) => { await s.load({ t: 0 }); return shot(s); });
  const [on, off] = [await render(true), await render(false)];
  const changed = diffCount(on, off, 24);
  assert.ok(changed < 250, `the seam pass drew ${changed} px on a figure whose parts only share planes`);
});

test('a real junction still gets its seam line', { skip }, async () => {
  const body = `    k.box(5, 4, 0.6, { r: 0.3 });\n    k.cylinder(0.6, 2.2).at(-1.2, 0.4, 0.2);\n    k.box(1.2, 1.2, 1.2).at(1.4, -0.4, 0.3).rot(0, 0, 25);`;
  const render = (seams) => withFigure(figure(body, seams ? 'stage: { grid: false, footprint: false },' : 'stage: { grid: false, footprint: false, seams: false },'), async (s) => { await s.load({ t: 0 }); return shot(s); });
  const [on, off] = [await render(true), await render(false)];
  const changed = diffCount(on, off, 24);
  assert.ok(changed > 200, `only ${changed} px of seam where a post and a cube are sunk into a slab`);
});

test('a paused figure is redrawn correctly when its element changes size', { skip }, async () => {
  const src = figure(`    k.box(3, 2, 0.6, { r: 0.3 });\n    k.cylinder(0.5, 0.5).at(0.6, 0, 0.6);`);
  await withFigure(src, async (s, dir) => {
    await s.load({ t: 3 });
    await s.page.setViewport(600, 675, 1);
    await s.page.waitFor('window.__figure.pipe.cssW === 600', { timeout: 4000, what: 'the resize to arrive' });
    await s.page.eval('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
    const resized = await shot(s);
    const fresh = await withFigure(src, async (s2) => { await s2.load({ t: 3 }); return shot(s2); }, { width: 600, height: 675 });
    assert.equal(diffCount(resized, fresh, 8), 0, 'the resized picture differs from a fresh load at that size');
    void dir;
  });
});

test('a paused figure comes back after the WebGL context is lost and restored', { skip }, async () => {
  await withFigure(figure(`    k.box(3, 2, 0.6, { r: 0.3 });`), async (s) => {
    await s.load({ t: 3 });
    const before = strong(await shot(s));
    await s.page.eval(`(() => { const f = window.__figure; const ext = f.pipe.gl.getContext().getExtension('WEBGL_lose_context'); window.__ext = ext; ext.loseContext(); return true; })()`);
    await s.page.waitFor('window.__figure.pipe.gl.getContext().isContextLost()', { timeout: 4000, what: 'the context to be lost' });
    await s.page.eval('(window.__ext.restoreContext(), true)');
    await s.page.waitFor('!window.__figure.pipe.gl.getContext().isContextLost()', { timeout: 4000, what: 'the context to return' });
    await s.page.eval('new Promise((r) => setTimeout(() => r(true), 300))');
    const after = strong(await shot(s));
    assert.ok(after > 0.9 * before, `after the restore ${after} strong px are drawn, ${before} before the loss`);
  });
});

test('front and top are true orthographic views, and inspect() reports the angle in use', { skip }, async () => {
  for (const [view, want] of [['front', 0], ['side', 0], ['top', 90], ['iso', 35.26]]) {
    await withFigure(figure(`    k.box(3, 2, 1);`, `camera: { view: '${view}' },`), async (s) => {
      const r = await s.load({ t: 0 });
      assert.ok(r.ok, `${view}: ${r.error}`);
      const info = await s.inspect();
      assert.ok(Math.abs(info.camera.elevation - want) < 0.01, `${view}: elevation ${info.camera.elevation}, expected ${want}`);
      assert.ok(strong(await shot(s)) > 300, `${view}: the box is drawn`);
    });
  }
});

test('a stage guide is hidden by any part in front of it, however thin', { skip }, async () => {
  // a sheet 0.01 thick lying on the ground: no grid line may show inside its top face
  const src = figure(`    k.box(4, 3, 0.01).name('sheet');`, `stage: { grid: 0.25, footprint: false },`);
  await withFigure(src, async (s) => {
    await s.load({ t: 0 });
    const img = await shot(s);
    const info = await s.inspect();
    const [x0, y0, x1, y1] = info.parts.find((p) => p.name === 'sheet').box;
    // the middle half of the sheet's screen box lies well inside its top face: it must be plain plate
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) * 0.12, ry = (y1 - y0) * 0.12;
    const plate = [img.data[0], img.data[1], img.data[2]];
    let off = 0;
    for (let y = Math.round(cy - ry); y < cy + ry; y++) for (let x = Math.round(cx - rx); x < cx + rx; x++) {
      const i = (y * img.width + x) * 4;
      if (Math.abs(img.data[i] - plate[0]) + Math.abs(img.data[i + 1] - plate[1]) + Math.abs(img.data[i + 2] - plate[2]) > 12) off++;
    }
    assert.equal(off, 0, `${off} px of floor grid show through a thin sheet`);
  });
});
