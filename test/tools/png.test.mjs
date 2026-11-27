// png.mjs: what goes in comes out. Property tests on seeded random images of every awkward size.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { decodePng, encodePng, blank, blit, shrink, label } from '../../skills/rasm/scripts/lib/png.mjs';
import { mulberry32, int } from './prng.mjs';

const SIZES = [[1, 1], [1, 2], [2, 1], [1, 257], [257, 1], [3, 5], [16, 16], [31, 7], [64, 48], [255, 3], [300, 2]];

function randomImage(rnd, width, height, mode) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i++) {
    data[i] = mode === 'flat' ? 200 : mode === 'runs' ? (rnd() < 0.9 && i >= 4 ? data[i - 4] : int(rnd, 0, 255)) : int(rnd, 0, 255);
  }
  return { width, height, data };
}

test('encode then decode returns the same pixels, for every size and kind of content', () => {
  const rnd = mulberry32(20261127);
  let cases = 0;
  for (const [w, h] of SIZES) for (const mode of ['noise', 'runs', 'flat']) {
    const img = randomImage(rnd, w, h, mode);
    const back = decodePng(encodePng(img));
    assert.equal(back.width, w); assert.equal(back.height, h);
    assert.deepEqual(back.data, img.data, `${w} x ${h} ${mode}`);
    cases++;
  }
  for (let i = 0; i < 60; i++) {                       // random sizes too
    const img = randomImage(rnd, int(rnd, 1, 40), int(rnd, 1, 40), 'noise');
    assert.deepEqual(decodePng(encodePng(img)).data, img.data);
    cases++;
  }
  assert.equal(cases, SIZES.length * 3 + 60);
});

test('encoding is deterministic and re-encoding a decoded image gives the same bytes', () => {
  const rnd = mulberry32(7);
  const img = randomImage(rnd, 37, 21, 'noise');
  const a = encodePng(img), b = encodePng(img);
  assert.ok(a.equals(b));
  assert.ok(encodePng(decodePng(a)).equals(a));
});

// An independent PNG writer for the decoder: any colour type, any filter per row (the browser's screenshots use them all).
const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (name, body) => { const out = Buffer.alloc(12 + body.length); out.writeUInt32BE(body.length, 0); out.write(name, 4, 'latin1'); body.copy(out, 8); out.writeUInt32BE(crc(out.subarray(4, 8 + body.length)), 8 + body.length); return out; };
const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
function writePng(width, height, channels, samples, filters, { split = 1 } = {}) {
  const type = { 1: 0, 2: 4, 3: 2, 4: 6 }[channels];
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const f = filters[y % filters.length];
    raw[y * (stride + 1)] = f;
    for (let x = 0; x < stride; x++) {
      const v = samples[y * stride + x];
      const a = x >= channels ? samples[y * stride + x - channels] : 0;
      const b = y > 0 ? samples[(y - 1) * stride + x] : 0;
      const c = y > 0 && x >= channels ? samples[(y - 1) * stride + x - channels] : 0;
      const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : paeth(a, b, c);
      raw[y * (stride + 1) + 1 + x] = (v - pred) & 255;
    }
  }
  const z = deflateSync(raw);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = type;
  const parts = [Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('tEXt', Buffer.from('Software\0test'))];
  const step = Math.ceil(z.length / split);
  for (let i = 0; i < z.length; i += step) parts.push(chunk('IDAT', z.subarray(i, i + step)));
  parts.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}
const toRgba = (width, height, channels, samples) => {
  const out = new Uint8Array(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    const s = p * channels, o = p * 4;
    if (channels === 4) out.set(samples.subarray(s, s + 4), o);
    else if (channels === 3) { out.set(samples.subarray(s, s + 3), o); out[o + 3] = 255; }
    else if (channels === 2) { out[o] = out[o + 1] = out[o + 2] = samples[s]; out[o + 3] = samples[s + 1]; }
    else { out[o] = out[o + 1] = out[o + 2] = samples[s]; out[o + 3] = 255; }
  }
  return out;
};

