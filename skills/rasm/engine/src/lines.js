// Fat lines for line art: one screen-space capsule per segment, drawn in a single instanced call per part.
//
// What makes it different from a stock fat-line material:
//   1. Contours of curved surfaces. A SMOOTH segment carries the two vertices opposite it (c0, c1) and is drawn only
//      while both project to the same side of it, i.e. while it is on the outline. Decided in the vertex shader.
//   2. Hidden lines without z-fighting. Lines are not depth-tested by the GPU. Each fragment looks up the scene depth
//      at the nearest point of its own centre line, so a line is shown or hidden as a whole across its width.
//      That also lets a style draw hidden lines dashed instead of dropping them.
//   3. Tone by role. A HARD edge that is currently a contour takes the `contour` tone, otherwise `crease`.
//   4. Arc length along each stroke, for dashes and draw-on.

import {
  InstancedBufferGeometry, InstancedBufferAttribute, Float32BufferAttribute, ShaderMaterial, Mesh,
  Vector2, Vector3, Vector4, CustomBlending, OneFactor, OneMinusSrcAlphaFactor, AddEquation, DoubleSide,
} from '../three.js';
import { SEG_STRIDE } from './edges.js';

// Tone slots. A style gives each a colour, an alpha and a width.
export const TONE = { contour: 0, crease: 1, detail: 2, guide: 3, accent: 4, ink: 5 };
export const TONE_COUNT = 6;

