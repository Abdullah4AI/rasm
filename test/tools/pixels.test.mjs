// pixels.mjs on synthetic images whose answers are known by construction.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { measure, diffCount, colourDistance, inkOutside, rgbToHsv, PIXEL } from '../../skills/rasm/scripts/lib/pixels.mjs';
import { mulberry32, int } from './prng.mjs';

const PLATE = '#f7f7f8', ACCENT = '#f5821f';
const rgb = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
function image(width, height, hex = PLATE) {
  const [r, g, b] = rgb(hex);
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255; }
  return { width, height, data };
}
function fill(img, x0, y0, w, h, hex) {
  const [r, g, b] = rgb(hex);
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const o = (y * img.width + x) * 4; img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; }
  return img;
}

test('an empty plate measures as nothing', () => {
  const m = measure(image(120, 80), PLATE, ACCENT);
  assert.deepEqual(m, { ink: 0, contrast: 0, lines: 0, drawn: 0, readable: 0, accent: 0, accentShare: 0, box: null, edge: { top: 0, right: 0, bottom: 0, left: 0, total: 0 } });
});

test('a dark rectangle: ink is its share of the image, the box is its outline, contrast is its tone', () => {
  const img = fill(image(200, 100), 30, 20, 50, 40, '#101012');
  const m = measure(img, PLATE, ACCENT);
  assert.equal(m.ink, (50 * 40) / (200 * 100));
  assert.deepEqual(m.box, [30, 20, 79, 59]);
  assert.equal(m.accent, 0);
  assert.equal(m.drawn, 2000); assert.equal(m.readable, 2000);
  assert.ok(m.contrast > 0.88 && m.contrast < 0.92, `contrast ${m.contrast}`);     // (247 - 16) / 255
  assert.equal(m.lines, m.contrast);
  assert.equal(m.edge.total, 0);
});

test('ink share equals area share for any rectangle (seeded property)', () => {
  const rnd = mulberry32(4242);
  for (let i = 0; i < 80; i++) {
    const W = int(rnd, 1, 90), H = int(rnd, 1, 70);
    const w = int(rnd, 1, W), h = int(rnd, 1, H), x = int(rnd, 0, W - w), y = int(rnd, 0, H - h);
    const m = measure(fill(image(W, H), x, y, w, h, '#202024'), PLATE, ACCENT);
    assert.equal(m.ink, (w * h) / (W * H));
    assert.deepEqual(m.box, [x, y, x + w - 1, y + h - 1]);
    assert.equal(m.drawn, w * h);
  }
});

test('pixels that differ less than the ink threshold are not drawing', () => {
  const near = `#${(247 - PIXEL.ink).toString(16)}${(247 - PIXEL.ink).toString(16)}${(248 - PIXEL.ink).toString(16)}`;
  assert.equal(measure(fill(image(60, 60), 5, 5, 30, 30, near), PLATE, ACCENT).ink, 0);
  const past = `#${(246 - PIXEL.ink).toString(16)}${(246 - PIXEL.ink).toString(16)}${(247 - PIXEL.ink).toString(16)}`;
  assert.equal(measure(fill(image(60, 60), 5, 5, 30, 30, past), PLATE, ACCENT).ink, 900 / 3600);
});

test('a guide-tone line is drawn but not readable; a contour line is both', () => {
  const guide = measure(fill(image(300, 200), 10, 50, 280, 3, '#d5d5da'), PLATE, ACCENT);
  assert.equal(guide.drawn, 840); assert.equal(guide.readable, 0);
  assert.ok(guide.lines < 0.2, `guide tone reads as ${guide.lines}`);
  const contour = measure(fill(image(300, 200), 10, 50, 280, 3, '#4b4b53'), PLATE, ACCENT);
  assert.equal(contour.readable, 840);
  assert.ok(contour.lines > 0.6);
});

test('contrast needs a real amount of drawing: a few stray pixels do not count', () => {
  const few = measure(fill(image(100, 100), 0, 0, 11, 1, '#000000'), PLATE, ACCENT);      // 11 px, the floor is 12
  assert.equal(few.contrast, 0);
  const enough = measure(fill(image(100, 100), 0, 0, 12, 1, '#000000'), PLATE, ACCENT);
  assert.ok(enough.contrast > 0.9);
  const big = measure(fill(image(1000, 600), 0, 0, 599, 1, '#000000'), PLATE, ACCENT);    // 0.1% of 600 000 is 600
  assert.equal(big.contrast, 0);
  assert.ok(measure(fill(image(1000, 600), 0, 0, 600, 1, '#000000'), PLATE, ACCENT).contrast > 0.9);
});