test('the decoder undoes every row filter, in every colour type, with the data split across chunks', () => {
  const rnd = mulberry32(99);
  for (const channels of [1, 2, 3, 4]) for (const filters of [[0], [1], [2], [3], [4], [4, 3, 2, 1, 0], [1, 4]]) for (const [w, h] of [[1, 1], [1, 6], [7, 1], [9, 8], [33, 5]]) {
    const samples = new Uint8Array(w * h * channels);
    for (let i = 0; i < samples.length; i++) samples[i] = int(rnd, 0, 255);
    const png = writePng(w, h, channels, samples, filters, { split: 1 + (w % 3) });
    const img = decodePng(png);
    assert.equal(img.width, w); assert.equal(img.height, h);
    assert.deepEqual(img.data, toRgba(w, h, channels, samples), `${channels} channels, filters ${filters}, ${w} x ${h}`);
  }
});

test('broken input is refused with a message, never decoded into garbage', () => {
  const good = encodePng(blank(8, 8, [1, 2, 3]));
  assert.throws(() => decodePng(Buffer.from('not a png at all')), /Not a PNG/);
  assert.throws(() => decodePng(good.subarray(0, 20)), /Truncated PNG/);
  assert.throws(() => decodePng(good.subarray(0, good.length - 12)), /Truncated PNG/);
  const sixteen = Buffer.from(good); sixteen[24] = 16;       // bit depth
  assert.throws(() => decodePng(sixteen), /Unsupported PNG \(bit depth 16/);
  const interlaced = Buffer.from(good); interlaced[28] = 1;
  assert.throws(() => decodePng(interlaced), /Unsupported PNG/);
  const tall = Buffer.from(good); tall.writeUInt32BE(900, 20);   // claims more rows than it holds
  assert.throws(() => decodePng(tall), /Broken PNG: \d+ bytes of pixel data/);
  assert.throws(() => encodePng({ width: 2, height: 2, data: new Uint8Array(15) }), /expected 16 bytes/);
  assert.throws(() => encodePng({ width: 0, height: 2, data: new Uint8Array(0) }), /at least 1/);
  assert.throws(() => encodePng({ width: 1.5, height: 2, data: new Uint8Array(12) }), /whole numbers/);
});

test('encodePng accepts plain arrays and views into larger buffers', () => {
  const plain = encodePng({ width: 1, height: 1, data: [9, 8, 7, 255] });
  assert.deepEqual([...decodePng(plain).data], [9, 8, 7, 255]);
  const big = new Uint8Array(40).fill(77);
  big.set([1, 2, 3, 4, 5, 6, 7, 8], 12);
  const view = new Uint8Array(big.buffer, 12, 8);
  assert.deepEqual([...decodePng(encodePng({ width: 2, height: 1, data: view })).data], [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('blank, blit, shrink and label keep their sizes and stay inside the image', () => {
  const sheet = blank(20, 10, [10, 20, 30]);
  assert.deepEqual([...sheet.data.subarray(0, 4)], [10, 20, 30, 255]);
  const dot = blank(4, 4, [200, 100, 50]);
  blit(sheet, dot, 18, 8);                  // hangs over the corner: clipped, no throw
  blit(sheet, dot, -3, -3);
  assert.deepEqual([...sheet.data.subarray((9 * 20 + 19) * 4, (9 * 20 + 19) * 4 + 3)], [200, 100, 50]);
  assert.deepEqual([...sheet.data.subarray(0, 3)], [200, 100, 50]);
  assert.deepEqual([...sheet.data.subarray((5 * 20 + 10) * 4, (5 * 20 + 10) * 4 + 3)], [10, 20, 30]);
  const half = shrink(blank(10, 6, [40, 40, 40]), 2);
  assert.equal(half.width, 5); assert.equal(half.height, 3);
  assert.deepEqual([...half.data.subarray(0, 4)], [40, 40, 40, 255]);
  assert.equal(shrink(dot, 1), dot);
  const tiny = blank(3, 3);
  label(tiny, 'A long label that cannot fit', 0, 0);       // must not write outside
  assert.equal(tiny.data.length, 36);
});
