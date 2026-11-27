// Styles. A style is data: given a theme ('light' | 'dark') and one accent colour it returns a "look",
// a plain object of colours and numbers that the renderer and the materials read. The model, the motion and the
// interaction never change with the style, so one figure can be shown in every style.
// The guide with pictures of each style, the knobs and the measured contrast table: references/styles.md
//
// To add a style: add a function to STYLES, or pass an object as `style` in a figure:
//   style: { extends: 'spot', plate: '#0b1020', tones: { contour: { color: '#9fb4ff' } }, light: { plate: '#eef2ff' } }
//
// Look fields
//   plate                    background colour, also the default face fill (faces hide what is behind them)
//   tones.{contour,crease,detail,guide,accent,ink}   { color, alpha, width }  width in CSS px
//     contour  the outline of a solid as seen        crease  inner edges
//     detail   quiet marks drawn on surfaces         guide   floor grid, helper lines
//     accent   lines of an accent part with no fill  ink     lines on top of a filled accent part
//   hidden                   null, or { alpha, dash, gap, color } to draw hidden lines (x-ray)
//   fill                     { shade:false } faces take the plate colour; or { shade:true, ramp:[lit, mid, dark], steps:[a, b] }
//   hero                     { fill: colour | null, ramp: [lit, mid, dark] | null, line: tone name, width: line width scale,
//                              glow: { strength, radius, add }, hatch: colour (sketch), hatchBias: 0..1 }
//   inkFill                  the colour of .fillWith('ink') parts: a solid in the line colour
//   pattern                  null, or { type, ink, alpha, cell, density, ... } printed on walls ('bits') or faces ('hatch')
//   grain, vignette          0..1
//   dots                     null, or { cell, min, max, gamma, ink, accent } to present as a dot matrix
//   sketch                   null, or { amp, press, passes, overshoot } for hand-drawn lines
//   stage                    { grid: 0..1 strength, footprint: [dash, gap] | null, footprintTone: tone name (default detail) }

export const hex = (h) => {
  if (Array.isArray(h)) {
    if (h.length < 3 || !h.slice(0, 3).every((v) => Number.isFinite(v))) throw new Error(`rasm: [${h}] is not a colour. Use '#rrggbb' or [r, g, b] with numbers from 0 to 1.`);
    return h.slice(0, 3);
  }
  let s = String(h).trim().replace(/^#/, '');
  if (s.length === 3) s = s.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(s)) throw new Error(`rasm: "${h}" is not a colour. Use #rgb or #rrggbb.`);
  return [parseInt(s.slice(0, 2), 16) / 255, parseInt(s.slice(2, 4), 16) / 255, parseInt(s.slice(4, 6), 16) / 255];
};
export const toHex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
export const mix = (a, b, t) => { const A = hex(a), B = hex(b); return [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t]; };
export const luma = (c) => { const C = hex(c); return 0.2126 * C[0] + 0.7152 * C[1] + 0.0722 * C[2]; };

const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
/** WCAG relative luminance, 0 (black) .. 1 (white). */
export const luminance = (c) => { const C = hex(c); return 0.2126 * lin(C[0]) + 0.7152 * lin(C[1]) + 0.0722 * lin(C[2]); };
/** WCAG contrast ratio between two colours, 1 (same) .. 21 (black on white). */
export const contrast = (a, b) => { const A = luminance(a), B = luminance(b); return (Math.max(A, B) + 0.05) / (Math.min(A, B) + 0.05); };

const WHITE = [1, 1, 1], BLACK = [0, 0, 0];
const INK_DARK = '#17130f', INK_LIGHT = '#f6f4f1';
const tone = (color, width = 1.25, alpha = 1) => ({ color, width, alpha });
const isDark = (bg) => luminance(bg) < 0.179;      // below this a colour has more contrast with white than with black

/**
 * A tint or shade of `c` (somewhere on the line black .. c .. white) whose contrast against `bg` is `ratio`,
 * lighter than a dark background and darker than a light one. Returns the end of the line when the ratio is out of reach.
 */