const VERT = /* glsl */ `
uniform vec2 uRes;            // drawing buffer size in device pixels
uniform float uDpr;
uniform float uWidths[${TONE_COUNT}];   // css px
uniform float uForceTone;     // >= 0 forces every line of this part to one tone
uniform float uWidthScale;
uniform float uSketch;        // 0 = clean; > 0 = hand wobble in css px
uniform float uOver;          // sketch: how far a stroke runs past its ends, css px
uniform float uWobble;        // sketch: object units -> noise space (one noise unit is about 40 css px at rest)
uniform float uSeed;
uniform float uPass;          // sketch draws each stroke twice; the second pass wanders differently

attribute vec3 aA;
attribute vec3 aB;
attribute vec3 aC0;
attribute vec3 aC1;
attribute vec4 aArc;          // arcA, arcB, chainLen, chainId
attribute vec2 aMeta;         // kind, tone

varying vec2 vP;              // along, across (device px), origin at A
varying float vLen;
varying float vHW;
varying vec2 vPA;
varying vec2 vPB;
varying vec2 vZ;
varying vec4 vArc;
varying float vTone;
varying float vKind;
varying vec3 vWA;
varying vec3 vWB;
varying vec3 vQA;             // sketch: noise-space position of each end
varying vec3 vQB;

float hash11(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453123); }
// A slow drift that depends only on where a point is, so segments that share a point stay joined.
vec2 drift(vec3 q, float seed) {
  return vec2(sin(dot(q, vec3(1.7, 2.3, 1.1)) + seed * 5.1) + 0.5 * sin(dot(q, vec3(-3.1, 1.3, 2.9)) + seed * 2.3),
              sin(dot(q, vec3(2.1, -1.9, 1.5)) + seed * 3.7) + 0.5 * sin(dot(q, vec3(1.1, 3.7, -2.3)) + seed * 7.9)) / 1.5;
}

void main() {
  mat4 mvp = projectionMatrix * modelViewMatrix;
  vec4 cA = mvp * vec4(aA, 1.0);
  vec4 cB = mvp * vec4(aB, 1.0);
  vec3 nA = cA.xyz / cA.w;
  vec3 nB = cB.xyz / cB.w;
  vec2 pA = (nA.xy * 0.5 + 0.5) * uRes;
  vec2 pB = (nB.xy * 0.5 + 0.5) * uRes;

  float kind = aMeta.x;
  float tone = aMeta.y;
  if (kind < 1.5) {
    vec4 c0 = mvp * vec4(aC0, 1.0);
    vec4 c1 = mvp * vec4(aC1, 1.0);
    vec2 q0 = (c0.xy / c0.w * 0.5 + 0.5) * uRes;
    vec2 q1 = (c1.xy / c1.w * 0.5 + 0.5) * uRes;
    vec2 d0 = pB - pA;
    vec2 n0 = vec2(-d0.y, d0.x);
    float s0 = dot(q0 - pA, n0);
    float s1 = dot(q1 - pA, n0);
    // A face seen exactly edge-on has its far vertex ON the edge, so the side test above is rounding noise and
    // the outline of a 12-sided cylinder would come and go. Such a face counts as turned away: read it off the
    // face normals (z in view space is 0 when the face is edge-on to an orthographic camera).
    vec3 fn0 = normalize(normalMatrix * cross(aB - aA, aC0 - aA));
    vec3 fn1 = normalize(normalMatrix * cross(aB - aA, aC1 - aA));
    bool on0 = abs(fn0.z) < 2e-4, on1 = abs(fn1.z) < 2e-4;
    bool contour = (on0 != on1) || (!on0 && !on1 && s0 * s1 > 0.0);
    if (kind > 0.5 && !contour) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    tone = contour ? ${TONE.contour}.0 : ${TONE.crease}.0;
  }
  if (uForceTone >= 0.0) tone = uForceTone;

  // the hidden-line test reads the scene at the true line, not at the hand-moved one
  vPA = pA;
  vPB = pB;
  float bow = 0.0;
  if (uSketch > 0.0) {
    float amp = uSketch * uDpr;
    float seed = uSeed + uPass * 3.1;
    vQA = aA * uWobble;
    vQB = aB * uWobble;
    pA += drift(vQA, seed) * amp;
    pB += drift(vQB, seed) * amp;
    bow = amp;
    // a hand does not stop exactly at the corner: strokes run a little past both ends (not the facets of a curved outline)
    if (uOver > 0.0 && (kind < 0.5 || kind > 1.5)) {
      vec2 e = pB - pA;
      float el = length(e);
      if (el > 1e-4) {
        e /= el;
        float over = uOver * uDpr * (0.4 + 1.2 * hash11(aArc.w * 1.37 + seed));
        if (aArc.x <= 1e-7) pA -= e * over;
        if (aArc.y >= aArc.z * 0.999999) pB += e * over;
      }
    }
  } else { vQA = vec3(0.0); vQB = vec3(0.0); }

  int ti = int(tone + 0.5);
  float hw = 0.5 * uWidths[ti] * uWidthScale * uDpr;
  if (uSketch > 0.0 && uPass > 0.5) hw *= 0.8;
  vec2 d = pB - pA;
  float len = length(d);
  vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  float pad = max(hw, 0.5) + 1.0 + bow;
  float sx = position.x * 2.0 - 1.0;
  vec2 p = mix(pA, pB, position.x) + dir * sx * pad + nrm * position.y * pad;

  vP = vec2(position.x * len + sx * pad, position.y * pad);
  vLen = len;
  vHW = hw;
  vZ = vec2(nA.z, nB.z);
  vArc = aArc;
  vTone = tone;
  vKind = kind;
  vWA = (modelMatrix * vec4(aA, 1.0)).xyz;
  vWB = (modelMatrix * vec4(aB, 1.0)).xyz;
  gl_Position = vec4(p / uRes * 2.0 - 1.0, 0.0, 1.0);
}
`;

