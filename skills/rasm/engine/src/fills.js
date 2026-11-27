// Fill material: what a part's faces are painted with. Unlit on purpose; "shading" is a tone ramp chosen by the
// face direction, which is how flat isometric illustration is coloured. One shader covers every style:
//
//   uShade   0  one flat colour (uColor)             -> line art fills faces with the plate colour so they hide what is behind
//            1  ramp of three tones by direction     -> two-tone, duotone, solid block styles, and every solid accent part
//   uPattern 0  none
//            1  digits  (a row of 0/1 glyphs)        -> "bits" style wall bands
//            2  cells   (small lit squares, in runs)
//            3  hatch   (pencil strokes in screen space, more of them where the face turns from the light)
//            4  dots    (regular dot grid)
//            5  bits    (digits on walls that face front or back, cells on walls that face left or right)
//   Wall patterns (1, 2, 4, 5) live in wall space (u along the wall, v up) in the part's own coordinates, so they work
//   on any mesh and stay attached when the part moves or turns. They are printed on flat upright faces only: a curved
//   wall has a changing normal, which the shader sees, so cylinders and rounded corners stay clean.
//   Glyphs are drawn from distances, not bitmaps: the stroke never gets thinner than a device pixel.

import { ShaderMaterial, Vector2, Vector3, Vector4, DoubleSide } from '../three.js';

const VERT = /* glsl */ `
varying vec3 vN;      // world normal (tone ramp)
varying vec3 vON;     // object normal (patterns stay attached when the part turns)
varying vec3 vO;      // object position
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vO = position;
  vON = normal;
  vN = normalize(mat3(transpose(inverse(modelMatrix))) * normal);
  // modelViewMatrix, like the lines and the depth pass use: world-space maths in 32-bit floats would let the
  // faces drift from their outlines when a figure sits far from the origin
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAG = /* glsl */ `
precision highp float;
uniform vec3 uColor;
uniform float uShade;
uniform vec3 uRamp[3];        // lit, mid, shade
uniform vec2 uSteps;          // thresholds on dot(N, L): above x = lit, above y = mid, else shade
uniform vec3 uLight;
uniform float uMix;           // 0..1: fade from the plate colour to the real colour (part fade-in)
uniform vec3 uPlate;
uniform float uPattern;
uniform vec3 uInk;            // pattern colour
uniform float uInkAlpha;
uniform vec4 uBand;           // v0, v1 (object-space height range of the glyph row), advance (object units), density 0..1
uniform float uCells;         // share of data cells that are lit, 0..1
uniform float uEdge;          // > 0: a tall wall. Cells run up the wall in this many columns from its front edge, thinning out
uniform vec4 uBox;            // object-space bounds: x0, x1, y0, y1
uniform vec4 uSpanY;          // flat extent along u of the outer wall facing -y (xy) and +y (zw); (1, -1) = unknown, (3, -3) = no print here
uniform vec4 uSpanX;          // the same for the outer walls facing +x (xy) and -x (zw)
uniform float uSeed;
uniform float uTick;          // integer-ish time step so digits can change
uniform float uDpr;
uniform vec4 uHatch;          // angle (radians), spacing (css px), stroke width (css px), bias 0..1 (least tone, for the hero)
uniform vec2 uAnchor;         // css px: the part's origin on screen, so hatching travels with the part

varying vec3 vN;
varying vec3 vON;
varying vec3 vO;

float hash11(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453123); }
float hash21(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float noise1(float x) { float i = floor(x); float f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(hash11(i), hash11(i + 1.0), f); }

float sdSeg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }

// Distance to the centre line of a digit. p is in glyph units: the glyph box is 3 wide and 5.6 tall, centred on 0.
float digit(float one, vec2 p, float s) {
  if (one > 0.5) {
    float d = sdSeg(p, vec2(0.15, -2.8 + s), vec2(0.15, 2.8 - s));             // stem
    d = min(d, sdSeg(p, vec2(0.15, 2.8 - s), vec2(-0.85, 1.7)));               // flag
    return min(d, sdSeg(p, vec2(-0.7, -2.8 + s), vec2(1.0, -2.8 + s)));        // foot
  }
  vec2 b = vec2(1.3 - s, 2.8 - s);                                             // a rounded box, drawn as a ring
  float r = 0.95;
  vec2 q = abs(p) - b + r;
  return abs(length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r);
}

// One set of pencil strokes. p in css px. Each stroke has its own place, pressure, length and the tone at which it starts.
float strokes(vec2 p, float ang, float spacing, float width, float density, float seed) {
  vec2 d = vec2(cos(ang), sin(ang));
  float u = dot(p, d);
  float v = dot(p, vec2(-d.y, d.x)) / spacing;
  float i = floor(v);
  float r0 = hash11(i * 1.31 + seed), r1 = hash11(i * 2.17 + seed + 5.0), r2 = hash11(i * 3.73 + seed + 9.0);
  float centre = 0.5 + (r0 - 0.5) * 0.3 + (noise1(u / 46.0 + i * 3.7 + seed) - 0.5) * 0.3;   // jitter + slow wobble
  float dist = abs(fract(v) - centre) * spacing;
  float aa = 0.6 / max(uDpr, 1.0);
  float line = 1.0 - smoothstep(width * 0.5 - aa, width * 0.5 + aa, dist);
  float period = mix(34.0, 78.0, r1);                                           // a stroke, a lift of the pencil, the next
  float x = fract(u / period + r2);
  float env = smoothstep(0.0, 0.05, x) * (1.0 - smoothstep(0.84, 0.93, x)) * mix(1.0, 0.62, x);
  float seen = smoothstep(r1 * 0.9 + 0.01, r1 * 0.9 + 0.1, density);           // lighter faces keep fewer strokes; none at zero
  return line * env * seen * mix(0.6, 1.0, r0);
}