export function toneAt(c, bg, ratio) {
  const C = hex(c), dark = isDark(bg), Lbg = luminance(bg);
  const at = (t) => (t >= 0 ? mix(C, dark ? WHITE : BLACK, t) : mix(C, dark ? BLACK : WHITE, -t));   // -1 bg end .. 1 far end
  const signed = (col) => { const k = contrast(col, bg); return (luminance(col) > Lbg) === dark ? k : 1 / k; };
  if (signed(at(1)) <= ratio) return at(1);
  let lo = -1, hi = 1;
  for (let i = 0; i < 26; i++) { const m = (lo + hi) / 2; if (signed(at(m)) < ratio) lo = m; else hi = m; }
  return at(hi);
}

/** `c` itself when it has at least `min` contrast against every background given, otherwise the nearest tint or shade that has. */
export function readable(c, bg, min = 3) {
  let out = hex(c);
  const list = typeof bg === 'string' || typeof bg[0] === 'number' ? [bg] : bg;      // one colour, or a list of them
  for (const b of list) if (contrast(out, b) < min) out = toneAt(out, b, min);
  return out;
}

/** The ink for lines on top of a fill: near-black or near-white, whichever keeps more contrast over all the fill's tones. */
export function inkOn(...fills) {
  const worst = (ink) => Math.min(...fills.map((f) => contrast(ink, f)));
  return worst(INK_DARK) >= worst(INK_LIGHT) ? INK_DARK : INK_LIGHT;
}

/**
 * The colour the hero is filled with. Normally the accent itself. An accent that cannot be told from the plate
 * (black on a dark plate, white on a light one) is moved to the far end of its own tint line, so a black accent
 * gives a white hero in the dark theme. A style with neutral solid faces passes them too: a grey accent must
 * stand apart from the faces it sits on, and goes to whichever end of its tint line is furthest from all of them.
 */
export function heroColour(A, plate, faces = []) {
  const chroma = Math.max(A[0], A[1], A[2]) - Math.min(A[0], A[1], A[2]);
  const worst = (c) => Math.min(contrast(c, plate), ...faces.map((f) => contrast(c, f)));
  if (chroma >= 0.35 || worst(A) >= 1.5) return A;
  if (!faces.length) return toneAt(A, plate, 12);
  const light = withLuminance(A, 0.9), dark = withLuminance(A, 0.012);
  return worst(light) >= worst(dark) ? light : dark;
}

/** The tint or shade of `c` (on the line black .. c .. white) that has relative luminance L. */
export function withLuminance(c, L) {
  const C = hex(c);
  const at = (t) => (t >= 0 ? mix(C, WHITE, t) : mix(C, BLACK, -t));
  let lo = -1, hi = 1;
  for (let i = 0; i < 26; i++) { const m = (lo + hi) / 2; if (luminance(at(m)) < L) lo = m; else hi = m; }
  return at((lo + hi) / 2);
}

/**
 * Fill, three-tone ramp and ink for a solid accent part. The lit tone is `lit` times lighter than the middle tone
 * and the shade `shade` times darker (contrast ratios), so the form shows the same for every accent. Normally the
 * accent is the middle tone. An accent too light to have a lit tone that keeps its hue (yellow) becomes the lit
 * tone itself, and one too dark to have a shade (black) becomes the shade.
 */
function heroPaint(A, plate, lit = 1.14, shade = 1.3, faces = []) {
  const base = heroColour(A, plate, faces);
  const Lb = luminance(base);
  const up = (L, k) => k * (L + 0.05) - 0.05, down = (L, k) => (L + 0.05) / k - 0.05;
  let Lm = Lb;
  if (up(Lb, lit) > luminance(mix(base, WHITE, 0.5))) Lm = down(Lb, lit);
  else if (down(Lb, shade) < 0) Lm = up(Lb, shade);
  const mid = Lm === Lb ? base : withLuminance(base, Lm);
  const ramp = [Lm < Lb ? base : withLuminance(base, up(Lm, lit)), mid, Lm > Lb ? base : withLuminance(base, down(Lm, shade))];
  return { fill: mid, ramp, ink: inkOn(...ramp) };
}

