// Styles. A style is data: given a theme ('light' | 'dark') and one accent colour it returns a "look",
// a plain object of colours and numbers that the renderer and the materials read. The model, the motion and the
// interaction never change with the style, so one figure can be shown in every style.
//
// To add a style: add a function to STYLES, or pass an object as `style` in a figure:
//   style: { extends: 'spot', plate: '#0b1020', tones: { contour: { color: '#9fb4ff' } } }
//
// Look fields
//   plate                    background colour, also the default face fill (faces hide what is behind them)
//   tones.{contour,crease,detail,guide,accent,ink}   { color, alpha, width }  width in CSS px
//     contour  the outline of a solid as seen        crease  inner edges
//     detail   quiet marks drawn on surfaces         guide   floor grid, footprints, helper lines
//     accent   lines of the hero part                ink     lines on top of a filled accent part
//   hidden                   null, or { alpha, dash, gap, color } to draw hidden lines (x-ray)
//   fill                     { shade:false } faces take the plate colour; or { shade:true, ramp:[lit, mid, dark], steps:[a, b] }
//   hero                     { fill: colour | null, ramp: [lit, mid, dark] | null, line: tone name, width: scale, glow: { strength, radius, add } }
//   pattern                  null, or { type, ink, alpha, cell, density } printed on walls
//   grain, vignette          0..1
//   dots                     null, or { cell, min, max, gamma, ink, accent } to present as a dot matrix
//   sketch                   null, or { amp, press, passes } for hand-drawn lines
//   stage                    { grid: 0..1 strength, footprint: [dash, gap] }

export const hex = (h) => {
  if (Array.isArray(h)) return h.slice(0, 3);
  let s = String(h).trim().replace(/^#/, '');
  if (s.length === 3) s = s.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(s)) throw new Error(`rasm: "${h}" is not a colour. Use #rgb or #rrggbb.`);
  return [parseInt(s.slice(0, 2), 16) / 255, parseInt(s.slice(2, 4), 16) / 255, parseInt(s.slice(4, 6), 16) / 255];
};
export const toHex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
export const mix = (a, b, t) => { const A = hex(a), B = hex(b); return [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t]; };
export const luma = (c) => { const C = hex(c); return 0.2126 * C[0] + 0.7152 * C[1] + 0.0722 * C[2]; };

const WHITE = [1, 1, 1], BLACK = [0, 0, 0];
const tone = (color, width = 1.25, alpha = 1) => ({ color, width, alpha });

/** Ink that reads on top of the accent colour: near-black on light accents, near-white on dark ones. */
const onAccent = (A) => (luma(A) > 0.42 ? '#17130f' : '#f6f4f1');

