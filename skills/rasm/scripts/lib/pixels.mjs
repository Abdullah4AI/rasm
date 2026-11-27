// Pixel measurements on decoded screenshots. Pure functions: easy to test, impossible for a figure to influence.

const hex = (h) => { const s = h.replace('#', ''); return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)]; };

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
 * @returns {{ ink:number, contrast:number, accent:number, accentShare:number, box:number[]|null }}
 *   ink       share of pixels that differ visibly from the plate (0..1)
 *   contrast  strongest tone step away from the plate, as a 0..1 luminance difference (99.9th percentile)
 *   accent    number of pixels in the accent hue
 *   box       bounding box [x0, y0, x1, y1] of the pixels that differ strongly from the plate
 */
export function measure(img, plateHex, accentHex) {
  const [pr, pg, pb] = hex(plateHex);
  const [ar, ag, ab] = hex(accentHex);
  const [ah, as] = rgbToHsv(ar, ag, ab);
  const plateL = 0.2126 * pr + 0.7152 * pg + 0.0722 * pb;
  const n = img.width * img.height;
  const hist = new Uint32Array(256);
  let ink = 0, accent = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const d = img.data;
  for (let i = 0, p = 0; p < n; i += 4, p++) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const diff = Math.max(Math.abs(r - pr), Math.abs(g - pg), Math.abs(b - pb));
    if (diff > 22) ink++;
    const dl = Math.min(255, Math.round(Math.abs(0.2126 * r + 0.7152 * g + 0.0722 * b - plateL)));
    hist[dl]++;
    if (diff > 60) { const x = p % img.width, y = (p / img.width) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (as > 0.25) {
      const [h, s, v] = rgbToHsv(r, g, b);
      let dh = Math.abs(h - ah); if (dh > 180) dh = 360 - dh;
      if (dh < 16 && s > 0.45 && v > 0.35) accent++;
    }
  }
  let acc = 0, contrast = 0;
  const cut = Math.max(12, n * 0.001);
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= cut) { contrast = v / 255; break; } }
  return { ink: ink / n, contrast, accent, accentShare: accent / n, box: x0 === Infinity ? null : [x0, y0, x1, y1] };
}

/** Number of pixels whose colour differs by more than `tol` (0..255) in any channel. */
export function diffCount(a, b, tol = 0) {
  if (a.width !== b.width || a.height !== b.height) return a.width * a.height;
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (Math.abs(a.data[i] - b.data[i]) > tol || Math.abs(a.data[i + 1] - b.data[i + 1]) > tol || Math.abs(a.data[i + 2] - b.data[i + 2]) > tol) n++;
  }
  return n;
}