export const STYLES = {
  // 1. ink: pure line art. No colour; the hero is the darkest (or lightest) and heaviest line.
  ink(theme) {
    const d = theme === 'dark';
    const plate = d ? '#101012' : '#f7f7f8';
    return {
      plate,
      tones: {
        contour: tone(d ? '#c6c8cf' : '#34343b', 1.4),
        crease: tone(d ? '#85888f' : '#74747d', 1.05),
        detail: tone(d ? '#5d5f66' : '#a0a0a8', 1),
        guide: tone(d ? '#2c2d31' : '#dedee3', 1),
        accent: tone(d ? '#ffffff' : '#0a0a0c', 2.3),
        ink: tone(d ? '#ffffff' : '#0a0a0c', 2.3),
      },
      fill: { shade: false },
      hero: { fill: null, ramp: null, line: 'accent', glow: { strength: 0, radius: 0, add: d } },
      inkFill: d ? '#c6c8cf' : '#34343b',
      stage: { grid: 0.8, footprint: [6, 5] },
    };
  },

  // 2. spot: quiet grey lines and one solid part in the accent colour, with a gentle glow.
  spot(theme, A) {
    const d = theme === 'dark';
    const plate = d ? '#111113' : '#f7f7f8';
    const h = heroPaint(A, plate, 1.13, 1.28);
    return {
      plate,
      tones: {
        contour: tone(d ? '#a9acb4' : '#5a5a63', 1.3),
        crease: tone(d ? '#74777f' : '#8c8c95', 1.1),
        detail: tone(d ? '#56585f' : '#adadb5', 1),
        guide: tone(d ? '#2c2d31' : '#dedee3', 1),
        accent: tone(readable(h.fill, plate, 3), 1.7),
        ink: tone(h.ink, 1.3),
      },
      fill: { shade: false },
      hero: { fill: h.fill, ramp: h.ramp, line: 'ink', glow: { strength: d ? 0.7 : 0.2, radius: d ? 28 : 22, add: d } },
      inkFill: d ? '#a9acb4' : '#5a5a63',
      stage: { grid: 0.8, footprint: [6, 5] },
    };
  },

  // 3. bits: a near-black grained plate, even light-grey lines, low walls printed with binary digits on the side that
  //    faces front and data cells on the side that faces right, the hero in the accent colour with a bloom.
  bits(theme, A) {
    const d = theme === 'dark';
    const plate = d ? '#0d0d0e' : '#f0eee9';
    const h = heroPaint(A, plate, 1.1, 1.4);
    return {
      plate,
      tones: {
        contour: tone(d ? '#b9bbc1' : '#3a3a40', 1.1),
        crease: tone(d ? '#9c9ea5' : '#5f5f67', 1),
        detail: tone(d ? '#74767d' : '#8f8f96', 1),
        guide: tone(d ? '#2b2c30' : '#d6d4ce', 1),
        accent: tone(readable(h.fill, plate, 3), 1.6),
        ink: tone(h.ink, 1.15),
      },
      fill: { shade: false },
      hero: { fill: h.fill, ramp: h.ramp, line: 'ink', glow: { strength: d ? 1 : 0.24, radius: d ? 34 : 24, add: d } },
      inkFill: d ? '#b9bbc1' : '#3a3a40',
      pattern: { type: 'bits', ink: d ? '#9c9ea5' : '#6e6e75', alpha: 1, cell: 0.0105, density: 1, cells: 0.42, edge: 5 },
      grain: d ? 0.045 : 0.03,
      vignette: d ? 0.16 : 0,
      stage: { grid: 1, footprint: [7, 5] },
    };
  },

  // 4. duo: two neutral tones. Tops light, everything else one darker tone, confident outlines.
  duo(theme, A) {
    const d = theme === 'dark';
    const plate = d ? '#111113' : '#f3f3f5';
    const h = heroPaint(A, plate, 1.16, 1.34);
    const top = d ? '#383940' : '#ffffff', side = d ? '#212227' : '#dcdce3';
    return {
      plate,
      tones: {
        contour: tone(d ? '#dfe1e7' : '#1f1f25', 1.6),
        crease: tone(d ? '#a7aab2' : '#45454d', 1.2),
        detail: tone(d ? '#7b7e86' : '#7d7d86', 1),
        guide: tone(d ? '#303136' : '#d6d6dc', 1),
        accent: tone(readable(h.fill, plate, 3), 1.8),
        ink: tone(h.ink, 1.5),
      },
      fill: { shade: true, ramp: [top, side, side], steps: [0.6, 0.02] },
      hero: { fill: h.fill, ramp: [h.ramp[0], h.ramp[2], h.ramp[2]], line: 'ink', glow: { strength: 0, radius: 0, add: d } },
      inkFill: d ? '#dfe1e7' : '#1f1f25',
      stage: { grid: 0.7, footprint: [6, 5] },
    };
  },

  // 5. tint: one hue. Plate, faces and lines are tints and shades of the accent, each placed by its contrast with
  //    the plate, so any accent gives the same tonal picture. The hero is the accent at full strength.
  tint(theme, A) {
    const d = theme === 'dark';
    const plate = d ? mix(A, '#060607', 0.9) : mix(A, WHITE, 0.93);
    const h = heroPaint(A, plate, 1.16, 1.4);
    const at = (ratio) => toneAt(A, plate, ratio);
    return {
      plate,
      tones: {
        contour: tone(at(d ? 8.5 : 7.5), 1.5),
        crease: tone(at(d ? 4.6 : 4.2), 1.2),
        detail: tone(at(d ? 2.6 : 2.4), 1),
        guide: tone(at(d ? 1.3 : 1.22), 1),
        accent: tone(at(d ? 8.5 : 7.5), 1.9),
        ink: tone(h.ink, 1.5),
      },
      fill: { shade: true, ramp: d ? [at(1.62), at(1.34), at(1.14)] : [at(1.07), at(1.28), at(1.62)], steps: [0.6, 0.02] },
      hero: { fill: h.fill, ramp: h.ramp, line: 'ink', glow: { strength: 0, radius: 0, add: d } },
      inkFill: at(d ? 8.5 : 7.5),
      stage: { grid: 0.8, footprint: [6, 5] },
    };
  },

  // 6. block: solid faces in three tones and thin seams in the plate colour, like cut paper. No outlines:
  //    shapes are told apart by tone alone, so the faces sit clearly away from the plate in both themes.
  block(theme, A) {
    const d = theme === 'dark';
    const plate = d ? '#121317' : '#f1f2f5';
    const faces = d ? ['#aab0be', '#6c7282', '#434855'] : ['#c5cbd6', '#969eb0', '#6c7486'];
    const h = heroPaint(A, plate, 1.3, 1.6, faces);
    return {
      plate,
      tones: {
        contour: tone(plate, 1.5),
        crease: tone(plate, 1.5),
        detail: tone(d ? '#dfe3ec' : '#3d4455', 1.1),
        guide: tone(d ? '#31343c' : '#cfd3dc', 1),
        accent: tone(readable(h.fill, plate, 3), 1.8),
        ink: tone(plate, 1.5),
      },
      fill: { shade: true, ramp: faces, steps: [0.6, 0.02] },
      hero: { fill: h.fill, ramp: h.ramp, line: 'ink', glow: { strength: 0, radius: 0, add: d } },
      inkFill: d ? '#dfe3ec' : '#3d4455',
      // detail marks must be strong to show on the faces, so the footprint takes the quiet guide tone instead
      stage: { grid: 0.5, footprint: [6, 5], footprintTone: 'guide' },
    };
  },

  // 7. xray: hidden edges show as dashed lines, like a technical drawing. The hero is drawn in the accent colour
  //    over a light wash of it.
  xray(theme, A) {
    const d = theme === 'dark';
    const plate = d ? '#0b1422' : '#f5f7fb';
    const wash = mix(plate, heroColour(A, plate), d ? 0.24 : 0.16);
    const line = readable(heroColour(A, plate), [plate, wash], 3.2);
    return {
      plate,
      tones: {
        contour: tone(d ? '#d3e2ff' : '#1c2a44', 1.4),
        crease: tone(d ? '#8ea7d3' : '#51627f', 1.1),
        detail: tone(d ? '#5a7399' : '#8a98b0', 1),
        guide: tone(d ? '#1c2c49' : '#d7dde8', 1),
        accent: tone(line, 1.9),
        ink: tone(line, 1.9),
      },
      hidden: { alpha: 0.7, dash: 3, gap: 3, color: d ? '#5a7399' : '#8a98b0' },
      fill: { shade: false },
      hero: { fill: wash, ramp: null, line: 'ink', glow: { strength: 0, radius: 0, add: d } },
      inkFill: d ? '#d3e2ff' : '#1c2a44',
      stage: { grid: 0.9, footprint: [6, 5] },
    };
  },

  // 8. dots: the same drawing as a dot matrix. The frame is averaged cell by cell, and how far a cell is from the plate
  //    becomes the size of its dot. Faces carry three tones so solids read as masses; the hero's dots take the accent.
  dots(theme, A) {
    const d = theme === 'dark';
    const plate = d ? '#0e0e10' : '#f5f5f6';
    const far = d ? WHITE : BLACK;
    const g = (t) => mix(plate, far, t);
    return {
      plate,
      tones: {
        contour: tone(g(1), 1.7),
        crease: tone(g(0.62), 1.2),
        detail: tone(g(0.5), 1.1),
        guide: tone(g(0.12), 1),
        accent: tone(g(1), 2),
        ink: tone(g(1), 1.7),
      },
      fill: { shade: true, ramp: [g(0.05), g(0.19), g(0.4)], steps: [0.6, 0.02] },
      hero: { fill: g(0.72), ramp: [g(0.5), g(0.72), g(0.95)], line: 'ink', glow: { strength: 0, radius: 2, add: d } },
      inkFill: g(0.9),
      dots: { cell: 5, min: 0.06, max: 0.5, gamma: 0.62, ink: d ? '#d2d5dc' : '#26262b', accent: readable(heroColour(A, plate), plate, d ? 3 : 2.2) },
      stage: { grid: 0, footprint: null },
    };
  },

  // 9. sketch: drawn by hand in pencil. Two loose strokes per line with pressure, hatching for shade, the hero in a
  //    coloured pencil. The dark theme is chalk on a blackboard.
  sketch(theme, A) {
    const d = theme === 'dark';
    const plate = d ? '#1a1a1c' : '#f4f1ea';
    const lead = d ? '#dcdce1' : '#2b2b30';
    const pencil = readable(heroColour(A, plate), plate, d ? 4.5 : 3.6);
    return {
      plate,
      tones: {
        contour: tone(lead, 1.15, 0.9),
        crease: tone(lead, 1, 0.62),
        detail: tone(lead, 1, 0.46),
        guide: tone(lead, 1, 0.13),
        accent: tone(pencil, 1.7, 0.96),
        ink: tone(pencil, 1.7, 0.96),
      },
      fill: { shade: false },
      hero: { fill: null, ramp: null, line: 'accent', glow: { strength: 0, radius: 0, add: d }, hatch: pencil, hatchBias: 0.42 },
      inkFill: lead,
      pattern: { type: 'hatch', ink: lead, alpha: d ? 0.5 : 0.62, spacing: 4.6, angle: 52, width: 0.95 },
      sketch: { amp: 1.15, press: 0.6, passes: 2, overshoot: 2.4 },
      grain: d ? 0.03 : 0.035,
      stage: { grid: 0.5, footprint: [6, 5] },
    };
  },
};