export const STYLES = {
  // 1. ink: pure line art. No colour; the hero is the darkest (or lightest) and heaviest line.
  ink(theme, A) {
    const d = theme === 'dark';
    return {
      plate: d ? '#101012' : '#f7f7f8',
      tones: {
        contour: tone(d ? '#b9bcc4' : '#4b4b53', 1.35),
        crease: tone(d ? '#7f828a' : '#85858e', 1.1),
        detail: tone(d ? '#5a5c63' : '#a9a9b1', 1),
        guide: tone(d ? '#34353a' : '#d5d5da', 1),
        accent: tone(d ? '#ffffff' : '#0c0c0f', 2.1),
        ink: tone(d ? '#ffffff' : '#0c0c0f', 1.6),
      },
      fill: { shade: false },
      hero: { fill: null, ramp: null, line: 'accent', glow: { strength: 0, radius: 0, add: d } },
      stage: { grid: 0.8, footprint: [6, 5] },
    };
  },

  // 2. spot: quiet grey lines and one solid part in the accent colour, with a soft glow.
  spot(theme, A) {
    const d = theme === 'dark';
    return {
      plate: d ? '#111113' : '#f7f7f8',
      tones: {
        contour: tone(d ? '#a9acb4' : '#5d5d66', 1.3),
        crease: tone(d ? '#72757d' : '#8e8e97', 1.1),
        detail: tone(d ? '#55575e' : '#adadb5', 1),
        guide: tone(d ? '#313237' : '#d6d6db', 1),
        accent: tone(mix(A, d ? WHITE : BLACK, 0.12), 1.5),
        ink: tone(onAccent(A), 1.3),
      },
      fill: { shade: false },
      hero: { fill: A, ramp: [mix(A, WHITE, 0.14), A, mix(A, BLACK, 0.16)], line: 'ink', glow: { strength: d ? 0.95 : 0.3, radius: d ? 30 : 24, add: d } },
      stage: { grid: 0.8, footprint: [6, 5] },
    };
  },

  // 3. bits: a dark grained plate, walls printed with binary digits on one side and data cells on the other,
  //    the hero in the accent colour with a bloom. Dark first.
  bits(theme, A) {
    const d = theme === 'dark';
    return {
      plate: d ? '#0f0f10' : '#efede8',
      tones: {
        contour: tone(d ? '#b2b4bb' : '#3f3f45', 1.15),
        crease: tone(d ? '#878990' : '#6d6d75', 1.05),
        detail: tone(d ? '#63656c' : '#96969d', 1),
        guide: tone(d ? '#2d2e32' : '#cfcdc7', 1),
        accent: tone(mix(A, d ? WHITE : BLACK, 0.1), 1.4),
        ink: tone(onAccent(A), 1.2),
      },
      fill: { shade: false },
      hero: { fill: A, ramp: [mix(A, WHITE, 0.16), A, mix(A, BLACK, 0.2)], line: 'ink', glow: { strength: d ? 1.15 : 0.34, radius: d ? 34 : 26, add: d } },
      pattern: { type: 'bits', ink: d ? '#8b8d94' : '#77777e', alpha: 0.95, cell: 0.014, density: 0.86 },
      grain: d ? 0.05 : 0.03,
      vignette: d ? 0.22 : 0,
      stage: { grid: 1, footprint: [7, 5] },
    };
  },

  // 4. duo: two-tone. Lines plus faces in two neutral tones, tops light and sides darker.
  duo(theme, A) {
    const d = theme === 'dark';
    return {
      plate: d ? '#121214' : '#f4f4f6',
      tones: {
        contour: tone(d ? '#d5d8df' : '#26262c', 1.5),
        crease: tone(d ? '#a4a7af' : '#4a4a52', 1.2),
        detail: tone(d ? '#7b7e86' : '#7d7d86', 1),
        guide: tone(d ? '#34353a' : '#d3d3d9', 1),
        accent: tone(d ? '#ffffff' : '#141418', 1.6),
        ink: tone(onAccent(A), 1.4),
      },
      fill: { shade: true, ramp: d ? ['#2f3036', '#232429', '#18191c'] : ['#ffffff', '#e9e9ee', '#d6d6dd'], steps: [0.6, 0.02] },
      hero: { fill: A, ramp: [mix(A, WHITE, 0.22), A, mix(A, BLACK, 0.2)], line: 'ink', glow: { strength: 0, radius: 0, add: d } },
      stage: { grid: 0.7, footprint: [6, 5] },
    };
  },

  // 5. tint: duotone. Everything in tints and shades of the accent colour.
  tint(theme, A) {
    const d = theme === 'dark';
    const line = d ? mix(A, WHITE, 0.72) : mix(A, BLACK, 0.62);
    return {
      plate: d ? mix(A, '#0a0a0c', 0.9) : mix(A, WHITE, 0.92),
      tones: {
        contour: tone(line, 1.5),
        crease: tone(mix(line, d ? BLACK : WHITE, 0.25), 1.2),
        detail: tone(mix(line, d ? BLACK : WHITE, 0.45), 1),
        guide: tone(d ? mix(A, '#0a0a0c', 0.74) : mix(A, WHITE, 0.78), 1),
        accent: tone(line, 1.7),
        ink: tone(onAccent(A), 1.4),
      },
      fill: {
        shade: true,
        ramp: d ? [mix(A, '#0a0a0c', 0.62), mix(A, '#0a0a0c', 0.74), mix(A, '#0a0a0c', 0.84)] : [mix(A, WHITE, 0.86), mix(A, WHITE, 0.7), mix(A, WHITE, 0.52)],
        steps: [0.6, 0.02],
      },
      hero: { fill: A, ramp: [mix(A, WHITE, 0.2), A, mix(A, BLACK, 0.22)], line: 'ink', glow: { strength: 0, radius: 0, add: d } },
      stage: { grid: 0.7, footprint: [6, 5] },
    };
  },

  // 6. block: solid faces in three tones and thin seams in the plate colour, like cut paper.
  block(theme, A) {
    const d = theme === 'dark';
    const plate = d ? '#15161a' : '#eceef2';
    return {
      plate,
      tones: {
        contour: tone(plate, 1.6),
        crease: tone(plate, 1.6),
        detail: tone(d ? '#585b64' : '#8d909a', 1.1),
        guide: tone(d ? '#2b2d33' : '#d6d9df', 1),
        accent: tone(plate, 1.6),
        ink: tone(plate, 1.6),
      },
      fill: { shade: true, ramp: d ? ['#5d616c', '#3f424b', '#2a2c33'] : ['#ffffff', '#cfd3db', '#a9aeb9'], steps: [0.6, 0.02] },
      hero: { fill: A, ramp: [mix(A, WHITE, 0.28), A, mix(A, BLACK, 0.26)], line: 'ink', glow: { strength: 0, radius: 0, add: d } },
      stage: { grid: 0.6, footprint: [6, 5] },
    };
  },

  // 7. xray: hidden edges show as dashed lines, like a technical drawing.
  xray(theme, A) {
    const d = theme === 'dark';
    return {
      plate: d ? '#0c1524' : '#f6f8fb',
      tones: {
        contour: tone(d ? '#cfe0ff' : '#1d2b45', 1.4),
        crease: tone(d ? '#8fa9d6' : '#4c5d7d', 1.1),
        detail: tone(d ? '#5f7aa8' : '#8493ad', 1),
        guide: tone(d ? '#1f3050' : '#d5dce8', 1),
        accent: tone(A, 1.9),
        ink: tone(A, 1.5),
      },
      hidden: { alpha: 0.6, dash: 3.5, gap: 3.5, color: d ? '#5f7aa8' : '#8493ad' },
      fill: { shade: false },
      hero: { fill: mix(d ? '#0c1524' : '#f6f8fb', A, 0.2), ramp: null, line: 'accent', glow: { strength: 0, radius: 0, add: d } },
      stage: { grid: 0.9, footprint: [6, 5] },
    };
  },

  // 8. dots: the same drawing as a dot matrix. Tone becomes dot size; the hero's dots take the accent colour.
  dots(theme, A) {
    const d = theme === 'dark';
    const plate = d ? '#0e0e10' : '#f5f5f6';
    const far = d ? WHITE : BLACK;
    return {
      plate,
      tones: {
        contour: tone(mix(plate, far, 0.95), 2.2),
        crease: tone(mix(plate, far, 0.6), 1.8),
        detail: tone(mix(plate, far, 0.4), 1.6),
        guide: tone(mix(plate, far, 0.1), 1.4),
        accent: tone(mix(plate, far, 1), 2.4),
        ink: tone(mix(plate, far, 1), 2.2),
      },
      fill: { shade: true, ramp: [plate, mix(plate, far, 0.07), mix(plate, far, 0.2)], steps: [0.6, 0.02] },
      hero: { fill: mix(plate, far, 0.5), ramp: [mix(plate, far, 0.34), mix(plate, far, 0.5), mix(plate, far, 0.66)], line: 'ink', glow: { strength: 0, radius: 3, add: d } },
      dots: { cell: 6, min: 0.07, max: 0.47, gamma: 0.7, ink: d ? '#c9ccd3' : '#2a2a30', accent: A },
      stage: { grid: 0, footprint: null },
    };
  },

  // 9. sketch: drawn by hand in pencil. Wobbly double strokes, hatching for shade, the hero in a coloured pencil.
  sketch(theme, A) {
    const d = theme === 'dark';
    const lead = d ? '#d9d9de' : '#2c2c31';
    return {
      plate: d ? '#19191b' : '#f3f0e9',
      tones: {
        contour: tone(lead, 1.5, 0.92),
        crease: tone(lead, 1.2, 0.72),
        detail: tone(lead, 1, 0.5),
        guide: tone(lead, 1, 0.16),
        accent: tone(d ? mix(A, WHITE, 0.15) : mix(A, BLACK, 0.08), 2, 0.95),
        ink: tone(lead, 1.4, 0.9),
      },
      fill: { shade: true, ramp: [d ? '#19191b' : '#f3f0e9', d ? '#19191b' : '#f3f0e9', d ? '#19191b' : '#f3f0e9'], steps: [0.6, 0.02] },
      hero: { fill: null, ramp: null, line: 'accent', glow: { strength: 0, radius: 0, add: d }, hatch: d ? mix(A, WHITE, 0.15) : mix(A, BLACK, 0.08) },
      pattern: { type: 'hatch', ink: lead, alpha: d ? 0.42 : 0.5, cell: 0.014, density: 1, spacing: 5.5 },
      sketch: { amp: 0.55, press: 0.8, passes: 2 },
      grain: 0.035,
      stage: { grid: 0.5, footprint: [6, 5] },
    };
  },
};

