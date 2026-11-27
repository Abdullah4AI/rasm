// What every style promises, measured. Pure Node: styles.js does not import three.js.
//   node --test test/styles
//
// Contrast is the WCAG ratio (1 = same, 21 = black on white). A tone's contrast is taken as it lands on the plate:
// a tone with alpha < 1 (pencil lines in "sketch") is blended over the plate first.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contrastTable, extrasTable } from './contrast-table.mjs';
import { STYLES, STYLE_NAMES, TONE_NAMES, DEFAULT_ACCENT, resolveLook, contrast, luminance, mix, hex, toHex, toneAt, readable, inkOn, heroColour, withLuminance } from '../../skills/rasm/engine/src/styles.js';

const THEMES = ['light', 'dark'];
// the default, four brand-like colours, and the awkward ones: near-black, near-white, pure yellow, mid grey, navy
const ACCENTS = [DEFAULT_ACCENT, '#2f6bff', '#12b76a', '#e5484d', '#111111', '#fff200', '#ffffff', '#000000', '#808080', '#0b1a3a', '#f7f7f8'];
const EPS = 0.02;       // slack for rounding in the contrast search

const each = (fn) => { for (const style of STYLE_NAMES) for (const theme of THEMES) for (const accent of ACCENTS) fn(resolveLook(style, theme, accent), `${style}/${theme}/${accent}`); };
/** A tone as it is seen: blended over the plate by its alpha. */
const seen = (look, name) => mix(look.plate, look.tones[name].color, look.tones[name].alpha ?? 1);
const onPlate = (look, name) => contrast(seen(look, name), look.plate);

