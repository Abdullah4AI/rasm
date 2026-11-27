// 2D outlines ("footprints" and "profiles"). A Shape2 is one outer loop plus holes, as plain [x, y] points.
// Everything here is pure maths with no three.js, so Node can test it.
//
// Conventions: the outer loop runs counter-clockwise, holes clockwise. Shapes are centred on the origin unless
// the maker says otherwise. Shape2 is immutable: every method returns a new shape.

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

export function signedArea(pts) {
  let a = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** Drop repeated points (including a closing point equal to the first) and exactly collinear runs. */
export function cleanLoop(pts, eps = 1e-9) {
  const out = [];
  for (const p of pts) {
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) throw new Error(`rasm: a shape point is not a finite number: [${p}]`);
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > eps) out.push([p[0], p[1]]);
  }
  while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= eps) out.pop();
  return out;
}

const ccw = (pts) => (signedArea(pts) < 0 ? pts.slice().reverse() : pts);
const cw = (pts) => (signedArea(pts) > 0 ? pts.slice().reverse() : pts);

export class Shape2 {
  /** @param {number[][]} outer  @param {number[][][]} holes */
  constructor(outer, holes = []) {
    const o = cleanLoop(outer);
    if (o.length < 3) throw new Error(`rasm: a shape needs at least 3 distinct points, got ${o.length}.`);
    if (Math.abs(signedArea(o)) < 1e-12) throw new Error('rasm: a shape has zero area (all its points are on one line).');
    this.outer = ccw(o);
    this.holes = holes.map((h) => cw(cleanLoop(h))).filter((h) => h.length >= 3);
    Object.freeze(this);
  }

  /** Cut `shape` out of this one, with its origin moved to (x, y). */
  hole(shape, x = 0, y = 0) {
    const h = shape.outer.map(([px, py]) => [px + x, py + y]);
    return new Shape2(this.outer, [...this.holes, h]);
  }

  map(fn) { return new Shape2(this.outer.map(fn), this.holes.map((h) => h.map(fn))); }
  translate(x, y) { return this.map(([px, py]) => [px + x, py + y]); }
  rotate(deg) { const c = Math.cos(deg * DEG), s = Math.sin(deg * DEG); return this.map(([x, y]) => [x * c - y * s, x * s + y * c]); }
  scale(sx, sy = sx) { return this.map(([x, y]) => [x * sx, y * sy]); }
  mirror() { return this.map(([x, y]) => [-x, y]); }

  /** Grow (d > 0) or shrink (d < 0) the outline. Holes move the opposite way. Meant for small d on tidy shapes. */
  offset(d) {
    return new Shape2(insetLoop(this.outer, -d), this.holes.map((h) => insetLoop(h, -d)));
  }

  bounds() {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of this.outer) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
  }

  /** Move the shape so its bounding box is centred on the origin. */
  center() { const b = this.bounds(); return this.translate(-b.cx, -b.cy); }

  get area() { return signedArea(this.outer) + this.holes.reduce((a, h) => a + signedArea(h), 0); }
  get perimeter() { return loopLength(this.outer); }
  get loops() { return [this.outer, ...this.holes]; }
}

export function loopLength(pts) {
  let l = 0;
  for (let i = 0, n = pts.length; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; l += Math.hypot(q[0] - p[0], q[1] - p[1]); }
  return l;
}

/**
 * Move every vertex of a closed loop into the material by `d` (mitre offset). Works for outer loops (CCW) and
 * holes (CW) alike, because "into the material" is always to the left of the direction of travel.
 */
export function insetLoop(pts, d) {
  if (d === 0) return pts.map((p) => [p[0], p[1]]);
  const n = pts.length;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const p = pts[(i + n - 1) % n], c = pts[i], q = pts[(i + 1) % n];
    let ax = c[0] - p[0], ay = c[1] - p[1], bx = q[0] - c[0], by = q[1] - c[1];
    const la = Math.hypot(ax, ay) || 1, lb = Math.hypot(bx, by) || 1;
    ax /= la; ay /= la; bx /= lb; by /= lb;
    // left normals
    const n1x = -ay, n1y = ax, n2x = -by, n2y = bx;
    let mx = n1x + n2x, my = n1y + n2y;
    const denom = 1 + n1x * n2x + n1y * n2y;
    if (denom < 0.12) { // nearly a hairpin: fall back to one normal, do not shoot the mitre to infinity
      mx = n1x; my = n1y;
    } else { mx /= denom; my /= denom; }
    out[i] = [c[0] + mx * d, c[1] + my * d];
  }
  return out;
}

