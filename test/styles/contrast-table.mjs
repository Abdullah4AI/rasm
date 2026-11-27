// The measured contrast table printed in skills/rasm/references/styles.md.
//   node test/styles/contrast-table.mjs          prints the table (paste it into styles.md between the markers)
// looks.test.mjs fails when the table in styles.md no longer matches what the styles really produce.

import { STYLE_NAMES, DEFAULT_ACCENT, resolveLook, contrast, mix, toHex } from '../../skills/rasm/engine/src/styles.js';

// the accents every measurement is repeated for: the default, four brand-like colours, then the awkward ones
export const TABLE_ACCENTS = [DEFAULT_ACCENT, '#2f6bff', '#12b76a', '#e5484d', '#111111', '#fff200', '#ffffff', '#000000', '#808080', '#0b1a3a'];

const seen = (look, name) => mix(look.plate, look.tones[name].color, look.tones[name].alpha ?? 1);
const f = (v) => v.toFixed(1);
const range = (list) => { const lo = Math.min(...list), hi = Math.max(...list); return hi - lo < 0.05 ? f(lo) : `${f(lo)} to ${f(hi)}`; };

/** Markdown lines. Tone columns are for the default accent; the last two columns are the range over TABLE_ACCENTS. */
export function contrastTable() {
  const rows = [
    '| style | theme | plate | contour | crease | detail | guide | accent line | ink on hero fill |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const style of STYLE_NAMES) for (const theme of ['light', 'dark']) {
    const look = resolveLook(style, theme, DEFAULT_ACCENT);
    const on = (name) => contrast(seen(look, name), look.plate);
    const all = TABLE_ACCENTS.map((a) => resolveLook(style, theme, a));
    const accentLine = range(all.map((l) => contrast(seen(l, 'accent'), l.plate)));
    let heroInk;
    if (style === 'dots') heroInk = 'n/a (dots)';
    else if (style === 'block') heroInk = 'n/a (seams)';
    else heroInk = range(all.map((l) => contrast(seen(l, l.hero.line), l.hero.fill || l.plate)));
    const cells = style === 'tint'
      ? ['contour', 'crease', 'detail', 'guide'].map((n) => range(all.map((l) => contrast(seen(l, n), l.plate))))
      : ['contour', 'crease', 'detail', 'guide'].map((n) => f(on(n)));
    const plate = style === 'tint' ? 'from accent' : toHex(look.plate);
    rows.push(`| ${style} | ${theme} | ${plate} | ${cells.join(' | ')} | ${accentLine} | ${heroInk} |`);
  }
  return rows;
}

/** The second table: what is seen in the styles whose tones are not lines on the plate. */
export function extrasTable() {
  const rows = ['| style | theme | what | contrast |', '| --- | --- | --- | --- |'];
  for (const theme of ['light', 'dark']) {
    const b = resolveLook('block', theme, DEFAULT_ACCENT);
    rows.push(`| block | ${theme} | faces against the plate (lit, mid, shade) | ${b.fill.ramp.map((c) => f(contrast(c, b.plate))).join(', ')} |`);
    rows.push(`| block | ${theme} | lit against mid, mid against shade | ${f(contrast(b.fill.ramp[0], b.fill.ramp[1]))}, ${f(contrast(b.fill.ramp[1], b.fill.ramp[2]))} |`);
  }
  for (const theme of ['light', 'dark']) {
    const all = TABLE_ACCENTS.map((a) => resolveLook('dots', theme, a));
    rows.push(`| dots | ${theme} | dot ink against the plate | ${f(contrast(all[0].dots.ink, all[0].plate))} |`);
    rows.push(`| dots | ${theme} | accent dots against the plate | ${range(all.map((l) => contrast(l.dots.accent, l.plate)))} |`);
  }
  for (const style of ['duo', 'tint']) for (const theme of ['light', 'dark']) {
    const l = resolveLook(style, theme, DEFAULT_ACCENT);
    rows.push(`| ${style} | ${theme} | faces against the plate (lit, mid, shade) | ${l.fill.ramp.map((c) => f(contrast(c, l.plate))).join(', ')} |`);
  }
  return rows;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.stdout.write(contrastTable().join('\n') + '\n\n' + extrasTable().join('\n') + '\n');
}