const FRAG = /* glsl */ `
precision highp float;
uniform vec2 uRes;
uniform float uDpr;
uniform sampler2D uDepth;
uniform float uDepthBias;
uniform sampler2D uDepthExact;          // the scene depth with no push-back (from the seam pass), for stage guides
uniform sampler2D uDepthSolid;          // like uDepth, without the parts being faded (only drawn when uFading is on)
uniform sampler2D uIds;                 // seam pass: alpha = 0.5 + half of how strongly the nearest part hides
uniform float uFading;                  // 1 on frames where some part is being faded by its author
uniform float uGuideFade;               // stage guides fade out as the camera drops to eye level
uniform float uOccluded;                // 0 = lines ignore the depth pass (overlays), 1 = hidden where covered, 2 = also never drawn as hidden lines
uniform vec3 uColors[${TONE_COUNT}];
uniform float uAlphas[${TONE_COUNT}];
uniform float uOpacity;
uniform vec3 uHidden;                   // alpha, dash px, gap px. alpha 0 = hidden lines are not drawn
uniform vec3 uHiddenColor;
uniform vec2 uDash;                     // dash px, gap px (css). 0 = solid
uniform float uPxPerUnit;               // css px per world unit, for dashes
uniform float uReveal;                  // 0..1 draw-on progress
uniform float uRevealMode;              // 0 off, 1 along each stroke, 2 wipe along uRevealDir in world space
uniform vec4 uRevealDir;                // xyz direction, w = soft edge in world units
uniform vec2 uRevealRange;              // min, max of dot(world, dir)
uniform vec4 uFade;                     // xyz centre, w radius: fade lines out with distance (floor grids). w <= 0 off
uniform float uSketch;
uniform float uSeed;
uniform float uPass;
uniform float uPress;                   // sketch: how much pressure varies along a stroke

varying vec2 vP;
varying float vLen;
varying float vHW;
varying vec2 vPA;
varying vec2 vPB;
varying vec2 vZ;
varying vec4 vArc;
varying float vTone;
varying float vKind;
varying vec3 vWA;
varying vec3 vWB;
varying vec3 vQA;
varying vec3 vQB;

float hash11(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453123); }

void main() {
  float s = clamp(vP.x, 0.0, vLen);
  float f = vLen > 0.0 ? s / vLen : 0.0;
  float across = vP.y;
  float soft = 0.5;
  vec3 q = vec3(0.0);
  if (uSketch > 0.0) {
    // the stroke bows a little between its ends, each pass its own way
    q = mix(vQA, vQB, f);
    float ph = uSeed + uPass * 4.7;
    across -= uSketch * uDpr * 0.7 * (sin(dot(q, vec3(2.9, 1.7, -2.1)) + ph) + 0.6 * sin(dot(q, vec3(-4.3, 5.1, 3.7)) + ph * 1.9)) / 1.6;
    soft = 0.62;                        // graphite has a slightly softer edge than ink
  }
  float dist = length(vec2(vP.x - s, across));
  float hw = max(vHW, 0.5);
  float cover = 1.0 - smoothstep(hw - 0.5, hw + soft, dist);
  cover *= min(1.0, vHW / 0.5);         // lines thinner than a pixel keep their energy as alpha
  if (cover <= 0.001) discard;

  int ti = int(vTone + 0.5);
  vec3 col = uColors[ti];
  float alpha = uAlphas[ti] * uOpacity;
  float arc = mix(vArc.x, vArc.y, f);

  // hidden-line decision at the centre line
  if (uOccluded > 0.5) {
    vec2 c = mix(vPA, vPB, f);
    float z = mix(vZ.x, vZ.y, f) * 0.5 + 0.5;
    // The scene depth is taken as the farthest of five taps about a pixel apart. Without that, a contour would
    // be cut wherever the neighbouring texel belongs to a nearer facet of its own surface.
    vec2 uv = c / uRes;
    vec2 tap = max(1.0, 0.75 * uDpr) / uRes;
    float scene, bias = uDepthBias;
    if (uOccluded > 1.5) {
      // Stage guides (the floor grid, the footprint) are held to a stricter rule: any part in front hides them,
      // however thin. They are tested against the exact depth of the scene, nearest of the five taps, no tolerance.
      scene = texture2D(uDepthExact, uv).x;
      scene = min(scene, texture2D(uDepthExact, uv + vec2(tap.x, 0.0)).x);
      scene = min(scene, texture2D(uDepthExact, uv - vec2(tap.x, 0.0)).x);
      scene = min(scene, texture2D(uDepthExact, uv + vec2(0.0, tap.y)).x);
      scene = min(scene, texture2D(uDepthExact, uv - vec2(0.0, tap.y)).x);
      bias = 0.0;
      alpha *= uGuideFade;
    } else {
      scene = texture2D(uDepth, uv).x;
      scene = max(scene, texture2D(uDepth, uv + vec2(tap.x, 0.0)).x);
      scene = max(scene, texture2D(uDepth, uv - vec2(tap.x, 0.0)).x);
      scene = max(scene, texture2D(uDepth, uv + vec2(0.0, tap.y)).x);
      scene = max(scene, texture2D(uDepth, uv - vec2(0.0, tap.y)).x);
    }
    if (z > scene + bias) {
      // Something is in front. If nothing solid is, the cover is a part its author is fading (alpha between 0 and
      // 1): it hides in proportion to its opacity, so what is behind comes up as it goes instead of popping in.
      float through = 0.0;
      if (uFading > 0.5) {
        float solid = texture2D(uDepthSolid, uv).x;
        solid = max(solid, texture2D(uDepthSolid, uv + vec2(tap.x, 0.0)).x);
        solid = max(solid, texture2D(uDepthSolid, uv - vec2(tap.x, 0.0)).x);
        solid = max(solid, texture2D(uDepthSolid, uv + vec2(0.0, tap.y)).x);
        solid = max(solid, texture2D(uDepthSolid, uv - vec2(0.0, tap.y)).x);
        if (z <= solid + uDepthBias) through = 1.0 - clamp(texture2D(uIds, uv).a * 2.0 - 1.0, 0.0, 1.0);
      }
      if (through > 0.004) {
        alpha *= through;
      } else {
        if (uHidden.x <= 0.0 || uOccluded > 1.5) discard;
        col = uHiddenColor;
        alpha *= uHidden.x;
        if (uHidden.y > 0.0) {
          float period = (uHidden.y + uHidden.z);
          // a contour of a round part is made of many short mesh edges, each with its own arc length: take the dash
          // phase from the screen instead, so a hidden outline is dashed as evenly as a hidden straight edge
          vec2 run = vPB - vPA;
          float along = vKind > 0.5 && vKind < 1.5 ? dot(c, run / max(length(run), 1e-4)) / max(uDpr, 1.0) : arc * uPxPerUnit;
          float m = mod(along, period);
          alpha *= 1.0 - smoothstep(uHidden.y - 0.5, uHidden.y + 0.5, m);
        }
      }
    }
  }

  if (uDash.x > 0.0) {
    float period = uDash.x + uDash.y;
    float m = mod(arc * uPxPerUnit, period);
    float edge = 0.75 / max(uDpr, 1.0);
    alpha *= smoothstep(0.0, edge, m) * (1.0 - smoothstep(uDash.x - edge, uDash.x, m));
  }

  if (uRevealMode > 0.5 && uReveal < 1.0) {
    if (uRevealMode < 1.5) {
      float u = vArc.z > 0.0 ? arc / vArc.z : 0.0;
      if (u > uReveal) discard;
    } else {
      vec3 w = mix(vWA, vWB, f);
      float u = (dot(w, uRevealDir.xyz) - uRevealRange.x) / max(uRevealRange.y - uRevealRange.x, 1e-5);
      float soft = uRevealDir.w / max(uRevealRange.y - uRevealRange.x, 1e-5);
      alpha *= 1.0 - smoothstep(uReveal * (1.0 + soft) - soft, uReveal * (1.0 + soft), u);
    }
  }

  if (uFade.w > 0.0) {
    vec3 w = mix(vWA, vWB, f);
    float r = length(w - uFade.xyz) / uFade.w;
    alpha *= 1.0 - smoothstep(0.35, 1.0, r);
  }

  if (uSketch > 0.0) {
    // pressure comes and goes slowly along the stroke; the second pass is a lighter touch
    float ph = uSeed * 1.3 + uPass * 9.1;
    float wave = 0.5 + 0.5 * (sin(dot(q, vec3(3.1, -2.3, 1.9)) + ph) * 0.65 + sin(dot(q, vec3(-5.7, 4.1, 6.3)) + ph * 2.1) * 0.35);
    alpha *= mix(1.0, 0.3 + 0.7 * wave, uPress);
    if (uPass > 0.5) alpha *= 0.62;
    float grain = hash11(dot(floor(gl_FragCoord.xy / max(uDpr, 1.0)), vec2(12.9898, 78.233)) + uSeed);
    alpha *= 0.7 + 0.3 * grain;         // paper tooth
  }

  float a = cover * alpha;
  if (a <= 0.002) discard;
  gl_FragColor = vec4(col * a, a);   // premultiplied
}
`;

