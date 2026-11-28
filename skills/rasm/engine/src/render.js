// The frame pipeline. Five small passes, all in one WebGL context:
//
//   1. depth    occluding fills only, into a depth texture       -> what hides what
//               (a second one without the parts being faded, on frames that have any: those hide only in part)
//   2. colour   fills into a multisampled target (plate colour, tone ramps, accent)
//      seams    lines where two parts meet or pass through each other, found on screen (seams.js)
//   3. lines    every line mesh on top; each fragment reads pass 1 to decide visible / hidden
//   4. glow     accent parts into a small target (still occluded), blurred; and their whole silhouette, so the
//               glow is kept off parts that sit in front of the glowing one
//   5. present  scene + glow + grain (or the dot-matrix look) to the canvas
//
// Colours are display-referred sRGB all the way through: nothing is lit, so nothing is linearised.

import {
  WebGLRenderer, WebGLRenderTarget, DepthTexture, UnsignedIntType, NearestFilter, LinearFilter, MeshBasicMaterial,
  DoubleSide, ShaderMaterial, Mesh, BufferGeometry, Float32BufferAttribute, Scene, OrthographicCamera, Vector2, Vector3, Vector4,
  LinearSRGBColorSpace, NoBlending, Color,
} from '../three.js';

import { SeamPass } from './seams.js';

// fill: faces that hide what is behind. soft: faces that hide nothing. fade: faces of a part its author is fading
// this frame (they hide in proportion to their opacity). glow: accent faces that glow. line: every line mesh.
// hit: faces of invisible pointer targets, which no pass draws and only the pointer's ray meets.
export const LAYER = { fill: 0, line: 1, glow: 2, soft: 3, fade: 4, hit: 5 };

const FS_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const BLUR_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uTex;
uniform vec2 uStep;           // texel step * sigma/2
varying vec2 vUv;
void main() {
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  for (int i = -6; i <= 6; i++) {
    float x = float(i) * 0.5;
    float w = exp(-0.5 * x * x);
    acc += texture2D(uTex, vUv + uStep * float(i)) * w;
    wsum += w;
  }
  gl_FragColor = acc / wsum;
}
`;

const PRESENT_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uScene;
uniform sampler2D uGlow;
uniform sampler2D uGlowRaw;   // the glowing parts where they are visible, before the blur
uniform sampler2D uGlowSil;   // their whole silhouette, covered or not
uniform vec2 uRes;            // device px
uniform float uDpr;
uniform vec3 uGlowParams;     // strength, additive (1) or blend toward the glow colour (0), unused
uniform vec2 uGrain;          // amount, seed
uniform float uVignette;
uniform vec3 uPlate;
uniform float uPlateAlpha;
uniform float uMode;          // 0 normal, 1 dot matrix
uniform vec4 uDots;           // cell css px, min radius, max radius (fraction of cell), gamma
uniform vec3 uDotInk;
uniform vec3 uDotAccent;
uniform vec3 uPointer;        // x, y (device px, y up), radius css px. radius <= 0 = no pointer swell
varying vec2 vUv;

float hash21(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }

void main() {
  vec4 scene = texture2D(uScene, vUv);
  vec4 glow = texture2D(uGlow, vUv);
  vec3 col;
  float alpha;
  if (uMode < 0.5) {
    col = scene.rgb;
    alpha = scene.a;
    float g = uGlowParams.x;
    if (g > 0.0) {
      // The glow lands on the plate and on faces painted in the plate colour. A pixel that is already something else
      // (the accent part itself, a line) keeps its colour, so the hero is never bleached and neutral lines stay neutral.
      float keep = 1.0 - smoothstep(0.05, 0.22, length(col - uPlate * alpha));
      // A part that sits in front of the glowing one (a window on a lit body, a label on a key) is not lit by it:
      // inside the glowing part's silhouette, wherever something else covers it, there is no glow.
      keep *= 1.0 - clamp(texture2D(uGlowSil, vUv).r - texture2D(uGlowRaw, vUv).a, 0.0, 1.0);
      if (uGlowParams.y > 0.5) { col += glow.rgb * g * keep; alpha = max(alpha, min(1.0, glow.a * g * keep)); }
      else { float a = clamp(glow.a * g, 0.0, 1.0) * keep; col = col * (1.0 - a) + glow.rgb / max(glow.a, 1e-4) * a; alpha = max(alpha, a); }
    }
  } else {
    // Dot matrix: one dot per cell. The cell is averaged (4 x 4 taps), not point-sampled, so a thin line always
    // leaves its share of tone in every cell it crosses: outlines stay whole and busy areas become an even mass.
    float cell = uDots.x * uDpr;
    vec2 px = vUv * uRes;
    vec2 id = floor(px / cell);
    vec2 centre = (id + 0.5) * cell;
    vec3 far = dot(uPlate, vec3(0.3333)) > 0.5 ? vec3(0.0) : vec3(1.0);
    float span = max(length(far - uPlate), 1e-3);
    float diff = 0.0;
    for (int j = 0; j < 4; j++) {
      for (int i = 0; i < 4; i++) {
        vec4 s = texture2D(uScene, (id + (vec2(float(i), float(j)) + 0.5) / 4.0) * cell / uRes);
        diff += clamp(length(s.rgb - uPlate) / span, 0.0, 1.0);
      }
    }
    diff /= 16.0;
    vec4 gl = texture2D(uGlow, centre / uRes);
    float swell = 0.0;
    if (uPointer.z > 0.0) swell = 1.0 - smoothstep(0.0, uPointer.z * uDpr, length(centre - uPointer.xy));
    float tone = pow(diff, uDots.w);
    float r = mix(uDots.y, uDots.z, clamp(tone + swell * 0.35, 0.0, 1.0)) * cell;
    float d = length(px - centre);
    float dot_ = 1.0 - smoothstep(r - 0.6, r + 0.6, d);
    float accent = smoothstep(0.36, 0.44, gl.a);
    vec3 ink = mix(uDotInk, uDotAccent, accent);
    col = mix(uPlate, ink, dot_);
    alpha = mix(uPlateAlpha, 1.0, dot_);
    col *= alpha;
  }
  if (uGrain.x > 0.0) {
    float n = hash21(floor(gl_FragCoord.xy / max(uDpr, 1.0)) + uGrain.y) - 0.5;
    col += n * uGrain.x * alpha;
  }
  if (uVignette > 0.0) {
    vec2 q = vUv - 0.5;
    col *= 1.0 - uVignette * smoothstep(0.25, 0.85, length(q) * 1.25);
  }
  gl_FragColor = vec4(col, alpha);
}
`;

