// Minimal PNG reader and writer (8-bit RGB / RGBA / grey, not interlaced) on Node's zlib. No dependencies.
// The verifier measures real pixels with this, in its own process, away from the page it judges.

import { inflateSync, deflateSync } from 'node:zlib';

const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** @returns {{ width:number, height:number, data:Uint8Array }} RGBA, 4 bytes per pixel */
export function decodePng(buf) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(SIG)) throw new Error('Not a PNG file.');
  let pos = 8, width = 0, height = 0, depth = 0, type = 0, interlace = 0, header = false, ended = false;
  const idat = [];
  while (pos < buf.length) {
    if (pos + 12 > buf.length) throw new Error('Truncated PNG: a chunk header is cut off.');
    const len = buf.readUInt32BE(pos);
    if (pos + 12 + len > buf.length) throw new Error('Truncated PNG: a chunk is longer than the file.');
    const name = buf.toString('latin1', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (name === 'IHDR') {
      if (len < 13) throw new Error('Broken PNG: the IHDR chunk is too short.');
      width = body.readUInt32BE(0); height = body.readUInt32BE(4); depth = body[8]; type = body[9]; interlace = body[12]; header = true;
    } else if (name === 'IDAT') idat.push(body);
    else if (name === 'IEND') { ended = true; break; }
    pos += 12 + len;
  }
  if (!header) throw new Error('Broken PNG: no IHDR chunk.');
  if (!ended) throw new Error('Truncated PNG: no IEND chunk.');
  if (width < 1 || height < 1) throw new Error(`Broken PNG: size ${width} x ${height}.`);
  if (depth !== 8 || interlace !== 0 || ![0, 2, 4, 6].includes(type)) throw new Error(`Unsupported PNG (bit depth ${depth}, colour type ${type}, interlace ${interlace}).`);
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[type];
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * ch;
  if (raw.length < (stride + 1) * height) throw new Error(`Broken PNG: ${raw.length} bytes of pixel data, ${(stride + 1) * height} needed for ${width} x ${height}.`);
  const out = new Uint8Array(width * height * 4);
  const prev = new Uint8Array(stride);
  const line = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const off = y * (stride + 1);
    const filter = raw[off];
    if (filter > 4) throw new Error(`Broken PNG: row ${y} uses filter ${filter}.`);
    for (let x = 0; x < stride; x++) {
      const v = raw[off + 1 + x];
      const a = x >= ch ? line[x - ch] : 0, b = prev[x], c = x >= ch ? prev[x - ch] : 0;
      let r;
      if (filter === 0) r = v;
      else if (filter === 1) r = v + a;
      else if (filter === 2) r = v + b;
      else if (filter === 3) r = v + ((a + b) >> 1);
      else { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); r = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); }
      line[x] = r & 255;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4, i = x * ch;
      if (ch === 4) { out[o] = line[i]; out[o + 1] = line[i + 1]; out[o + 2] = line[i + 2]; out[o + 3] = line[i + 3]; }
      else if (ch === 3) { out[o] = line[i]; out[o + 1] = line[i + 1]; out[o + 2] = line[i + 2]; out[o + 3] = 255; }
      else if (ch === 2) { out[o] = out[o + 1] = out[o + 2] = line[i]; out[o + 3] = line[i + 1]; }
      else { out[o] = out[o + 1] = out[o + 2] = line[i]; out[o + 3] = 255; }
    }
    prev.set(line);
  }
  return { width, height, data: out };
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(name, body) {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0); out.write(name, 4, 'latin1'); body.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

/** Encode RGBA pixels as a PNG. */
export function encodePng({ width, height, data }) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new Error(`encodePng: size must be whole numbers of at least 1, got ${width} x ${height}.`);
  if (!data || data.length !== width * height * 4) throw new Error(`encodePng: expected ${width * height * 4} bytes of RGBA for ${width} x ${height}, got ${data ? data.length : 'none'}.`);
  if (!ArrayBuffer.isView(data)) data = Uint8Array.from(data);
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) Buffer.from(data.buffer, data.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Paste `src` into `dst` at (dx, dy). Both are { width, height, data } RGBA. */
export function blit(dst, src, dx, dy) {
  for (let y = 0; y < src.height; y++) {
    const ty = y + dy;
    if (ty < 0 || ty >= dst.height) continue;
    for (let x = 0; x < src.width; x++) {
      const tx = x + dx;
      if (tx < 0 || tx >= dst.width) continue;
      const s = (y * src.width + x) * 4, d = (ty * dst.width + tx) * 4;
      dst.data[d] = src.data[s]; dst.data[d + 1] = src.data[s + 1]; dst.data[d + 2] = src.data[s + 2]; dst.data[d + 3] = 255;
    }
  }
}

/** Nearest-neighbour downscale by an integer-ish factor, averaging blocks (box filter). */
export function shrink(img, factor) {
  if (factor <= 1) return img;
  const w = Math.max(1, Math.floor(img.width / factor)), h = Math.max(1, Math.floor(img.height / factor));
  const out = new Uint8Array(w * h * 4);
  const f = Math.floor(factor);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) {
      const sx = Math.min(img.width - 1, Math.floor(x * factor) + i), sy = Math.min(img.height - 1, Math.floor(y * factor) + j);
      const o = (sy * img.width + sx) * 4;
      r += img.data[o]; g += img.data[o + 1]; b += img.data[o + 2]; n++;
    }
    const o = (y * w + x) * 4;
    out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
  }
  return { width: w, height: h, data: out };
}