// ---------------------------------------------------------------- makers

export function rect(w, h) {
  return new Shape2([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]);
}

/** Rounded rectangle. `r` is one radius or four: [bottom-left, bottom-right, top-right, top-left]. */
export function rrect(w, h, r = 0, seg = 8) {
  const max = Math.min(w, h) / 2;
  const rs = (Array.isArray(r) ? r : [r, r, r, r]).map((v) => Math.max(0, Math.min(v, max)));
  const corners = [
    [-w / 2 + rs[0], -h / 2 + rs[0], rs[0], 180],
    [w / 2 - rs[1], -h / 2 + rs[1], rs[1], 270],
    [w / 2 - rs[2], h / 2 - rs[2], rs[2], 0],
    [-w / 2 + rs[3], h / 2 - rs[3], rs[3], 90],
  ];
  const pts = [];
  for (const [cx, cy, rad, a0] of corners) {
    if (rad <= 1e-9) { pts.push([cx, cy]); continue; }
    for (let i = 0; i <= seg; i++) {
      const a = (a0 + (90 * i) / seg) * DEG;
      pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]);
    }
  }
  return new Shape2(pts);
}

export function circle(r, seg = 48) { return ellipse(r, r, seg); }

export function ellipse(rx, ry, seg = 48) {
  const pts = [];
  for (let i = 0; i < seg; i++) { const a = (i / seg) * TAU; pts.push([Math.cos(a) * rx, Math.sin(a) * ry]); }
  return new Shape2(pts);
}

/** Regular polygon with `n` sides inscribed in radius `r`; `rot` in degrees (0 puts a vertex on +x). */
export function ngon(n, r, rot = 0) {
  const pts = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * TAU + rot * DEG; pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
  return new Shape2(pts);
}

export function star(n, r1, r2, rot = 90) {
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const a = (i / (n * 2)) * TAU + rot * DEG, r = i % 2 ? r2 : r1;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return new Shape2(pts);
}

/** A stadium: a rectangle with fully round ends. */
export function pill(w, h, seg = 12) { return rrect(w, h, Math.min(w, h) / 2, seg); }

/** A flat ring: a circle with a round hole. */
export function ring(r1, r2, seg = 48) { return circle(Math.max(r1, r2), seg).hole(circle(Math.min(r1, r2), seg)); }