function fullscreen(fragmentShader, uniforms) {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const m = new ShaderMaterial({ vertexShader: FS_VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: NoBlending });
  const mesh = new Mesh(g, m);
  mesh.frustumCulled = false;
  const scene = new Scene();
  scene.add(mesh);
  return { scene, material: m };
}

export class Pipeline {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ samples?: number }} opts
   */
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.gl = new WebGLRenderer({
      canvas, antialias: false, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance',
    });
    this.gl.autoClear = false;
    this.gl.outputColorSpace = LinearSRGBColorSpace;
    this.gl.setClearColor(new Color(0, 0, 0), 0);
    this.samples = Math.min(opts.samples ?? 4, this.gl.capabilities.maxSamples || 0);

    const depthTexture = new DepthTexture(1, 1, UnsignedIntType);
    depthTexture.minFilter = depthTexture.magFilter = NearestFilter;
    this.depthRT = new WebGLRenderTarget(1, 1, { depthTexture, depthBuffer: true, minFilter: NearestFilter, magFilter: NearestFilter });
    this.sceneRT = new WebGLRenderTarget(1, 1, { samples: this.samples, depthBuffer: true, minFilter: LinearFilter, magFilter: LinearFilter });
    const solidDepth = new DepthTexture(1, 1, UnsignedIntType);
    solidDepth.minFilter = solidDepth.magFilter = NearestFilter;
    this.depthSolidRT = new WebGLRenderTarget(1, 1, { depthTexture: solidDepth, depthBuffer: true, minFilter: NearestFilter, magFilter: NearestFilter });
    this.glowMask = new WebGLRenderTarget(1, 1, { depthBuffer: true, minFilter: LinearFilter, magFilter: LinearFilter });
    this.glowSil = new WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter });
    this.glowA = new WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter });
    this.glowB = new WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter });

    this.depthMaterial = new MeshBasicMaterial({ colorWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 2 });
    // The glow pass draws the accent parts again over a depth pre-pass. Its occluders sit a little further back,
    // so an accent part always wins against its own depth and is still hidden by anything truly in front.
    this.glowDepthMaterial = new MeshBasicMaterial({ colorWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 3, polygonOffsetUnits: 8 });
    this.silMaterial = new MeshBasicMaterial({ color: 0xffffff, side: DoubleSide, depthTest: false, depthWrite: false });
    this.fsCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.blur = fullscreen(BLUR_FRAG, { uTex: { value: null }, uStep: { value: new Vector2() } });
    this.present = fullscreen(PRESENT_FRAG, {
      uScene: { value: null }, uGlow: { value: null }, uGlowRaw: { value: null }, uGlowSil: { value: null }, uRes: { value: new Vector2(1, 1) }, uDpr: { value: 1 },
      uGlowParams: { value: new Vector3(0, 1, 0) }, uGrain: { value: new Vector2(0, 0) }, uVignette: { value: 0 },
      uPlate: { value: new Vector3(1, 1, 1) }, uPlateAlpha: { value: 1 }, uMode: { value: 0 },
      uDots: { value: new Vector4(7, 0.06, 0.46, 0.8) }, uDotInk: { value: new Vector3(0, 0, 0) }, uDotAccent: { value: new Vector3(1, 0.5, 0) },
      uPointer: { value: new Vector3(0, 0, 0) },
    });
    this.seams = new SeamPass();
    this.seamLook = null;       // set by the figure: { color, alpha, width, viewH }; null switches seam lines off
    this.width = 1; this.height = 1; this.dpr = 1;
    this.info = { calls: 0, triangles: 0, ms: 0 };
  }

  /** CSS size and device pixel ratio. Returns true when anything changed. */
  setSize(cssW, cssH, dpr) {
    let w = Math.max(1, Math.round(cssW * dpr)), h = Math.max(1, Math.round(cssH * dpr));
    if (w === this.askedW && h === this.askedH && dpr === this.askedDpr) return false;
    this.askedW = w; this.askedH = h; this.askedDpr = dpr;
    this.gl.setPixelRatio(1);
    this.gl.setSize(w, h, false);
    // A browser caps the size of a drawing buffer (about 33 megapixels in Chrome). Past the cap it hands back a
    // smaller buffer without a word; keeping our targets at the asked size would show a magnified corner of the
    // picture. So draw at the size we were really given and say so.
    const ctx = this.gl.getContext();
    this.limited = null;
    if (ctx.drawingBufferWidth < w || ctx.drawingBufferHeight < h) {
      this.limited = { asked: [w, h], got: [ctx.drawingBufferWidth, ctx.drawingBufferHeight] };
      dpr *= Math.min(ctx.drawingBufferWidth / w, ctx.drawingBufferHeight / h);
      w = ctx.drawingBufferWidth; h = ctx.drawingBufferHeight;
      this.gl.setSize(w, h, false);
    }
    this.width = w; this.height = h; this.dpr = dpr; this.cssW = cssW; this.cssH = cssH;
    this.depthRT.setSize(w, h);
    this.depthSolidRT.setSize(w, h);
    this.sceneRT.setSize(w, h);
    this.seams.setSize(w, h);
    const gw = Math.max(1, Math.round(w / 4)), gh = Math.max(1, Math.round(h / 4));
    this.glowMask.setSize(gw, gh); this.glowSil.setSize(gw, gh); this.glowA.setSize(gw, gh); this.glowB.setSize(gw, gh);
    return true;
  }

  /**
   * @param {Scene} scene
   * @param {Camera} camera
   * @param {object} look  resolved style numbers: { plate:[r,g,b], plateAlpha, glow:{strength,radius,add}, grain, grainSeed,
   *                        vignette, dots:null|{cell,min,max,gamma,ink,accent}, pointer:[x,y,r]|null, hasGlow,
   *                        fading: some part is on LAYER.fade this frame }
   */
  render(scene, camera, look) {
    const gl = this.gl;
    const t0 = performance.now();
    gl.info.reset?.();
    gl.info.autoReset = false;

    // 1. depth: everything that hides, then (only on frames where a part is being faded) the same without those parts
    scene.overrideMaterial = this.depthMaterial;
    gl.setClearColor(0x000000, 0);
    if (look.fading) {
      camera.layers.set(LAYER.fill);
      gl.setRenderTarget(this.depthSolidRT);
      gl.clear(true, true, false);
      gl.render(scene, camera);
    }
    camera.layers.set(LAYER.fill);
    camera.layers.enable(LAYER.fade);
    gl.setRenderTarget(this.depthRT);
    gl.clear(true, true, false);
    gl.render(scene, camera);
    scene.overrideMaterial = null;

    // 2. colour
    gl.setRenderTarget(this.sceneRT);
    const dots = !!look.dots;
    const bgA = dots ? 1 : look.plateAlpha;
    gl.setClearColor(new Color(look.plate[0] * bgA, look.plate[1] * bgA, look.plate[2] * bgA), bgA);
    gl.clear(true, true, false);
    camera.layers.set(LAYER.fill);
    camera.layers.enable(LAYER.soft);
    camera.layers.enable(LAYER.fade);
    gl.render(scene, camera);

    // 2b. seam lines where parts meet or pass through each other (under the real lines, so those win)
    this.seams.renderIds(gl, scene, camera, [LAYER.fill, LAYER.fade]);
    if (this.seamLook && this.seamLook.alpha > 0) {
      this.seams.draw(gl, camera, this.sceneRT, { ...this.seamLook, dpr: this.dpr, cssH: this.cssH });
    }
    gl.setRenderTarget(this.sceneRT);

    // 3. lines
    camera.layers.set(LAYER.line);
    gl.render(scene, camera);

    // 4. glow
    const glowOn = look.hasGlow && (look.glow.strength > 0 || dots);
    if (glowOn) {
      gl.setRenderTarget(this.glowMask);
      gl.setClearColor(0x000000, 0);
      gl.clear(true, true, false);
      camera.layers.set(LAYER.fill);
      camera.layers.enable(LAYER.fade);
      scene.overrideMaterial = this.glowDepthMaterial;
      gl.render(scene, camera);
      scene.overrideMaterial = null;
      camera.layers.set(LAYER.glow);
      gl.render(scene, camera);
      // the same parts again with nothing in front of them: their whole silhouette
      gl.setRenderTarget(this.glowSil);
      gl.clear(true, false, false);
      scene.overrideMaterial = this.silMaterial;
      gl.render(scene, camera);
      scene.overrideMaterial = null;
      const sigma = Math.max(0.5, (look.glow.radius * this.dpr) / 4 / 2);
      const u = this.blur.material.uniforms;
      u.uTex.value = this.glowMask.texture; u.uStep.value.set((sigma * 0.5) / this.glowMask.width, 0);
      gl.setRenderTarget(this.glowA); gl.clear(true, false, false); gl.render(this.blur.scene, this.fsCamera);
      u.uTex.value = this.glowA.texture; u.uStep.value.set(0, (sigma * 0.5) / this.glowMask.height);
      gl.setRenderTarget(this.glowB); gl.clear(true, false, false); gl.render(this.blur.scene, this.fsCamera);
    } else {
      gl.setClearColor(0x000000, 0);
      gl.setRenderTarget(this.glowB); gl.clear(true, false, false);
      gl.setRenderTarget(this.glowMask); gl.clear(true, true, false);
      gl.setRenderTarget(this.glowSil); gl.clear(true, false, false);
    }

    // 5. present
    const p = this.present.material.uniforms;
    p.uScene.value = this.sceneRT.texture;
    p.uGlow.value = this.glowB.texture;
    p.uGlowRaw.value = this.glowMask.texture;
    p.uGlowSil.value = this.glowSil.texture;
    p.uRes.value.set(this.width, this.height);
    p.uDpr.value = this.dpr;
    p.uGlowParams.value.set(glowOn ? look.glow.strength : 0, look.glow.add ? 1 : 0, 0);
    p.uGrain.value.set(look.grain || 0, look.grainSeed || 0);
    p.uVignette.value = look.vignette || 0;
    p.uPlate.value.set(look.plate[0], look.plate[1], look.plate[2]);
    p.uPlateAlpha.value = look.plateAlpha;
    p.uMode.value = dots ? 1 : 0;
    if (dots) {
      p.uDots.value.set(look.dots.cell, look.dots.min, look.dots.max, look.dots.gamma);
      p.uDotInk.value.set(...look.dots.ink); p.uDotAccent.value.set(...look.dots.accent);
    }
    if (look.pointer) p.uPointer.value.set(look.pointer[0], look.pointer[1], look.pointer[2]); else p.uPointer.value.set(0, 0, 0);
    gl.setRenderTarget(null);
    gl.setClearColor(0x000000, 0);
    gl.clear(true, true, false);
    gl.render(this.present.scene, this.fsCamera);

    camera.layers.set(LAYER.fill);
    this.info = { calls: gl.info.render.calls, triangles: gl.info.render.triangles, ms: performance.now() - t0 };
  }

  dispose() {
    for (const rt of [this.depthRT, this.depthSolidRT, this.sceneRT, this.glowMask, this.glowSil, this.glowA, this.glowB]) rt.dispose();
    this.seams.dispose();
    this.depthMaterial.dispose(); this.glowDepthMaterial.dispose(); this.silMaterial.dispose(); this.blur.material.dispose(); this.present.material.dispose();
    this.gl.dispose();
  }
}