// mulberry32: the seeded PRNG the project uses wherever a test needs random input
function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function walkColours(v, path, out) {
  if (Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number')) out.push([path, v]);
  else if (Array.isArray(v)) v.forEach((x, i) => walkColours(x, `${path}[${i}]`, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walkColours(x, path ? `${path}.${k}` : k, out);
  return out;
}

test('there are nine styles, in the documented order', () => {
  assert.deepEqual(STYLE_NAMES, ['ink', 'spot', 'bits', 'duo', 'tint', 'block', 'xray', 'dots', 'sketch']);
  assert.deepEqual(TONE_NAMES, ['contour', 'crease', 'detail', 'guide', 'accent', 'ink']);
});

test('every look is complete: finite colours in 0..1, positive widths, alphas in 0..1', () => {
  each((look, id) => {
    const cols = walkColours(look, '', []);
    assert.ok(cols.length >= 9, `${id}: expected the plate, six tones and more, found ${cols.length} colours`);
    for (const [path, c] of cols) for (const v of c) assert.ok(Number.isFinite(v) && v >= 0 && v <= 1, `${id}: ${path} = [${c}] is not a colour in 0..1`);
    for (const name of TONE_NAMES) {
      const tn = look.tones[name];
      assert.ok(tn && Array.isArray(tn.color), `${id}: tone ${name} is missing`);
      assert.ok(Number.isFinite(tn.width) && tn.width >= 0.9 && tn.width <= 3, `${id}: tone ${name} width ${tn.width} should be 0.9..3 CSS px (thinner lines break up at device pixel ratio 1)`);
      assert.ok(Number.isFinite(tn.alpha) && tn.alpha > 0 && tn.alpha <= 1, `${id}: tone ${name} alpha ${tn.alpha}`);
    }
    assert.ok(TONE_NAMES.includes(look.hero.line), `${id}: hero.line`);
    assert.equal(look.fill.shade ? look.fill.ramp.length : 3, 3, `${id}: fill.ramp needs three tones`);
    if (look.hero.ramp) assert.equal(look.hero.ramp.length, 3, `${id}: hero.ramp needs three tones`);
    assert.ok(look.hero.glow && Number.isFinite(look.hero.glow.strength) && Number.isFinite(look.hero.glow.radius), `${id}: hero.glow`);
    assert.ok(Array.isArray(look.inkFill), `${id}: inkFill`);
    assert.ok(look.grain >= 0 && look.grain <= 0.1 && look.vignette >= 0 && look.vignette <= 0.5, `${id}: grain / vignette`);
    assert.equal(look.plateAlpha, 1);
    assert.deepEqual(look.accent, hex(id.split('/')[2]));
  });
});

test('plates are light in the light theme and dark in the dark theme', () => {
  each((look, id) => {
    const L = luminance(look.plate);
    if (look.theme === 'light') assert.ok(L > 0.75, `${id}: plate ${toHex(look.plate)} luminance ${L.toFixed(3)}`);
    else assert.ok(L < 0.03, `${id}: plate ${toHex(look.plate)} luminance ${L.toFixed(3)}`);
  });
});

test('line hierarchy: contrast with the plate falls from contour to crease to detail to guide', () => {
  each((look, id) => {
    if (look.name === 'block') return;        // block has no outlines: see the next test
    const [contour, crease, detail, guide] = ['contour', 'crease', 'detail', 'guide'].map((n) => onPlate(look, n));
    const top = Math.max(contour, onPlate(look, 'accent'));
    assert.ok(top + EPS >= crease, `${id}: accent or contour ${top.toFixed(2)} < crease ${crease.toFixed(2)}`);
    assert.ok(contour + EPS >= crease, `${id}: contour ${contour.toFixed(2)} < crease ${crease.toFixed(2)}`);
    assert.ok(crease + EPS >= detail, `${id}: crease ${crease.toFixed(2)} < detail ${detail.toFixed(2)}`);
    assert.ok(detail + EPS >= guide, `${id}: detail ${detail.toFixed(2)} < guide ${guide.toFixed(2)}`);
    assert.ok(contour >= 3 - EPS, `${id}: contour is only ${contour.toFixed(2)}:1 against the plate`);
    assert.ok(detail >= 1.8, `${id}: detail marks would vanish at ${detail.toFixed(2)}:1`);
  });
});

test('the floor grid stays quiet and the lines carry the drawing', () => {
  each((look, id) => {
    const guide = onPlate(look, 'guide');
    assert.ok(guide >= 1.1 && guide <= 1.6, `${id}: guide tone is ${guide.toFixed(2)}:1 against the plate, want 1.1..1.6 (visible, never louder than the object)`);
    assert.ok(look.stage.grid >= 0 && look.stage.grid <= 1, `${id}: stage.grid`);
  });
});

test('block: seams are the plate colour, and its faces are told from the plate and from each other by tone', () => {
  for (const theme of THEMES) for (const accent of ACCENTS) {
    const look = resolveLook('block', theme, accent), id = `block/${theme}/${accent}`;
    for (const n of ['contour', 'crease', 'ink']) assert.deepEqual(look.tones[n].color, look.plate, `${id}: ${n} should be the plate colour`);
    const [lit, mid, dark] = look.fill.ramp;
    assert.ok(contrast(lit, look.plate) >= 1.4, `${id}: the lightest face is ${contrast(lit, look.plate).toFixed(2)}:1 against the plate; tops would melt into it`);
    assert.ok(contrast(lit, mid) >= 1.5 && contrast(mid, dark) >= 1.5, `${id}: faces ${contrast(lit, mid).toFixed(2)} / ${contrast(mid, dark).toFixed(2)}`);
    // a seam must show on every face it cuts
    for (const face of look.fill.ramp) assert.ok(contrast(face, look.plate) >= 1.4, `${id}: a seam on ${toHex(face)} would not show`);
    assert.ok(onPlate(look, 'detail') >= 3, `${id}: detail`);
  }
});

test('block: a grey, black or white accent still stands apart from the neutral faces it sits on', () => {
  for (const theme of THEMES) for (const accent of ['#111111', '#000000', '#ffffff', '#808080', '#f7f7f8', '#6c7282', '#aab0be']) {
    const look = resolveLook('block', theme, accent), id = `block/${theme}/${accent}`;
    const top = look.hero.ramp[0];
    // the hero's top against the top it stands on, and against the plate
    assert.ok(contrast(top, look.fill.ramp[0]) >= 1.5, `${id}: hero top ${toHex(top)} is ${contrast(top, look.fill.ramp[0]).toFixed(2)}:1 against the face ${toHex(look.fill.ramp[0])}`);
    assert.ok(contrast(top, look.plate) >= 1.5, `${id}: hero top ${toHex(top)} against the plate`);
  }
});

test('face ramps run from lit to shade', () => {
  each((look, id) => {
    if (!look.fill.shade) return;
    if (look.name === 'dots') {
      // in a dot matrix "shade" means more ink: the ramp moves away from the plate in both themes
      const away = look.fill.ramp.map((c) => Math.hypot(c[0] - look.plate[0], c[1] - look.plate[1], c[2] - look.plate[2]));
      assert.ok(away[0] < away[1] && away[1] < away[2], `${id}: dots fill.ramp should move away from the plate (${away.map((v) => v.toFixed(2))})`);
      return;
    }
    const [a, b, c] = look.fill.ramp.map(luminance);
    assert.ok(a >= b - 1e-6 && b >= c - 1e-6, `${id}: fill.ramp should go lit, mid, shade (luminance ${a.toFixed(3)}, ${b.toFixed(3)}, ${c.toFixed(3)})`);
  });
});

test('the hero: its ink reads on its fill, and the fill can be told from the plate', () => {
  each((look, id) => {
    const ink = seen(look, look.hero.line);
    if (look.name === 'dots') {
      // dots is presented as a matrix: what is seen is the dot colours, not the tones underneath
      assert.ok(contrast(look.dots.ink, look.plate) >= 7, `${id}: dot ink`);
      assert.ok(contrast(look.dots.accent, look.plate) >= 2.2 - EPS, `${id}: accent dots are ${contrast(look.dots.accent, look.plate).toFixed(2)}:1 against the plate`);
      const tone = (c) => Math.hypot(c[0] - look.plate[0], c[1] - look.plate[1], c[2] - look.plate[2]);
      assert.ok(tone(look.hero.ramp[0]) > tone(look.fill.ramp[2]), `${id}: the hero's smallest dot should be larger than the darkest face's`);
      return;
    }
    if (look.name === 'block') {
      // seams on the hero are plate-coloured like every other seam; its three tones carry the form instead
      const [lit, mid, dark] = look.hero.ramp;
      assert.ok(contrast(lit, mid) >= 1.2 && contrast(mid, dark) >= 1.2, `${id}: hero faces ${contrast(lit, mid).toFixed(2)} / ${contrast(mid, dark).toFixed(2)}`);
      return;
    }
    const under = look.hero.fill || look.plate;      // no hero fill: the hero's faces are the plate colour
    assert.ok(contrast(ink, under) >= 3 - EPS, `${id}: hero lines (${look.hero.line}, ${toHex(ink)}) are ${contrast(ink, under).toFixed(2)}:1 on ${toHex(under)}`);
    if (look.hero.ramp) {
      for (const f of look.hero.ramp) assert.ok(contrast(ink, f) >= 2.5, `${id}: hero lines are ${contrast(ink, f).toFixed(2)}:1 on the ramp tone ${toHex(f)}`);
      // the hero shows its form for every accent: its lit and shade tones are real steps, even for black or white
      const [lit, mid, dark] = look.hero.ramp;
      if (look.name !== 'duo') assert.ok(contrast(lit, mid) >= 1.09, `${id}: hero lit / mid ${contrast(lit, mid).toFixed(2)}`);
      assert.ok(contrast(lit, dark) >= 1.35, `${id}: hero lit / shade ${contrast(lit, dark).toFixed(2)}`);
    }
    // a solid hero is either clearly lighter or darker than the plate, or clearly coloured
    if (look.hero.fill && look.name !== 'xray') {
      const f = look.hero.fill, chroma = Math.max(...f) - Math.min(...f);
      assert.ok(contrast(f, look.plate) >= 1.5 || chroma >= 0.35, `${id}: hero fill ${toHex(f)} cannot be told from the plate ${toHex(look.plate)}`);
    }
  });
});

test('accent lines (an accent part with no fill) read on the plate', () => {
  each((look, id) => {
    const k = onPlate(look, 'accent');
    assert.ok(k >= 3 - EPS, `${id}: accent tone ${toHex(seen(look, 'accent'))} is ${k.toFixed(2)}:1 against the plate`);
  });
});

test('a usable accent is used as given', () => {
  for (const style of ['spot', 'bits', 'duo', 'tint', 'block']) for (const theme of THEMES) for (const accent of [DEFAULT_ACCENT, '#2f6bff', '#12b76a', '#e5484d']) {
    assert.equal(toHex(resolveLook(style, theme, accent).hero.fill), accent, `${style}/${theme}: the hero fill should be the accent itself`);
  }
  // yellow on a light plate has little luminance contrast but is plainly a colour: it is kept, as the hero's lit tone
  // (a tone lighter than pure yellow would be white), with two shades of it under
  for (const style of ['spot', 'bits', 'tint', 'block']) {
    const ramp = resolveLook(style, 'light', '#fff200').hero.ramp.map(toHex);
    assert.equal(ramp[0], '#fff200', `${style}: yellow should be the lit tone of the hero, got ${ramp}`);
  }
  // black in the light theme is the shade of the hero, with two lighter tones over it
  assert.equal(toHex(resolveLook('block', 'light', '#000000').hero.ramp[2]), '#000000');
  // black on the dark plate (and white on the light one) would vanish: the hero flips to the far end
  assert.ok(luminance(resolveLook('spot', 'dark', '#111111').hero.fill) > 0.4);
  assert.ok(luminance(resolveLook('spot', 'light', '#ffffff').hero.fill) < 0.1);
});

test('tint is built from the accent alone', () => {
  for (const theme of THEMES) for (const accent of ['#2f6bff', '#12b76a', '#e5484d', DEFAULT_ACCENT]) {
    const look = resolveLook('tint', theme, accent), A = hex(accent);
    // every tone lies on the line black .. accent .. white: its channels keep the accent's order
    const order = (c) => [0, 1, 2].sort((i, j) => c[i] - c[j]).join('');
    for (const [path, c] of [['plate', look.plate], ['contour', look.tones.contour.color], ['crease', look.tones.crease.color], ['face', look.fill.ramp[1]]]) {
      const spread = Math.max(...c) - Math.min(...c);
      if (spread > 0.02) assert.equal(order(c), order(A), `tint/${theme}/${accent}: ${path} ${toHex(c)} is not a tint or shade of the accent`);
    }
    // the tonal picture is the same for every accent: tones are placed by contrast, not by a fixed mix
    assert.ok(Math.abs(onPlate(look, 'contour') - (theme === 'dark' ? 8.5 : 7.5)) < 0.1, `tint/${theme}/${accent}: contour ${onPlate(look, 'contour').toFixed(2)}`);
    assert.ok(Math.abs(onPlate(look, 'crease') - (theme === 'dark' ? 4.6 : 4.2)) < 0.1);
  }
});

test('helpers: toneAt hits the ratio, readable only changes what it must, inkOn picks the better ink', () => {
  const rnd = mulberry32(20261127);
  for (let i = 0; i < 300; i++) {
    const c = [rnd(), rnd(), rnd()];
    const bg = rnd() < 0.5 ? [0.9 + 0.1 * rnd(), 0.9 + 0.1 * rnd(), 0.9 + 0.1 * rnd()] : [0.08 * rnd(), 0.08 * rnd(), 0.08 * rnd()];
    const ratio = 1.2 + rnd() * 6;
    const t = toneAt(c, bg, ratio);
    for (const v of t) assert.ok(v >= 0 && v <= 1);
    assert.ok(Math.abs(contrast(t, bg) - ratio) < 0.02, `toneAt(${toHex(c)}, ${toHex(bg)}, ${ratio.toFixed(2)}) gave ${contrast(t, bg).toFixed(3)}`);
    const r = readable(c, bg, 3);
    assert.ok(contrast(r, bg) >= 3 - EPS);
    if (contrast(c, bg) >= 3) assert.deepEqual(r, c, 'readable() must not touch a colour that already reads');
    const ink = hex(inkOn(c));
    assert.ok(contrast(ink, c) >= 4, `inkOn(${toHex(c)}) = ${toHex(ink)} is ${contrast(ink, c).toFixed(2)}:1`);
    const h = heroColour(c, bg);
    for (const v of h) assert.ok(v >= 0 && v <= 1);
    const L = rnd();
    assert.ok(Math.abs(luminance(withLuminance(c, L)) - L) < 1e-3);
  }
  assert.equal(inkOn('#f5821f'), '#17130f');
  assert.equal(inkOn('#111111'), '#f6f4f1');
  assert.ok(Math.abs(contrast('#000000', '#ffffff') - 21) < 1e-9);
  assert.ok(Math.abs(contrast('#777777', '#777777') - 1) < 1e-9);
});

test('custom styles: { extends, ...overrides, light, dark } merge onto the base', () => {
  const custom = {
    extends: 'spot',
    plate: '#0b1020',
    tones: { contour: { color: '#9fb4ff' }, guide: { width: 2 } },
    hero: { glow: { strength: 0.5 } },
    light: { plate: '#eef2ff', grain: 0.02 },
    dark: { tones: { contour: { width: 2.5 } }, stage: { footprint: null } },
  };
  const base = resolveLook('spot', 'dark', '#2f6bff');
  const dark = resolveLook(custom, 'dark', '#2f6bff');
  assert.equal(dark.name, 'spot');
  assert.equal(toHex(dark.plate), '#0b1020');
  assert.equal(toHex(dark.tones.contour.color), '#9fb4ff');
  assert.equal(dark.tones.contour.width, 2.5, 'the dark block wins over the shared override');
  assert.equal(dark.tones.contour.alpha, base.tones.contour.alpha, 'fields that were not overridden keep the base value');
  assert.deepEqual(dark.tones.crease, base.tones.crease, 'tones that were not mentioned are untouched');
  assert.equal(dark.tones.guide.width, 2);
  assert.deepEqual(dark.tones.guide.color, base.tones.guide.color);
  assert.equal(dark.hero.glow.strength, 0.5);
  assert.equal(dark.hero.glow.radius, base.hero.glow.radius);
  assert.equal(dark.stage.footprint, null);
  assert.equal(dark.grain, 0, 'the light block must not leak into the dark theme');

  const light = resolveLook(custom, 'light', '#2f6bff');
  assert.equal(toHex(light.plate), '#eef2ff', 'the light block wins over the shared plate');
  assert.equal(light.grain, 0.02);
  assert.equal(light.tones.contour.width, base.tones.contour.width, 'the dark block must not leak into the light theme');
  assert.deepEqual(light.stage.footprint, [6, 5]);

  // the definition object is not changed by resolving it
  assert.equal(custom.plate, '#0b1020');
  assert.deepEqual(custom.dark.tones.contour, { width: 2.5 });
  // extends defaults to ink; arrays replace, they do not merge
  assert.equal(resolveLook({ plate: '#ffffff' }, 'light').name, 'ink');
  assert.deepEqual(resolveLook({ extends: 'duo', fill: { ramp: ['#fff', '#ccc', '#999'] } }, 'light').fill.ramp[2], hex('#999999'));
  // colours may be given as #rgb, #rrggbb or [r, g, b]
  assert.deepEqual(resolveLook({ extends: 'ink', plate: [0.5, 0.25, 0] }, 'light').plate, [0.5, 0.25, 0]);
  assert.deepEqual(resolveLook({ extends: 'ink', plate: '#abc' }, 'light').plate, hex('#aabbcc'));
});

test('mistakes are refused with a message that says what to do', () => {
  assert.throws(() => resolveLook('neon', 'light'), /there is no style "neon"\. Styles: ink, spot, bits, duo, tint, block, xray, dots, sketch\./);
  assert.throws(() => resolveLook('neon', 'light'), /extends/, 'the message should point at custom styles');
  assert.throws(() => resolveLook({ extends: 'neon' }, 'light'), /there is no style "neon"/);
  assert.throws(() => resolveLook('toString', 'light'), /there is no style "toString"/, 'inherited object keys are not styles');
  assert.throws(() => resolveLook('spot', 'auto'), /theme must be 'light' or 'dark'/);
  assert.throws(() => resolveLook('spot', 'light', 'orange'), /"orange" is not a colour\. Use #rgb or #rrggbb\./);
  assert.throws(() => resolveLook({ extends: 'spot', plate: 'navy' }, 'light'), /style field plate is "navy", which is not a colour/);
  assert.throws(() => resolveLook({ extends: 'spot', tones: { contour: { color: 'red' } } }, 'light'), /tones\.contour\.color is "red"/);
  assert.throws(() => resolveLook({ extends: 'spot', tone: {} }, 'light'), /unknown field "tone"\. Fields: .*tones/);
  assert.throws(() => resolveLook({ extends: 'spot', tones: { outline: { color: '#fff' } } }, 'light'), /unknown tone "outline"\. Tones: contour, crease, detail, guide, accent, ink\./);
  assert.throws(() => resolveLook({ extends: 'spot', tones: { contour: '#fff' } }, 'light'), /tones\.contour must be an object like/);
  assert.throws(() => resolveLook({ extends: 'spot', dark: { plat: '#000' } }, 'dark'), /"dark" block has an unknown field "plat"/);
  assert.throws(() => resolveLook({ extends: 'spot', hero: { line: 'bold' } }, 'light'), /hero\.line is "bold", which is not a tone/);
  assert.throws(() => resolveLook({ extends: 'bits', pattern: { type: 'stripes' } }, 'light'), /pattern\.type is "stripes"\. Pattern types:/);
  assert.throws(() => resolveLook(42, 'light'), /style must be a name/);
  assert.throws(() => resolveLook({ extends: 'ink', plate: [1, 2] }, 'light'), /style field plate must be a colour/);
  assert.throws(() => resolveLook({ extends: 'duo', fill: { ramp: ['#fff', '#ccc'] } }, 'light'), /fill\.ramp must be three colours/);
  assert.throws(() => resolveLook({ extends: 'ink', tones: { contour: { width: 'thick' } } }, 'light'), /tones\.contour\.width is "thick", which is not a colour|tones\.contour\.width must be a number/);
  assert.throws(() => resolveLook({ extends: 'ink', hero: null }, 'light'), /hero must be an object/);
});

test('resolveLook is a pure function: the same input gives the same look', () => {
  for (const style of STYLE_NAMES) for (const theme of THEMES) {
    assert.deepEqual(resolveLook(style, theme, '#2f6bff'), resolveLook(style, theme, '#2f6bff'));
    assert.deepEqual(STYLES[style](theme, hex('#2f6bff')), STYLES[style](theme, hex('#2f6bff')));
  }
  assert.deepEqual(resolveLook(), resolveLook('ink', 'light', DEFAULT_ACCENT));
});

// ---------------------------------------------------------------- the guide must stay true

const GUIDE = new URL('../../skills/rasm/references/styles.md', import.meta.url);

test('styles.md: the measured contrast tables are what the styles produce', () => {
  const md = readFileSync(GUIDE, 'utf8');
  const between = (name) => {
    const m = new RegExp(`<!-- table:${name} -->\\n([\\s\\S]*?)\\n<!-- /table:${name} -->`).exec(md);
    assert.ok(m, `styles.md has no <!-- table:${name} --> ... <!-- /table:${name} --> block`);
    return m[1].trim().split('\n');
  };
  const hint = 'Run: node test/styles/contrast-table.mjs   and paste its output into skills/rasm/references/styles.md between the table markers.';
  assert.deepEqual(between('contrast'), contrastTable(), hint);
  assert.deepEqual(between('extras'), extrasTable(), hint);
});

test('styles.md: the custom style example is a real figure definition that resolves in both themes', async () => {
  const md = readFileSync(GUIDE, 'utf8');
  const m = /<!-- example:custom-style[^>]*-->\n```js\n([\s\S]*?)\n```/.exec(md);
  assert.ok(m, 'styles.md has no <!-- example:custom-style --> block followed by a js code fence');
  assert.ok(!/^\s*import\s/m.test(m[1]), 'a figure module has no imports');
  const def = (await import('data:text/javascript,' + encodeURIComponent(m[1]))).default;
  assert.equal(typeof def.build, 'function');
  assert.equal(def.style.extends, 'spot');
  for (const theme of THEMES) {
    const look = resolveLook(def.style, theme, def.accent), id = `example/${theme}`;
    assert.equal(toHex(look.plate), theme === 'dark' ? '#0b1020' : '#eef2ff');
    assert.equal(look.tones.contour.width, 1.6);
    const [contour, crease, detail, guide] = ['contour', 'crease', 'detail', 'guide'].map((n) => onPlate(look, n));
    assert.ok(contour >= 3 && contour >= crease && crease >= detail && detail >= guide, `${id}: ${[contour, crease, detail, guide].map((v) => v.toFixed(2))}`);
    assert.ok(guide >= 1.1 && guide <= 1.6, `${id}: guide ${guide.toFixed(2)}`);
    assert.ok(contrast(seen(look, 'ink'), look.hero.fill) >= 3, `${id}: ink on the hero`);
  }
  assert.equal(resolveLook(def.style, 'dark', def.accent).hero.glow.strength, 1.1);
  assert.equal(resolveLook(def.style, 'light', def.accent).hero.glow.strength, resolveLook('spot', 'light', def.accent).hero.glow.strength);
});

test('styles.md: every style and every tone is described', () => {
  const md = readFileSync(GUIDE, 'utf8');
  for (const style of STYLE_NAMES) assert.ok(md.includes(`**${style}.**`), `styles.md has no paragraph for "${style}"`);
  for (const tone of TONE_NAMES) assert.ok(md.includes(`| \`${tone}\` |`), `styles.md does not explain the tone "${tone}"`);
});