const quad = () => {
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
};

/**
 * Shared uniforms every line material of one figure points at (same objects, so one write updates all).
 */
export function sharedLineUniforms() {
  return {
    uRes: { value: new Vector2(1, 1) },
    uDpr: { value: 1 },
    uDepth: { value: null },
    uDepthBias: { value: 0.00015 },   // set each frame to half a device pixel of depth (figure.js placeCamera)
    uDepthExact: { value: null },
    uDepthSolid: { value: null },
    uIds: { value: null },
    uFading: { value: 0 },
    uGuideFade: { value: 1 },
    uWidths: { value: new Array(TONE_COUNT).fill(1.25) },
    uColors: { value: Array.from({ length: TONE_COUNT }, () => new Vector3(1, 1, 1)) },
    uAlphas: { value: new Array(TONE_COUNT).fill(1) },
    uHidden: { value: new Vector3(0, 0, 0) },
    uHiddenColor: { value: new Vector3(0.5, 0.5, 0.5) },
    uPxPerUnit: { value: 100 },
    uSketch: { value: 0 },
    uOver: { value: 0 },
    uWobble: { value: 1 },
    uSeed: { value: 0 },
    uPress: { value: 0 },
  };
}

/** A line material for one part. Per-part uniforms are its own; the rest are shared with the figure. */
export function lineMaterial(shared) {
  return new ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      ...shared,
      uForceTone: { value: -1 },
      uWidthScale: { value: 1 },
      uOpacity: { value: 1 },
      uOccluded: { value: 1 },
      uDash: { value: new Vector2(0, 0) },
      uReveal: { value: 1 },
      uRevealMode: { value: 0 },
      uRevealDir: { value: new Vector4(1, 0, 0, 0.5) },
      uRevealRange: { value: new Vector2(0, 1) },
      uFade: { value: new Vector4(0, 0, 0, 0) },
      uPass: { value: 0 },
    },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: DoubleSide,
    blending: CustomBlending,
    blendEquation: AddEquation,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    blendSrcAlpha: OneFactor,
    blendDstAlpha: OneMinusSrcAlphaFactor,
  });
}