test('accent pixels are counted, and a bright hero cannot stand in for faint lines', () => {
  const img = fill(fill(image(300, 200), 20, 20, 60, 40, ACCENT), 10, 150, 280, 2, '#d5d5da');
  const m = measure(img, PLATE, ACCENT);
  assert.equal(m.accent, 2400);
  assert.equal(m.accentShare, 2400 / 60000);
  assert.ok(m.contrast > 0.3, 'the hero counts towards overall contrast');
  assert.ok(m.lines < 0.2, `the lines alone are faint (${m.lines})`);
  assert.equal(m.drawn, 560, 'accent pixels are not line pixels');
});

test('a glow (a pale tint of the accent) is neither accent nor line', () => {
  const m = measure(fill(image(200, 100), 40, 20, 60, 40, '#f4c9a3'), PLATE, ACCENT);
  assert.equal(m.accent, 0, 'too pale to be the accent itself');
  assert.equal(m.drawn, 0, 'but tinted, so not a neutral line either');
  assert.equal(m.lines, 0);
  assert.equal(m.ink, 2400 / 20000, 'it still counts as something on the plate');
});

test('other hues and a grey accent never count as accent', () => {
  assert.equal(measure(fill(image(100, 100), 10, 10, 30, 30, '#2f6bff'), PLATE, ACCENT).accent, 0);
  assert.equal(measure(fill(image(100, 100), 10, 10, 30, 30, '#808080'), PLATE, '#808080').accent, 0);
  assert.equal(measure(fill(image(100, 100), 10, 10, 30, 30, '#2f6bff'), PLATE, '#2f6bff').accent, 900);
});

test('drawing on the border ring is reported per side', () => {
  const img = fill(fill(image(100, 60), 0, 10, 2, 20, '#000000'), 40, 58, 30, 2, '#000000');
  const m = measure(img, PLATE, ACCENT);
  assert.deepEqual(m.edge, { top: 0, right: 0, bottom: 60, left: 40, total: 100 });
  const corner = measure(fill(image(50, 50), 0, 0, 2, 2, '#000000'), PLATE, ACCENT);
  assert.deepEqual(corner.edge, { top: 4, right: 0, bottom: 0, left: 4, total: 4 });
});

test('inkOutside counts only what lies outside the rectangle, and says which side', () => {
  const img = fill(fill(image(100, 100), 40, 40, 20, 20, '#000000'), 45, 2, 10, 5, '#000000');
  const o = inkOutside(img, PLATE, [10, 10, 90, 90]);
  assert.equal(o.count, 50); assert.equal(o.side, 'top'); assert.deepEqual(o.box, [45, 2, 54, 6]);
  assert.deepEqual(inkOutside(fill(image(100, 100), 40, 40, 20, 20, '#000000'), PLATE, [10, 10, 90, 90]), { count: 0, side: null, box: null });
  const right = inkOutside(fill(image(100, 100), 88, 30, 6, 10, '#000000'), PLATE, [10, 10, 90, 90]);
  assert.equal(right.count, 40); assert.equal(right.side, 'right');          // columns 90..93 are outside
  const faint = inkOutside(fill(image(100, 100), 0, 0, 100, 5, '#d5d5da'), PLATE, [10, 10, 90, 90]);
  assert.equal(faint.count, 0, 'guide-tone marks are not strong drawing');
});

test('diffCount: tolerance, identity and mismatched sizes', () => {
  const a = image(40, 30), b = image(40, 30);
  assert.equal(diffCount(a, b), 0);
  b.data[0] += 5;
  assert.equal(diffCount(a, b), 1);
  assert.equal(diffCount(a, b, 5), 0);
  assert.equal(diffCount(a, b, 4), 1);
  fill(b, 10, 10, 5, 5, '#000000');
  assert.equal(diffCount(a, b, 16), 25);
  assert.equal(diffCount(a, image(41, 30)), 41 * 30);
  const rnd = mulberry32(5);
  for (let i = 0; i < 20; i++) {             // symmetric
    const p = image(20, 20), q = image(20, 20);
    for (let j = 0; j < 30; j++) q.data[int(rnd, 0, q.data.length - 1)] = int(rnd, 0, 255);
    assert.equal(diffCount(p, q, 3), diffCount(q, p, 3));
  }
});

test('colour helpers', () => {
  assert.deepEqual(rgbToHsv(255, 0, 0), [0, 1, 1]);
  assert.deepEqual(rgbToHsv(0, 0, 255), [240, 1, 1]);
  assert.deepEqual(rgbToHsv(128, 128, 128).slice(0, 2), [0, 0]);
  assert.equal(colourDistance('#101012', '#16161a'), 8);
  assert.equal(colourDistance('#000000', '#ffffff'), 255);
  assert.throws(() => measure(image(2, 2), 'red', ACCENT), /not a #rrggbb colour/);
});