export function blank(width, height, [r, g, b] = [40, 40, 44]) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255; }
  return { width, height, data };
}

// 5x7 bitmap font for labels on contact sheets (digits, capitals, a few signs). Lower case is drawn as capitals.
const FONT = {
  ' ': '00000,00000,00000,00000,00000,00000,00000', '0': '01110,10001,10011,10101,11001,10001,01110', '1': '00100,01100,00100,00100,00100,00100,01110',
  '2': '01110,10001,00001,00010,00100,01000,11111', '3': '11110,00001,00001,01110,00001,00001,11110', '4': '00010,00110,01010,10010,11111,00010,00010',
  '5': '11111,10000,11110,00001,00001,10001,01110', '6': '00110,01000,10000,11110,10001,10001,01110', '7': '11111,00001,00010,00100,01000,01000,01000',
  '8': '01110,10001,10001,01110,10001,10001,01110', '9': '01110,10001,10001,01111,00001,00010,01100', A: '01110,10001,10001,11111,10001,10001,10001',
  B: '11110,10001,10001,11110,10001,10001,11110', C: '01110,10001,10000,10000,10000,10001,01110', D: '11100,10010,10001,10001,10001,10010,11100',
  E: '11111,10000,10000,11110,10000,10000,11111', F: '11111,10000,10000,11110,10000,10000,10000', G: '01110,10001,10000,10111,10001,10001,01111',
  H: '10001,10001,10001,11111,10001,10001,10001', I: '01110,00100,00100,00100,00100,00100,01110', J: '00111,00010,00010,00010,00010,10010,01100',
  K: '10001,10010,10100,11000,10100,10010,10001', L: '10000,10000,10000,10000,10000,10000,11111', M: '10001,11011,10101,10101,10001,10001,10001',
  N: '10001,11001,10101,10011,10001,10001,10001', O: '01110,10001,10001,10001,10001,10001,01110', P: '11110,10001,10001,11110,10000,10000,10000',
  Q: '01110,10001,10001,10001,10101,10010,01101', R: '11110,10001,10001,11110,10100,10010,10001', S: '01111,10000,10000,01110,00001,00001,11110',
  T: '11111,00100,00100,00100,00100,00100,00100', U: '10001,10001,10001,10001,10001,10001,01110', V: '10001,10001,10001,10001,10001,01010,00100',
  W: '10001,10001,10001,10101,10101,11011,10001', X: '10001,10001,01010,00100,01010,10001,10001', Y: '10001,10001,01010,00100,00100,00100,00100',
  Z: '11111,00001,00010,00100,01000,10000,11111', '.': '00000,00000,00000,00000,00000,01100,01100', '-': '00000,00000,00000,11111,00000,00000,00000',
  ':': '00000,01100,01100,00000,01100,01100,00000', '=': '00000,00000,11111,00000,11111,00000,00000', '/': '00001,00010,00010,00100,01000,01000,10000',
  '+': '00000,00100,00100,11111,00100,00100,00000', '%': '11001,11010,00010,00100,01000,01011,10011', '!': '00100,00100,00100,00100,00100,00000,00100',
  '(': '00010,00100,01000,01000,01000,00100,00010', ')': '01000,00100,00010,00010,00010,00100,01000', ',': '00000,00000,00000,00000,01100,00100,01000',
  '_': '00000,00000,00000,00000,00000,00000,11111', '@': '01110,10001,10111,10101,10111,10000,01110', '>': '01000,00100,00010,00001,00010,00100,01000',
  '<': '00010,00100,01000,10000,01000,00100,00010', '#': '01010,01010,11111,01010,11111,01010,01010', '?': '01110,10001,00001,00010,00100,00000,00100',
};

/** Draw a label with a dark backing box. `scale` multiplies the 5x7 glyphs. */
export function label(img, text, x, y, { scale = 2, fg = [255, 255, 255], bg = [0, 0, 0] } = {}) {
  const str = String(text).toUpperCase();
  const w = str.length * 6 * scale + 2 * scale, h = 9 * scale;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const px = x + i, py = y + j;
    if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue;
    const o = (py * img.width + px) * 4;
    img.data[o] = (img.data[o] + bg[0] * 3) / 4; img.data[o + 1] = (img.data[o + 1] + bg[1] * 3) / 4; img.data[o + 2] = (img.data[o + 2] + bg[2] * 3) / 4;
  }
  [...str].forEach((chr, k) => {
    const rows = (FONT[chr] || FONT['?']).split(',');
    for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) {
      if (rows[r][c] !== '1') continue;
      for (let j = 0; j < scale; j++) for (let i = 0; i < scale; i++) {
        const px = x + scale + (k * 6 + c) * scale + i, py = y + scale + r * scale + j;
        if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue;
        const o = (py * img.width + px) * 4;
        img.data[o] = fg[0]; img.data[o + 1] = fg[1]; img.data[o + 2] = fg[2];
      }
    }
  });
}
