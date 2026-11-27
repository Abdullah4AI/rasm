// Fill material: what a part's faces are painted with. Unlit on purpose; "shading" is a tone ramp chosen by the
// face direction, which is how flat isometric illustration is coloured. One shader covers every style:
//
//   uShade   0  one flat colour (uColor)             -> line art fills faces with the plate colour so they hide what is behind
//            1  ramp of three tones by direction     -> two-tone, duotone, solid block styles
//   uPattern 0  none
//            1  digits  (rows of 0/1 glyphs)         -> "bits" style wall bands
//            2  cells   (random lit squares)
//            3  hatch   (parallel pencil strokes, density from the ramp tone)
//            4  dots    (regular dot grid)
//            5  bits    (digits on walls that face y, cells on walls that face x)
//   Patterns live in wall space (u along the wall, v up), projected from the part's own coordinates by the face
//   normal, so they work on any mesh and stay attached when the part moves or turns.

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
  gl_Position = projectionMatrix * viewMatrix * w;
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
uniform vec4 uBand;           // v0, v1 (object-space height range the pattern lives in), cell size (world units), density 0..1
uniform float uSeed;
uniform float uTick;          // integer-ish time step so digits can change
uniform float uDpr;
uniform vec3 uHatchDir;       // screen-space hatch direction (x, y), spacing css px in z

varying vec3 vN;
varying vec3 vON;
varying vec3 vO;

float hash21(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }

// 3x5 bitmap digits: bit i (row-major from top-left) set = ink
float glyph(float d, vec2 uv) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 0.0;
  float x = floor(uv.x * 3.0);
  float y = floor((1.0 - uv.y) * 5.0);
  float bit = y * 3.0 + x;
  // "0": 111 101 101 101 111 = 31599   "1": 010 110 010 010 111 = 11415
  float bits = d < 0.5 ? 31599.0 : 11415.0;
  return mod(floor(bits / pow(2.0, 14.0 - bit)), 2.0);
}

void main() {
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 col = uColor;
  float tone = 0.0;                       // 0 lit .. 1 shade, used by hatch
  if (uShade > 0.5) {
    float l = dot(N, normalize(uLight));
    float fw = max(fwidth(l), 1e-4);
    float a = smoothstep(uSteps.x - fw, uSteps.x + fw, l);
    float b = smoothstep(uSteps.y - fw, uSteps.y + fw, l);
    col = mix(mix(uRamp[2], uRamp[1], b), uRamp[0], a);
    tone = 1.0 - 0.5 * (a + b);
  }

  if (uPattern > 0.5) {
    // wall coordinates in the part's own space: u runs along the wall, v is height
    vec3 on = normalize(vON);
    if (!gl_FrontFacing) on = -on;
    vec3 an = abs(on);
    float wallish = 1.0 - smoothstep(0.5, 0.75, an.z);                       // 1 on upright faces, 0 on tops
    float flatness = smoothstep(0.80, 0.94, max(an.x, an.y) / max(length(on.xy), 1e-4)); // fades out round corners
    bool sideX = an.x > an.y;
    vec2 wall = sideX ? vec2(vO.y * sign(on.x), vO.z) : vec2(-vO.x * sign(on.y), vO.z);
    wallish *= flatness;
    float ink = 0.0;
    float pat = uPattern > 4.5 ? (sideX ? 2.0 : 1.0) : uPattern;
    if (pat < 2.5) {
      float cell = max(uBand.z, 1e-4);
      float inBand = step(uBand.x, vO.z) * step(vO.z, uBand.y) * wallish;
      vec2 g = vec2(wall.x / cell, (vO.z - uBand.x) / (cell * 1.45));
      vec2 id = floor(g);
      vec2 f = fract(g);
      float rnd = hash21(id + uSeed * 17.0 + floor(uTick) * 0.37 * step(0.92, hash21(id * 1.31 + uSeed)));
      if (pat < 1.5) {
        ink = glyph(step(0.5, rnd), (f - vec2(0.2, 0.12)) / vec2(0.6, 0.76)) * inBand;
        ink *= step(hash21(id * 0.73 + uSeed + 3.0), uBand.w);
      } else {
        vec2 q = abs(f - 0.5);
        float sq = step(max(q.x, q.y), 0.3);
        ink = sq * step(rnd, uBand.w) * inBand;
      }
    } else if (pat < 3.5) {
      // hatch in screen space, denser where the ramp is darker
      vec2 p = gl_FragCoord.xy / max(uDpr, 1.0);
      float spacing = max(uHatchDir.z, 2.0);
      float d = dot(p, normalize(uHatchDir.xy)) / spacing;
      float line = abs(fract(d + hash21(floor(p / 37.0)) * 0.08) - 0.5);
      float w = mix(0.0, 0.32, smoothstep(0.15, 1.0, tone));
      ink = (1.0 - smoothstep(w - 0.08, w + 0.08, line)) * step(0.2, tone);
      ink *= 0.75 + 0.25 * hash21(floor(p * 0.7) + uSeed);
    } else {
      float cell = max(uBand.z, 1e-4);
      vec2 g = fract(vec2(wall.x, vO.z) / cell) - 0.5;
      ink = (1.0 - smoothstep(0.16, 0.22, length(g))) * wallish;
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
    uSteps: { value: new Vector2(0.62, 0.05) },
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
      uBand: { value: new Vector4(-1e6, 1e6, 0.1, 0.6) },
      uHatchDir: { value: new Vector3(1, 1, 5) },
    },
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1.5,
    polygonOffsetUnits: 2,
  });
}