export const STYLE_NAMES = Object.keys(STYLES);
export const TONE_NAMES = ['contour', 'crease', 'detail', 'guide', 'accent', 'ink'];
export const DEFAULT_ACCENT = '#f5821f';

const LOOK_KEYS = ['plate', 'plateAlpha', 'tones', 'hidden', 'fill', 'hero', 'inkFill', 'pattern', 'grain', 'vignette', 'dots', 'sketch', 'stage'];
const WORD_KEYS = ['type', 'line', 'footprintTone'];        // string fields that are names, not colours
const PATTERN_TYPES = ['bits', 'digits', 'cells', 'dots', 'hatch'];

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function merge(base, over) {
  if (!isObj(over)) return over === undefined ? base : over;
  const out = isObj(base) ? { ...base } : {};
  for (const [k, v] of Object.entries(over)) out[k] = isObj(v) && isObj(out[k]) ? merge(out[k], v) : v;
  return out;
}
// Every string in a look is a colour, except the few fields that hold a name.
function colours(v, key, path) {
  if (typeof v === 'string') {
    if (WORD_KEYS.includes(key)) return v;
    try { return hex(v); } catch { throw new Error(`rasm: style field ${path} is "${v}", which is not a colour. Use #rgb or #rrggbb.`); }
  }
  if (Array.isArray(v)) return v.map((x, i) => colours(x, key, `${path}[${i}]`));
  if (isObj(v)) { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = colours(x, k, path ? `${path}.${k}` : k); return o; }
  return v;
}
function checkOverrides(over, where) {
  if (!isObj(over)) throw new Error(`rasm: ${where} must be an object of look fields, like { plate: '#0b1020' }. Fields: ${LOOK_KEYS.join(', ')}.`);
  for (const k of Object.keys(over)) if (!LOOK_KEYS.includes(k)) throw new Error(`rasm: ${where} has an unknown field "${k}". Fields: ${LOOK_KEYS.join(', ')} (plus extends, light, dark at the top).`);
  if (over.tones !== undefined) {
    if (!isObj(over.tones)) throw new Error(`rasm: ${where}.tones must be an object like { contour: { color: '#9fb4ff', width: 1.4 } }.`);
    for (const [k, v] of Object.entries(over.tones)) {
      if (!TONE_NAMES.includes(k)) throw new Error(`rasm: ${where}.tones has an unknown tone "${k}". Tones: ${TONE_NAMES.join(', ')}.`);
      if (!isObj(v)) throw new Error(`rasm: ${where}.tones.${k} must be an object like { color: '#9fb4ff', width: 1.4, alpha: 1 }, got ${JSON.stringify(v)}.`);
    }
  }
}

