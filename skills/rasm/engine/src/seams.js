// Seam lines: the line where two parts meet or pass through each other.
//
// Mesh edges cannot give this line, because no edge exists there: a spout pushed into a kettle body, a rocker
// sunk into its housing, a pole standing in the ground. Without it the drawing has holes in its logic.
// So it is found on screen instead. One extra pass writes, per pixel, WHICH part is visible and how deep it is.
// A second pass marks a pixel where the visible part changes while the depth does not jump: two surfaces meeting.
// (Where the depth does jump, one part is simply in front of another, and that outline is already a contour line.)

import {
  WebGLRenderTarget, DepthTexture, UnsignedIntType, NearestFilter, ShaderMaterial, DoubleSide, Vector2, Vector3, Vector4,
  Mesh, BufferGeometry, Float32BufferAttribute, Scene, CustomBlending, OneFactor, OneMinusSrcAlphaFactor, AddEquation,
} from '../three.js';

const ID_VERT = /* glsl */ `
void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const ID_FRAG = /* glsl */ `
precision highp float;
uniform vec4 uId;       // r, g: the part's number in two bytes; b: its opacity; a: 1
void main() { gl_FragColor = uId; }
`;

const SEAM_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uIds;
uniform sampler2D uDepth;
uniform vec2 uRes;
uniform float uStep;        // depth change of a 45 degree surface across one pixel
uniform float uWidth;       // line width in device pixels (1..3)
uniform vec3 uColor;
uniform float uAlpha;
varying vec2 vUv;

vec4 idAt(vec2 p) { return texture2D(uIds, p / uRes); }
float depthAt(vec2 p) { return texture2D(uDepth, p / uRes).x; }
bool same(vec4 a, vec4 b) { return abs(a.r - b.r) + abs(a.g - b.g) < 0.5 / 255.0; }

// Is there a seam between pixel p and its neighbour p + d? Returns the opacity to draw it with, or 0.
float seam(vec2 p, vec2 d) {
  vec4 a = idAt(p), b = idAt(p + d);
  if (a.a < 0.5 || b.a < 0.5 || same(a, b)) return 0.0;        // background, or the same part
  vec4 a2 = idAt(p - d), b2 = idAt(p + 2.0 * d);
  if (!same(a, a2) || !same(b, b2)) return 0.0;               // too thin to know the slope: stay silent
  float da = depthAt(p), db = depthAt(p + d);
  float sa = da - depthAt(p - d), sb = depthAt(p + 2.0 * d) - db;
  // where each surface would be at the boundary between the two pixels, if it carried on straight
  float gap = abs((da + 0.5 * sa) - (db - 0.5 * sb));
  float tol = 0.9 * uStep + 0.4 * (abs(sa) + abs(sb));
  return gap < tol ? min(a.b, b.b) : 0.0;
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
  if (s <= 0.0) discard;
  float a = s * uAlpha;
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
    this.material = new ShaderMaterial({
      vertexShader: FS_VERT, fragmentShader: SEAM_FRAG,
      uniforms: {
        uIds: { value: this.target.texture }, uDepth: { value: depthTexture }, uRes: { value: new Vector2(1, 1) },
        uStep: { value: 1e-4 }, uWidth: { value: 1 }, uColor: { value: new Vector3(0.5, 0.5, 0.5) }, uAlpha: { value: 1 },
      },
      depthTest: false, depthWrite: false, transparent: true,
      blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
      blendSrcAlpha: OneFactor, blendDstAlpha: OneMinusSrcAlphaFactor,
    });
    const quad = new Mesh(g, this.material);
    quad.frustumCulled = false;
    this.scene = new Scene();
    this.scene.add(quad);
  }

  setSize(w, h) { this.target.setSize(w, h); this.material.uniforms.uRes.value.set(w, h); }

  /**
   * Give a fill mesh its number. Call once per part. `opacity` is read each frame through the getter.
   * @param {Mesh} mesh  @param {number} id  1..65535  @param {() => number} opacity
   */
  static tag(mesh, id, opacity) {
    const r = (id & 255) / 255, g = ((id >> 8) & 255) / 255;
    mesh.onBeforeRender = (renderer, scene, camera, geometry, material) => {
      if (!material.isSeamId) return;
      material.uniforms.uId.value.set(r, g, opacity(), 1);
      material.uniformsNeedUpdate = true;
    };
  }

  /**
   * @param gl      THREE.WebGLRenderer
   * @param scene   the figure's scene; `fillLayer` selects the occluding fills
   * @param into    the render target the seam lines are drawn into (already holding the fills)
   * @param look    { color:[r,g,b], alpha, width (css px), dpr, viewH (world units), cssH }
   */
  render(gl, scene, camera, fillLayer, into, look) {
    camera.layers.set(fillLayer);
    scene.overrideMaterial = this.idMaterial;
    gl.setRenderTarget(this.target);
    gl.setClearColor(0x000000, 0);
    gl.clear(true, true, false);
    gl.render(scene, camera);
    scene.overrideMaterial = null;

    const u = this.material.uniforms;
    // one device pixel sideways is viewH / (cssH * dpr) world units; in depth-buffer units divide by the depth range
    u.uStep.value = look.viewH / (look.cssH * look.dpr) / Math.max(camera.far - camera.near, 1e-6);
    u.uWidth.value = Math.max(1, Math.min(3, Math.round(look.width * look.dpr)));
    u.uColor.value.set(look.color[0], look.color[1], look.color[2]);
    u.uAlpha.value = look.alpha;
    gl.setRenderTarget(into);
    gl.render(this.scene, camera);
  }

  dispose() { this.target.dispose(); this.idMaterial.dispose(); this.material.dispose(); }
}