void main() {
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 col = uColor;
  float l = dot(N, normalize(uLight));
  if (uShade > 0.5) {
    float fw = max(fwidth(l), 1e-4);
    float a = smoothstep(uSteps.x - fw, uSteps.x + fw, l);
    float b = smoothstep(uSteps.y - fw, uSteps.y + fw, l);
    col = mix(mix(uRamp[2], uRamp[1], b), uRamp[0], a);
  }

  if (uPattern > 0.5) {
    float ink = 0.0;
    if (uPattern > 2.5 && uPattern < 3.5) {
      // hatch: a continuous tone from the face direction decides how many strokes survive; the darkest get a cross set
      float tone = max(clamp((0.72 - l) / 1.5, 0.0, 1.0), uHatch.w);
      vec2 p = gl_FragCoord.xy / max(uDpr, 1.0) - uAnchor;
      float a0 = strokes(p, uHatch.x, uHatch.y, uHatch.z, min(0.9, tone * 1.9), uSeed);
      float a1 = strokes(p, uHatch.x - 1.15, uHatch.y * 1.25, uHatch.z, smoothstep(0.76, 1.0, tone) * 0.8, uSeed + 41.0);
      ink = max(a0, a1 * 0.85);
      ink *= 0.78 + 0.22 * hash21(floor(gl_FragCoord.xy / max(uDpr, 1.0)) + uSeed);   // paper tooth
    } else {
      // Wall coordinates in the part's own space: u runs along the wall (left to right as you face it), v is height.
      // The wall direction comes from the true facet (position derivatives), not from the smoothed normal, which
      // leans wherever a wall meets a fillet.
      vec3 on = normalize(vON);
      if (!gl_FrontFacing) on = -on;
      vec3 fN = normalize(cross(dFdx(vO), dFdy(vO)));
      if (dot(fN, on) < 0.0) fN = -fN;
      float upright = 1.0 - smoothstep(0.03, 0.1, abs(fN.z));
      float flat_ = 1.0 - smoothstep(0.002, 0.005, length(fwidth(on)));         // curved walls and round corners stay clean
      vec2 h = fN.xy / max(length(fN.xy), 1e-5);
      float u = dot(vO.xy, vec2(-h.y, h.x));
      bool faceX = abs(h.x) > abs(h.y);
      float pat = uPattern > 4.5 ? (faceX ? 2.0 : 1.0) : uPattern;
      if (uEdge > 0.5 && !faceX) pat = 0.0;                                      // tall parts carry cells on their side walls only
      float adv = max(uBand.z, 1e-5);
      float rowH = max(uBand.y - uBand.x, 1e-5);
      float v = (vO.z - uBand.x) / rowH;                                         // 0..1 across the glyph row
      float inRow = step(0.0, v) * step(v, 1.0);
      // On the part's outer walls the flat stretch is known, so a glyph is printed whole or not at all.
      vec2 span = vec2(1.0, -1.0);
      float e = 1e-3 * max(uBox.y - uBox.x, uBox.w - uBox.z);
      bool square = abs(faceX ? h.y : h.x) < 0.02;                               // the facet really is the outer wall, not the start of a corner
      if (square && faceX) { if (abs(vO.x - uBox.y) < e) span = uSpanX.xy; else if (abs(vO.x - uBox.x) < e) span = uSpanX.zw; }
      else if (square) { if (abs(vO.y - uBox.z) < e) span = uSpanY.xy; else if (abs(vO.y - uBox.w) < e) span = uSpanY.zw; }
      bool known = span.y > span.x;
      if (span.x - span.y > 4.0) pat = 0.0;                                      // an outer wall that cannot carry a clean row (figure.js)
      float u0 = known ? span.x : 0.0;
      if (known) flat_ = 1.0;                                                    // an outer wall is flat between its ends by construction
      if (pat < 0.5) {
        ink = 0.0;
      } else if (pat < 1.5) {
        float unit = rowH / 5.6;                                                 // object units per glyph unit
        float uu = u - u0 - 0.25 * adv;
        float id = floor(uu / adv);
        vec2 p = vec2((fract(uu / adv) - 0.5) * adv / unit, (v - 0.5) * 5.6);
        vec2 c = vec2(u / unit, p.y);                                            // the same space without the per-glyph wrap
        float upp = 0.5 * (length(vec2(dFdx(c.x), dFdy(c.x))) + length(vec2(dFdx(c.y), dFdy(c.y))));   // glyph units per pixel
        float s = max(0.3, 0.55 * upp);                                          // half stroke: never under ~1 px
        float flip = step(0.92, hash11(id * 1.31 + uSeed)) * floor(uTick);       // a few digits change with time
        float one = step(0.5, hash11(id * 7.7 + uSeed * 17.0 + flip * 0.37));
        float d = digit(one, p, s) - s;
        ink = clamp(0.5 - d / max(upp, 1e-5), 0.0, 1.0) * inRow;
        ink *= step(hash11(id * 0.73 + uSeed + 3.0), uBand.w);
        if (known) ink *= step(0.0, id) * step(u0 + (id + 1.25) * adv, span.y - 0.15 * adv);
      } else if (pat < 2.5 && uEdge > 0.5) {
        // a tall wall: columns of cells climbing its front edge, fewer the further in. Only where the wall is known.
        float pitch = uBand.z * 0.9;
        float col = floor((u - u0 - 0.45 * pitch) / pitch);
        float row = floor((vO.z - uBand.x) / pitch);
        vec2 q = vec2(fract((u - u0 - 0.45 * pitch) / pitch), fract((vO.z - uBand.x) / pitch)) - 0.5;
        float upp = length(vec2(dFdx(u), dFdy(u))) / pitch + 1e-5;
        float sq = clamp(0.5 + (0.31 - max(abs(q.x), abs(q.y))) / upp, 0.0, 1.0);
        float thin = 1.0 - col / uEdge;
        float run = step(hash11(floor(row / 3.0) * 1.7 + col * 5.3 + uSeed + 11.0), 0.7);
        float lit = step(hash21(vec2(col, row) + uSeed * 3.0 + floor(uTick) * step(0.93, hash21(vec2(row, col) + uSeed))), uCells * 1.9 * thin);
        ink = known ? sq * run * lit * step(0.0, col) * step(col, uEdge - 0.5) * step(0.0, row) * step(uBand.x + (row + 1.0) * pitch, uBand.y) : 0.0;
      } else if (pat < 2.5) {
        float pitch = rowH * 0.62;                                               // squares a little under half the digit height
        float uu = u - u0 - 0.3 * pitch;
        float id = floor(uu / pitch);
        vec2 q = vec2(fract(uu / pitch) - 0.5, (v - 0.36) * rowH / pitch);       // sitting low in the row, like a baseline
        float upp = length(vec2(dFdx(u), dFdy(u))) / pitch + 1e-5;
        float sq = clamp(0.5 + (0.34 - max(abs(q.x), abs(q.y))) / upp, 0.0, 1.0);
        float run = step(hash11(floor(id / 3.0) * 1.7 + uSeed + 11.0), 0.62);    // lit in short runs, with gaps between
        float lit = step(hash11(id * 2.9 + uSeed * 3.0 + floor(uTick) * step(0.9, hash11(id * 0.57 + uSeed))), uCells / 0.62);
        ink = sq * run * lit;
        if (known) ink *= step(0.0, id) * step(u0 + (id + 1.3) * pitch, span.y - 0.2 * pitch);
      } else {
        vec2 g = fract(vec2(u, vO.z) / adv) - 0.5;
        float upp = length(vec2(dFdx(u), dFdy(u))) / adv + 1e-5;
        ink = clamp(0.5 + (0.2 - length(g)) / upp, 0.0, 1.0);
      }
      ink *= upright * flat_;
    }
    col = mix(col, uInk, clamp(ink * uInkAlpha, 0.0, 1.0));
  }

  col = mix(uPlate, col, uMix);
  gl_FragColor = vec4(col, 1.0);
}
`;

export function sharedFillUniforms() {
  return {
    uPlate: { value: new Vector3(1, 1, 1) },
    uLight: { value: new Vector3(-0.35, -0.5, 0.8) },
    uSteps: { value: new Vector2(0.6, 0.02) },
    uDpr: { value: 1 },
    uSeed: { value: 0 },
    uTick: { value: 0 },
  };
}

export function fillMaterial(shared) {
  return new ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      ...shared,
      uColor: { value: new Vector3(1, 1, 1) },
      uShade: { value: 0 },
      uRamp: { value: [new Vector3(1, 1, 1), new Vector3(0.85, 0.85, 0.85), new Vector3(0.7, 0.7, 0.7)] },
      uMix: { value: 1 },
      uPattern: { value: 0 },
      uInk: { value: new Vector3(0.5, 0.5, 0.5) },
      uInkAlpha: { value: 1 },
      uBand: { value: new Vector4(-1e6, 1e6, 0.1, 1) },
      uCells: { value: 0.4 },
      uEdge: { value: 0 },
      uBox: { value: new Vector4(0, 0, 0, 0) },
      uSpanY: { value: new Vector4(1, -1, 1, -1) },
      uSpanX: { value: new Vector4(1, -1, 1, -1) },
      uHatch: { value: new Vector4(0.9, 5, 1, 0) },
      uAnchor: { value: new Vector2(0, 0) },
    },
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1.5,
    polygonOffsetUnits: 2,
  });
}
