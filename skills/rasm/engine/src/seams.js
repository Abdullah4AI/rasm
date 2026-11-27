// Seam lines: the line where two parts meet or pass through each other.
//
// Mesh edges cannot give this line, because no edge exists there: a spout pushed into a kettle body, a rocker
// sunk into its housing, a pole standing in the ground. Without it the drawing has holes in its logic.
// So it is found on screen instead. One extra pass writes, per pixel, WHICH part is visible and how deep it is.
// A second pass marks a pixel where the visible part changes while the depth does not jump: two surfaces meeting.
// (Where the depth does jump, one part is simply in front of another, and that outline is already a contour line.)

import {
  WebGLRenderTarget, DepthTexture, UnsignedIntType, NearestFilter, ShaderMaterial, DoubleSide, Vector2, Vector3, Vector4,
  Mesh, BufferGeometry, Float32BufferAttribute, Scene, CustomBlending, NoBlending, OneFactor, OneMinusSrcAlphaFactor, AddEquation,
} from '../three.js';

const ID_VERT = /* glsl */ `
void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const ID_FRAG = /* glsl */ `
precision highp float;
uniform vec4 uId;       // r, g: the part's number in two bytes; b: its opacity; a: 0.5 + half of how strongly it hides (0 = background)
void main() { gl_FragColor = uId; }
`;

const SEAM_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uIds;
uniform sampler2D uDepth;
uniform vec2 uRes;
uniform float uStep;        // depth change of a 45 degree surface across one pixel
uniform float uWidth;       // line width in device pixels (1..3)
varying vec2 vUv;

vec4 idAt(vec2 p) { return texture2D(uIds, p / uRes); }
float depthAt(vec2 p) { return texture2D(uDepth, p / uRes).x; }
bool same(vec4 a, vec4 b) { return abs(a.r - b.r) + abs(a.g - b.g) < 0.5 / 255.0; }

// Is there a seam between pixel p and its neighbour p + d? Returns the opacity to draw it with, or 0.
float seam(vec2 p, vec2 d) {
  vec4 a = idAt(p), b = idAt(p + d);
  if (a.a < 0.25 || b.a < 0.25 || same(a, b)) return 0.0;      // background (alpha 0; a part is 0.5 or more), or the same part
  vec4 a2 = idAt(p - d), b2 = idAt(p + 2.0 * d);
  if (!same(a, a2) || !same(b, b2)) return 0.0;               // too thin to know the slope: stay silent
  float da = depthAt(p), db = depthAt(p + d);
  float sa = da - depthAt(p - d), sb = depthAt(p + 2.0 * d) - db;
  // where each surface would be at the boundary between the two pixels, if it carried on straight
  float gap = abs((da + 0.5 * sa) - (db - 0.5 * sb));
  float tol = 0.9 * uStep + 0.4 * (abs(sa) + abs(sb));
  if (gap >= tol) return 0.0;
  // A junction is a change of slope. Two parts lying in ONE plane (boxes joined into an L, a disc flush with a
  // top) have none: there the visible part only flips in patches, and drawing that would be speckle.
  vec2 e = d.yx;
  float ta = depthAt(p + e) - depthAt(p - e), tb = depthAt(p + d + e) - depthAt(p + d - e);
  if (abs(sa - sb) + 0.5 * abs(ta - tb) < 0.05 * uStep) return 0.0;
  return min(a.b, b.b);
}

void main() {
  vec2 p = floor(vUv * uRes) + 0.5;
  float s = 0.0;
  for (int k = 0; k < 3; k++) {
    if (float(k) >= uWidth) break;
    float o = float(k);
    s = max(s, seam(p - vec2(o, 0.0), vec2(1.0, 0.0)));
    s = max(s, seam(p - vec2(0.0, o), vec2(0.0, 1.0)));
  }
  gl_FragColor = vec4(s);      // a mask: where the seam is, and how opaque the two parts are
}
`;