/** Pie slice or annular sector from angle a0 to a1 (degrees, counter-clockwise). r0 = 0 gives a pie slice. */
export function sector(r, a0, a1, r0 = 0, seg = 32) {
  const n = Math.max(2, Math.ceil((seg * Math.abs(a1 - a0)) / 360));
  const pts = [];
  for (let i = 0; i <= n; i++) { const a = (a0 + ((a1 - a0) * i) / n) * DEG; pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
  if (r0 > 0) for (let i = n; i >= 0; i--) { const a = (a0 + ((a1 - a0) * i) / n) * DEG; pts.push([Math.cos(a) * r0, Math.sin(a) * r0]); }
  else pts.push([0, 0]);
  return new Shape2(pts);
}

/** Gear outline: `teeth` teeth, outer radius `r`, tooth depth `depth`. */
export function gear(teeth, r, depth = r * 0.18, seg = 3) {
  const pts = [];
  const step = TAU / teeth;
  for (let i = 0; i < teeth; i++) {
    const a = i * step;
    const marks = [[0.0, r - depth], [0.18, r - depth], [0.3, r], [0.7, r], [0.82, r - depth]];
    for (const [f, rad] of marks) pts.push([Math.cos(a + f * step) * rad, Math.sin(a + f * step) * rad]);
  }
  return new Shape2(pts);
}

/**
 * Any polygon from points. `round` fillets every corner with that radius (or pass an array, one radius per point).
 */
export function poly(points, { round = 0, seg = 6 } = {}) {
  const pts = cleanLoop(points);
  if (!round || (Array.isArray(round) && round.every((r) => !r))) return new Shape2(pts);
  return new Shape2(roundCorners(ccw(pts), round, seg));
}

/** Replace each corner of a closed polygon with an arc of radius r (clamped to fit the two edges). */
export function roundCorners(pts, round, seg = 6) {
  const n = pts.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = pts[(i + n - 1) % n], c = pts[i], q = pts[(i + 1) % n];
    let r = Array.isArray(round) ? round[i] || 0 : round;
    const ax = p[0] - c[0], ay = p[1] - c[1], bx = q[0] - c[0], by = q[1] - c[1];
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    const cos = (ax * bx + ay * by) / (la * lb);
    const ang = Math.acos(Math.max(-1, Math.min(1, cos)));
    if (r <= 1e-9 || ang < 1e-3 || Math.PI - ang < 1e-3) { out.push([c[0], c[1]]); continue; }
    const t = Math.tan(ang / 2);
    let dist = r / t;                                   // distance from the corner to each tangent point
    const lim = Math.min(la, lb) * 0.5;
    if (dist > lim) { dist = lim; r = dist * t; }
    const ux = ax / la, uy = ay / la, vx = bx / lb, vy = by / lb;
    const t1 = [c[0] + ux * dist, c[1] + uy * dist], t2 = [c[0] + vx * dist, c[1] + vy * dist];
    const bis = [ux + vx, uy + vy];
    const bl = Math.hypot(bis[0], bis[1]) || 1;
    const centre = [c[0] + (bis[0] / bl) * (r / Math.sin(ang / 2)), c[1] + (bis[1] / bl) * (r / Math.sin(ang / 2))];
    let a1 = Math.atan2(t1[1] - centre[1], t1[0] - centre[0]);
    let a2 = Math.atan2(t2[1] - centre[1], t2[0] - centre[0]);
    let da = a2 - a1;
    while (da > Math.PI) da -= TAU;
    while (da < -Math.PI) da += TAU;
    const steps = Math.max(1, Math.round((seg * Math.abs(da)) / (Math.PI / 2)));
    for (let k = 0; k <= steps; k++) { const a = a1 + (da * k) / steps; out.push([centre[0] + Math.cos(a) * r, centre[1] + Math.sin(a) * r]); }
  }
  return cleanLoop(out);
}

// ---------------------------------------------------------------- SVG path data

/**
 * Parse SVG path data into loops of points. Supports M L H V C S Q T A Z, absolute and relative.
 * @returns {number[][][]} one array of [x, y] per subpath (open subpaths are returned as they are)
 */