// After merging: every field that must be a colour is one, and the numbers the shaders read are numbers.
function checkLook(look) {
  const colour = (c, path, optional) => {
    if (optional && (c === null || c === undefined)) return;
    if (!(Array.isArray(c) && c.length === 3 && c.every((v) => Number.isFinite(v) && v >= 0 && v <= 1))) {
      throw new Error(`rasm: style field ${path} must be a colour: '#rrggbb', or [r, g, b] with three numbers from 0 to 1. Got ${JSON.stringify(c)}.`);
    }
  };
  const ramp = (r, path, optional) => {
    if (optional && (r === null || r === undefined)) return;
    if (!Array.isArray(r) || r.length !== 3) throw new Error(`rasm: style field ${path} must be three colours [lit, mid, shade]. Got ${JSON.stringify(r)}.`);
    r.forEach((c, i) => colour(c, `${path}[${i}]`));
  };
  colour(look.plate, 'plate');
  for (const name of TONE_NAMES) {
    const tn = look.tones?.[name];
    if (!isObj(tn)) throw new Error(`rasm: style field tones.${name} is missing. Every style needs the tones ${TONE_NAMES.join(', ')}; start from one with { extends: 'spot' }.`);
    colour(tn.color, `tones.${name}.color`);
    for (const key of ['width', 'alpha']) if (tn[key] !== undefined && !(Number.isFinite(tn[key]) && tn[key] >= 0)) throw new Error(`rasm: style field tones.${name}.${key} must be a number (width in CSS px, alpha 0..1). Got ${JSON.stringify(tn[key])}.`);
  }
  if (!isObj(look.fill)) throw new Error('rasm: style field fill must be { shade: false } or { shade: true, ramp: [lit, mid, shade] }.');
  if (look.fill.shade) ramp(look.fill.ramp, 'fill.ramp');
  if (!isObj(look.hero) || !isObj(look.hero.glow)) throw new Error("rasm: style field hero must be an object with a glow, like { fill: '#f5821f', ramp: null, line: 'ink', glow: { strength: 0, radius: 0, add: false } }.");
  colour(look.hero.fill, 'hero.fill', true);
  ramp(look.hero.ramp, 'hero.ramp', true);
  colour(look.hero.hatch, 'hero.hatch', true);
  colour(look.inkFill, 'inkFill', true);
  if (look.hidden) colour(look.hidden.color, 'hidden.color');
  if (look.pattern) colour(look.pattern.ink, 'pattern.ink');
  if (look.dots) { colour(look.dots.ink, 'dots.ink'); colour(look.dots.accent, 'dots.accent'); }
  if (!isObj(look.stage)) throw new Error('rasm: style field stage must be an object like { grid: 0.8, footprint: [6, 5] }.');
  if (look.stage.footprintTone !== undefined && !TONE_NAMES.includes(look.stage.footprintTone)) throw new Error(`rasm: style field stage.footprintTone is "${look.stage.footprintTone}", which is not a tone. Tones: ${TONE_NAMES.join(', ')}.`);
}