// The mask is hard-edged (a pixel is on the seam or it is not), which would stair-step beside the smooth lines.
// The second pass softens it over the four neighbours and scales it so the line carries the width it was asked for.
const DRAW_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uMask;
uniform vec2 uRes;
uniform float uGain;
uniform vec3 uColor;
uniform float uAlpha;
varying vec2 vUv;
void main() {
  vec2 px = 1.0 / uRes;
  float m = 0.5 * texture2D(uMask, vUv).r
    + 0.125 * (texture2D(uMask, vUv + vec2(px.x, 0.0)).r + texture2D(uMask, vUv - vec2(px.x, 0.0)).r
             + texture2D(uMask, vUv + vec2(0.0, px.y)).r + texture2D(uMask, vUv - vec2(0.0, px.y)).r);
  float a = clamp(m * uGain, 0.0, 1.0) * uAlpha;
  if (a <= 0.003) discard;
  gl_FragColor = vec4(uColor * a, a);
}
`;

const FS_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export class SeamPass {
  constructor() {
    const depthTexture = new DepthTexture(1, 1, UnsignedIntType);
    depthTexture.minFilter = depthTexture.magFilter = NearestFilter;
    this.target = new WebGLRenderTarget(1, 1, { depthTexture, depthBuffer: true, minFilter: NearestFilter, magFilter: NearestFilter });
    this.idMaterial = new ShaderMaterial({ vertexShader: ID_VERT, fragmentShader: ID_FRAG, uniforms: { uId: { value: new Vector4(0, 0, 1, 1) } }, side: DoubleSide });
    this.idMaterial.isSeamId = true;
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.mask = new WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter });
    this.material = new ShaderMaterial({
      vertexShader: FS_VERT, fragmentShader: SEAM_FRAG,
      uniforms: {
        uIds: { value: this.target.texture }, uDepth: { value: depthTexture }, uRes: { value: new Vector2(1, 1) },
        uStep: { value: 1e-4 }, uWidth: { value: 1 },
      },
      depthTest: false, depthWrite: false, blending: NoBlending,
    });
    this.drawMaterial = new ShaderMaterial({
      vertexShader: FS_VERT, fragmentShader: DRAW_FRAG,
      uniforms: {
        uMask: { value: this.mask.texture }, uRes: { value: new Vector2(1, 1) }, uGain: { value: 1 },
        uColor: { value: new Vector3(0.5, 0.5, 0.5) }, uAlpha: { value: 1 },
      },
      depthTest: false, depthWrite: false, transparent: true,
      blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
      blendSrcAlpha: OneFactor, blendDstAlpha: OneMinusSrcAlphaFactor,
    });
    this.quad = new Mesh(g, this.material);
    this.quad.frustumCulled = false;
    this.scene = new Scene();
    this.scene.add(this.quad);
  }

  setSize(w, h) {
    this.target.setSize(w, h); this.mask.setSize(w, h);
    this.material.uniforms.uRes.value.set(w, h); this.drawMaterial.uniforms.uRes.value.set(w, h);
  }

  /**
   * Give a fill mesh its number. Call once per part. `opacity` is read each frame through the getter.
   * The alpha channel carries how strongly the part hides what is behind it (1 unless its author is fading it),
   * read from the part itself: lines behind a fading part are drawn through it by that much (lines.js).
   * @param {Mesh} mesh  @param {number} id  1..65535  @param {() => number} opacity
   */
  static tag(mesh, id, opacity) {
    const r = (id & 255) / 255, g = ((id >> 8) & 255) / 255;
    mesh.onBeforeRender = (renderer, scene, camera, geometry, material) => {
      if (!material.isSeamId) return;
      const occ = mesh.userData.part?.effOcc ?? 1;
      material.uniforms.uId.value.set(r, g, opacity(), 0.5 + 0.5 * Math.min(1, Math.max(0, occ)));
      material.uniformsNeedUpdate = true;
    };
  }

  /** The depth of the scene with no push-back, as a texture (also what stage guides are hidden by). */
  get depthTexture() { return this.target.depthTexture; }

  /** Pass 1: which part is visible at each pixel, and how deep. Always run; other passes read its depth. */
  renderIds(gl, scene, camera, layers) {
    camera.layers.set(layers[0]);
    for (const l of layers.slice(1)) camera.layers.enable(l);
    scene.overrideMaterial = this.idMaterial;
    gl.setRenderTarget(this.target);
    gl.setClearColor(0x000000, 0);
    gl.clear(true, true, false);
    gl.render(scene, camera);
    scene.overrideMaterial = null;
  }

  /**
   * Passes 2 and 3: find the seams and draw them into `into` (which already holds the fills).
   * @param look    { color:[r,g,b], alpha, width (css px), dpr, viewH (world units), cssH }
   */
  draw(gl, camera, into, look) {
    // 2. the mask: which pixels lie on a seam
    const u = this.material.uniforms;
    // one device pixel sideways is viewH / (cssH * dpr) world units; in depth-buffer units divide by the depth range
    u.uStep.value = look.viewH / (look.cssH * look.dpr) / Math.max(camera.far - camera.near, 1e-6);
    const want = look.width * look.dpr;                       // the line width asked for, in device pixels
    const px = Math.max(1, Math.min(3, Math.round(want)));    // the mask is this many whole pixels wide
    u.uWidth.value = px;
    this.quad.material = this.material;
    gl.setRenderTarget(this.mask);
    gl.setClearColor(0x000000, 0);
    gl.clear(true, false, false);
    gl.render(this.scene, camera);

    // 3. draw it, softened, in the crease tone
    const d = this.drawMaterial.uniforms;
    d.uGain.value = want / px;
    d.uColor.value.set(look.color[0], look.color[1], look.color[2]);
    d.uAlpha.value = look.alpha;
    this.quad.material = this.drawMaterial;
    gl.setRenderTarget(into);
    gl.render(this.scene, camera);
  }

  dispose() { this.target.dispose(); this.mask.dispose(); this.idMaterial.dispose(); this.material.dispose(); this.drawMaterial.dispose(); }
}