export function parsePath(d, { curveSeg = 14 } = {}) {
  const tokens = String(d).match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
  let i = 0;
  const num = () => {
    const v = parseFloat(tokens[i++]);
    if (!Number.isFinite(v)) throw new Error(`rasm: bad number in SVG path near "${tokens.slice(Math.max(0, i - 3), i + 1).join(' ')}".`);
    return v;
  };
  const loops = [];
  let cur = null, x = 0, y = 0, sx = 0, sy = 0, cmd = '', lcx = 0, lcy = 0, lastCmd = '';
  const start = (px, py) => { cur = [[px, py]]; loops.push(cur); sx = px; sy = py; };
  const lineTo = (px, py) => { if (!cur) start(x, y); cur.push([px, py]); };
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
    else if (!cmd) throw new Error('rasm: SVG path data must start with a command letter.');
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (C === 'M') { x = num() + ox; y = num() + oy; start(x, y); cmd = rel ? 'l' : 'L'; }
    else if (C === 'L') { x = num() + ox; y = num() + oy; lineTo(x, y); }
    else if (C === 'H') { x = num() + ox; lineTo(x, y); }
    else if (C === 'V') { y = num() + oy; lineTo(x, y); }
    else if (C === 'Z') { x = sx; y = sy; cur = null; }
    else if (C === 'C' || C === 'S') {
      let x1, y1;
      if (C === 'C') { x1 = num() + ox; y1 = num() + oy; }
      else if ('CS'.includes(lastCmd)) { x1 = 2 * x - lcx; y1 = 2 * y - lcy; } else { x1 = x; y1 = y; }
      const x2 = num() + ox, y2 = num() + oy, ex = num() + ox, ey = num() + oy;
      for (let k = 1; k <= curveSeg; k++) {
        const t = k / curveSeg, m = 1 - t;
        lineTo(m * m * m * x + 3 * m * m * t * x1 + 3 * m * t * t * x2 + t * t * t * ex,
          m * m * m * y + 3 * m * m * t * y1 + 3 * m * t * t * y2 + t * t * t * ey);
      }
      lcx = x2; lcy = y2; x = ex; y = ey;
    } else if (C === 'Q' || C === 'T') {
      let x1, y1;
      if (C === 'Q') { x1 = num() + ox; y1 = num() + oy; }
      else if ('QT'.includes(lastCmd)) { x1 = 2 * x - lcx; y1 = 2 * y - lcy; } else { x1 = x; y1 = y; }
      const ex = num() + ox, ey = num() + oy;
      for (let k = 1; k <= curveSeg; k++) {
        const t = k / curveSeg, m = 1 - t;
        lineTo(m * m * x + 2 * m * t * x1 + t * t * ex, m * m * y + 2 * m * t * y1 + t * t * ey);
      }
      lcx = x1; lcy = y1; x = ex; y = ey;
    } else if (C === 'A') {
      const rx0 = Math.abs(num()), ry0 = Math.abs(num()), phi = num() * DEG, large = num() !== 0, sweep = num() !== 0;
      const ex = num() + ox, ey = num() + oy;
      arcTo(x, y, rx0, ry0, phi, large, sweep, ex, ey, curveSeg).forEach(([px, py]) => lineTo(px, py));
      x = ex; y = ey;
    } else throw new Error(`rasm: SVG path command "${cmd}" is not supported.`);
    lastCmd = C;
  }
  return loops;
}

function arcTo(x0, y0, rx, ry, phi, large, sweep, x1, y1, seg) {
  if (rx === 0 || ry === 0) return [[x1, y1]];
  const c = Math.cos(phi), s = Math.sin(phi);
  const dx = (x0 - x1) / 2, dy = (y0 - y1) / 2;
  const xp = c * dx + s * dy, yp = -s * dx + c * dy;
  const lam = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lam > 1) { const k = Math.sqrt(lam); rx *= k; ry *= k; }
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
  const den = rx * rx * yp * yp + ry * ry * xp * xp;
  let co = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) co = -co;
  const cxp = (co * rx * yp) / ry, cyp = (-co * ry * xp) / rx;
  const cx = c * cxp - s * cyp + (x0 + x1) / 2, cy = s * cxp + c * cyp + (y0 + y1) / 2;
  const ang = (ux, uy, vx, vy) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const a0 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let da = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!sweep && da > 0) da -= TAU; else if (sweep && da < 0) da += TAU;
  const n = Math.max(2, Math.ceil((seg * 2 * Math.abs(da)) / Math.PI));
  const out = [];
  for (let k = 1; k <= n; k++) {
    const a = a0 + (da * k) / n;
    out.push([cx + rx * Math.cos(a) * c - ry * Math.sin(a) * s, cy + rx * Math.cos(a) * s + ry * Math.sin(a) * c]);
  }
  return out;
}

/**
 * A shape from SVG path data. The largest loop is the outline and every loop inside it becomes a hole.
 * SVG's y axis points down, so the result is flipped upright unless `flipY: false`.
 * `size` scales the shape so its larger side is that long; `center` (default true) centres it on the origin.
 */
export function path(d, { curveSeg = 14, flipY = true, center = true, size = 0 } = {}) {
  let loops = parsePath(d, { curveSeg }).map((l) => cleanLoop(l)).filter((l) => l.length >= 3);
  if (!loops.length) throw new Error('rasm: the SVG path has no closed area to build a shape from.');
  if (flipY) loops = loops.map((l) => l.map(([x, y]) => [x, -y]));
  loops.sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)));
  let shape = new Shape2(loops[0], loops.slice(1).filter((l) => pointInLoop(l[0], loops[0])));
  if (center) shape = shape.center();
  if (size > 0) { const b = shape.bounds(); shape = shape.scale(size / Math.max(b.w, b.h)); }
  return shape;
}

export function pointInLoop(p, loop) {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i], b = loop[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