/**
 * @param {string|object} style  a name from STYLES, or { extends: name, ...overrides, light: {...}, dark: {...} }
 * @param {'light'|'dark'} theme
 * @param {string|number[]} accent
 * @returns {object} the look, with every colour as [r, g, b] in 0..1
 */
export function resolveLook(style = 'ink', theme = 'light', accent = DEFAULT_ACCENT) {
  if (theme !== 'light' && theme !== 'dark') throw new Error(`rasm: theme must be 'light' or 'dark' to resolve a look, got ${JSON.stringify(theme)}. ('auto' is turned into one of the two by the figure.)`);
  if (typeof style !== 'string' && !isObj(style)) throw new Error(`rasm: style must be a name (${STYLE_NAMES.join(', ')}) or an object like { extends: 'spot', plate: '#0b1020' }, got ${JSON.stringify(style)}.`);
  const A = hex(accent);
  const name = typeof style === 'string' ? style : style.extends ?? 'ink';
  const make = typeof name === 'string' && Object.hasOwn(STYLES, name) ? STYLES[name] : null;
  if (!make) throw new Error(`rasm: there is no style "${name}". Styles: ${STYLE_NAMES.join(', ')}. For your own, pass an object: { extends: 'spot', plate: '#0b1020' }.`);
  let look = make(theme, A);
  if (isObj(style)) {
    const { extends: _e, light, dark, ...over } = style;
    checkOverrides(over, 'a custom style');
    look = merge(look, over);
    const themed = theme === 'dark' ? dark : light;
    if (themed !== undefined) { checkOverrides(themed, `a custom style's "${theme}" block`); look = merge(look, themed); }
  }
  look = colours(merge({
    plateAlpha: 1, hidden: null, pattern: null, grain: 0, vignette: 0, dots: null, sketch: null,
    stage: { grid: 0.8, footprint: [6, 5] },
  }, look), '', '');
  checkLook(look);
  if (!TONE_NAMES.includes(look.hero.line)) throw new Error(`rasm: style field hero.line is "${look.hero.line}", which is not a tone. Tones: ${TONE_NAMES.join(', ')}.`);
  if (look.pattern && !PATTERN_TYPES.includes(look.pattern.type)) throw new Error(`rasm: style field pattern.type is "${look.pattern.type}". Pattern types: ${PATTERN_TYPES.join(', ')}.`);
  look.name = name; look.theme = theme; look.accent = A;
  return look;
}