export const STYLE_NAMES = Object.keys(STYLES);
export const DEFAULT_ACCENT = '#f5821f';

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function merge(base, over) {
  if (!isObj(over)) return over === undefined ? base : over;
  const out = isObj(base) ? { ...base } : {};
  for (const [k, v] of Object.entries(over)) out[k] = isObj(v) && isObj(out[k]) ? merge(out[k], v) : v;
  return out;
}
function colours(v) {
  if (typeof v === 'string' && v[0] === '#') return hex(v);
  if (Array.isArray(v)) return v.map(colours);
  if (isObj(v)) { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = colours(x); return o; }
  return v;
}

/**
 * @param {string|object} style  a name from STYLES, or { extends: name, ...overrides }
 * @param {'light'|'dark'} theme
 * @param {string|number[]} accent
 * @returns {object} the look, with every colour as [r, g, b] in 0..1
 */
export function resolveLook(style = 'ink', theme = 'light', accent = DEFAULT_ACCENT) {
  const A = hex(accent);
  const name = typeof style === 'string' ? style : style.extends || 'ink';
  const make = STYLES[name];
  if (!make) throw new Error(`rasm: there is no style "${name}". Styles: ${STYLE_NAMES.join(', ')}.`);
  let look = make(theme, A);
  if (isObj(style)) {
    const { extends: _e, light, dark, ...over } = style;
    look = merge(look, over);
    look = merge(look, theme === 'dark' ? dark : light);
  }
  look = colours(merge({
    plateAlpha: 1, hidden: null, pattern: null, grain: 0, vignette: 0, dots: null, sketch: null,
    stage: { grid: 0.8, footprint: [6, 5] },
  }, look));
  look.name = name; look.theme = theme; look.accent = A;
  return look;
}