/**
 * Build the instanced geometry from segment rows (see edges.js `segmentsOf`). `tones` optionally gives a tone slot
 * per row for MARK segments; HARD and SMOOTH pick theirs in the shader.
 */
export function lineGeometry(rows, tone = TONE.detail) {
  const n = Math.floor(rows.length / SEG_STRIDE);
  const g = quad();
  const A = new Float32Array(n * 3), B = new Float32Array(n * 3), C0 = new Float32Array(n * 3), C1 = new Float32Array(n * 3);
  const arc = new Float32Array(n * 4), meta = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const o = i * SEG_STRIDE;
    A.set(rows.subarray(o, o + 3), i * 3);
    B.set(rows.subarray(o + 3, o + 6), i * 3);
    C0.set(rows.subarray(o + 6, o + 9), i * 3);
    C1.set(rows.subarray(o + 9, o + 12), i * 3);
    arc.set(rows.subarray(o + 12, o + 16), i * 4);
    meta[2 * i] = rows[o + 16];
    meta[2 * i + 1] = tone;
  }
  g.setAttribute('aA', new InstancedBufferAttribute(A, 3));
  g.setAttribute('aB', new InstancedBufferAttribute(B, 3));
  g.setAttribute('aC0', new InstancedBufferAttribute(C0, 3));
  g.setAttribute('aC1', new InstancedBufferAttribute(C1, 3));
  g.setAttribute('aArc', new InstancedBufferAttribute(arc, 4));
  g.setAttribute('aMeta', new InstancedBufferAttribute(meta, 2));
  g.instanceCount = n;
  return g;
}

export function lineMesh(rows, shared, tone) {
  const mesh = new Mesh(lineGeometry(rows, tone), lineMaterial(shared));
  mesh.frustumCulled = false;
  mesh.userData.segments = Math.floor(rows.length / SEG_STRIDE);
  return mesh;
}
