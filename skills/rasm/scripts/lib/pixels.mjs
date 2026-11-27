// Pixel measurements on decoded screenshots. Pure functions: easy to test, impossible for a figure to influence.

/** The thresholds used below, in one place so a report can quote them. All are 0..255 channel steps unless noted. */
export const PIXEL = {
  ink: 22,            // a pixel "is drawn" when any channel differs from the plate by more than this
  strong: 60,         // ... and "strongly drawn" (used for the bounding box and the frame-edge test) by more than this
  accentHue: 16,      // degrees either side of the accent hue
  accentSat: 0.45,    // least saturation and value for a pixel to count as accent-coloured
  accentVal: 0.35,
  tintHue: 25,        // a pixel within this many degrees of the accent hue ...
  tintSat: 0.2,       // ... and at least this saturated is "tinted by the accent" (a hero's glow): not a neutral line
  readable: 0.2,      // a line pixel is readable when its tone is this far (0..1) from the plate
  contrastShare: 0.001, // the contrast is the tone step reached by this share of the pixels (at least 12 pixels)
  edgeRing: 2,        // width in pixels of the border ring tested for drawing that runs off the frame
};

const hex = (h) => {
  const s = String(h).replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(s)) throw new Error(`pixels: "${h}" is not a #rrggbb colour.`);
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
};

export function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6; else if (max === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max, max];
}

/**
 * @param {{width:number,height:number,data:Uint8Array}} img
 * @param {string} plateHex   background colour of the look
 * @param {string} accentHex  the figure's accent colour
 * @returns {{ ink:number, contrast:number, lines:number, drawn:number, readable:number, accent:number, accentShare:number, box:number[]|null, edge:{top:number,right:number,bottom:number,left:number,total:number} }}
 *   ink       share of pixels that differ visibly from the plate (0..1)
 *   contrast  strongest tone step away from the plate, as a 0..1 luminance difference
 *   lines     the same, counting only pixels that are not tinted by the accent. In styles that keep the accent for the
 *             hero it answers "can the lines be read", so a bright hero or its glow cannot hide faint lines.
 *   drawn     number of pixels that differ visibly from the plate and are not tinted by the accent
 *   readable  how many of those are at least PIXEL.readable away from the plate in tone
 *   accent    number of pixels in the accent hue (0 when the accent itself is a grey)
 *   box       bounding box [x0, y0, x1, y1] of the pixels that differ strongly from the plate
 *   edge      strongly drawn pixels inside the border ring of the image, per side: drawing that runs off the frame
 */
export function measure(img, plateHex, accentHex) {
  const [pr, pg, pb] = hex(plateHex);
  const [ar, ag, ab] = hex(accentHex);
  const [ah, as] = rgbToHsv(ar, ag, ab);
  const coloured = as > 0.25;
  const plateL = 0.2126 * pr + 0.7152 * pg + 0.0722 * pb;
  const W = img.width, H = img.height, n = W * H;
  const hist = new Uint32Array(256), histLines = new Uint32Array(256);
  const ring = PIXEL.edgeRing;
  const edge = { top: 0, right: 0, bottom: 0, left: 0, total: 0 };
  const readableAt = PIXEL.readable * 255;
  let ink = 0, accent = 0, drawn = 0, readable = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const d = img.data;
  for (let i = 0, p = 0; p < n; i += 4, p++) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const diff = Math.max(Math.abs(r - pr), Math.abs(g - pg), Math.abs(b - pb));
    if (diff > PIXEL.ink) ink++;
    let tinted = false;
    if (coloured && diff > PIXEL.ink) {
      const [h, s, v] = rgbToHsv(r, g, b);
      let dh = Math.abs(h - ah); if (dh > 180) dh = 360 - dh;
      if (dh < PIXEL.accentHue && s > PIXEL.accentSat && v > PIXEL.accentVal) accent++;
      tinted = dh < PIXEL.tintHue && s > PIXEL.tintSat;
    }
    const tone = Math.min(255, Math.round(Math.abs(0.2126 * r + 0.7152 * g + 0.0722 * b - plateL)));
    hist[tone]++;
    if (!tinted) {
      histLines[tone]++;
      if (diff > PIXEL.ink) { drawn++; if (tone >= readableAt) readable++; }
    }
    if (diff > PIXEL.strong) {
      const x = p % W, y = (p / W) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      const t = y < ring, bt = y >= H - ring, l = x < ring, rt = x >= W - ring;
      if (t) edge.top++; if (bt) edge.bottom++; if (l) edge.left++; if (rt) edge.right++;
      if (t || bt || l || rt) edge.total++;
    }
  }
  const cut = Math.max(12, n * PIXEL.contrastShare);
  const top = (h) => { let acc = 0; for (let v = 255; v >= 0; v--) { acc += h[v]; if (acc >= cut) return v / 255; } return 0; };
  return { ink: ink / n, contrast: top(hist), lines: top(histLines), drawn, readable, accent, accentShare: accent / n, box: x0 === Infinity ? null : [x0, y0, x1, y1], edge };
}

/** Number of pixels whose colour differs by more than `tol` (0..255) in any channel. Images of different sizes differ everywhere. */
export function diffCount(a, b, tol = 0) {
  if (a.width !== b.width || a.height !== b.height) return Math.max(a.width * a.height, b.width * b.height);
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (Math.abs(a.data[i] - b.data[i]) > tol || Math.abs(a.data[i + 1] - b.data[i + 1]) > tol || Math.abs(a.data[i + 2] - b.data[i + 2]) > tol) n++;
  }
  return n;
}

/** Largest channel difference between two #rrggbb colours (0..255). */
export function colourDistance(aHex, bHex) {
  const a = hex(aHex), b = hex(bHex);
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

/**
 * Strongly drawn pixels outside the rectangle [x0, y0, x1, y1] (image pixels; x1 and y1 are exclusive).
 * @returns {{ count:number, side:'top'|'right'|'bottom'|'left'|null, box:number[]|null }} `side` is where most of them are
 */
export function inkOutside(img, plateHex, [x0, y0, x1, y1], tol = PIXEL.strong) {
  const [pr, pg, pb] = hex(plateHex);
  const W = img.width, H = img.height, d = img.data;
  const sides = { top: 0, right: 0, bottom: 0, left: 0 };
  let count = 0, bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (let y = 0; y < H; y++) {
    const rowIn = y >= y0 && y < y1;
    for (let x = 0; x < W; x++) {
      if (rowIn && x >= x0 && x < x1) { x = Math.max(x, Math.ceil(x1) - 1); continue; }
      const i = (y * W + x) * 4;
      if (Math.max(Math.abs(d[i] - pr), Math.abs(d[i + 1] - pg), Math.abs(d[i + 2] - pb)) <= tol) continue;
      count++;
      if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
      if (y < y0) sides.top++; else if (y >= y1) sides.bottom++; else if (x < x0) sides.left++; else sides.right++;
    }
  }
  const side = count ? Object.entries(sides).sort((a, b) => b[1] - a[1])[0][0] : null;
  return { count, side, box: count ? [bx0, by0, bx1, by1] : null };
}
