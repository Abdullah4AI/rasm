// Union, difference and intersection of two simple closed outlines (lists of [x, y] points).
//
// The method is Greiner and Hormann's: find where the two outlines cross, mark at each crossing whether an outline
// goes into the other or comes out of it, then walk from crossing to crossing, changing outline at each one.
//
// That method is exact when the outlines really cross and helpless when they only touch: an edge lying along
// another edge, a corner resting on a side. Those are what an author writes most (a notch flush with the top of a
// plate, a bar that shares a side with a block), so the second outline is first grown by a hair. Flush contacts
// become real overlaps, the topology is read from the grown outline, and the points that are kept are the
// author's own; only the crossing points are new. Growing alone leaves one case open: a corner that lies ON an edge
// of the other outline and slides along it (a circle centred on the corner of a plate). So the grown outline is
// also nudged sideways by less than it was grown, in a different direction at each attempt. If a contact is still
// undecidable after that, the answer is `null` and the caller says so in words: a clean result or an error,
// never a guess.

/** Twice the distance at which the mesher welds two points, as a share of a shape's diagonal (edges.js: defaultWeld). */
export const MESH_WELD = 4e-5;

const orient = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);

export function loopArea(pts) {
  let a = 0;
  for (let i = 0, n = pts.length; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}

export function insideLoop(p, loop) {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i], b = loop[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

const distToSegment = (p, a, b) => {
  const vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy;
  const t = l2 > 0 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - vx * t, p[1] - a[1] - vy * t);
};

const boxOf = (loops) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const l of loops) for (const [x, y] of l) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
};

/** Every corner of a counter-clockwise loop pushed outward by d (a mitre, capped at sharp corners). Same points, same order. */
function grown(loop, d) {
  const n = loop.length, out = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = loop[(i + n - 1) % n], b = loop[i], c = loop[(i + 1) % n];
    const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, l2 = Math.hypot(c[0] - b[0], c[1] - b[1]) || 1;
    const n1x = (b[1] - a[1]) / l1, n1y = -(b[0] - a[0]) / l1, n2x = (c[1] - b[1]) / l2, n2y = -(c[0] - b[0]) / l2;
    const k = 1 + n1x * n2x + n1y * n2y;
    const s = k > 0.125 ? 1 / k : 8;
    out[i] = [b[0] + (n1x + n2x) * s * d, b[1] + (n1y + n2y) * s * d];
  }
  return out;
}

/**
 * A loop made fit for meshing: no point nearer than r to the one before it (the mesher would weld them), no spike
 * whose two sides lie within r of each other, and no point within `flat` of the line through its neighbours.
 */
function tidy(loop, r, flat) {
  let pts = loop.slice();
  for (let pass = 0; pass < 8; pass++) {
    const out = [];
    for (const p of pts) { const q = out[out.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > r) out.push(p); }
    while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= r) out.pop();
    const kept = [];
    for (let i = 0; i < out.length; i++) {
      const a = out[(i + out.length - 1) % out.length], b = out[i], c = out[(i + 1) % out.length];
      const len2 = (c[0] - a[0]) ** 2 + (c[1] - a[1]) ** 2;
      if (out.length > 3 && len2 <= r * r) continue;                       // the tip of a spike with no width
      // on the segment from a to c (not beyond it: a corner folded back is not "flat")
      const along = (b[0] - a[0]) * (c[0] - a[0]) + (b[1] - a[1]) * (c[1] - a[1]);
      if (out.length > 3 && along > 0 && along < len2 && distToSegment(b, a, c) < flat) continue;
      kept.push(b);
    }
    const same = kept.length === pts.length;
    pts = kept;
    if (same) break;
  }
  return pts;
}

/**
 * One attempt with the second outline grown by `d` and nudged by `shift`. Returns { loops } (possibly empty),
 * { none, aInB, bInA } when the outlines do not cross, or null when a corner of one lies on the other and the
 * topology cannot be read.
 */
function attempt(a, b, op, d, tol, shift) {
  const bg = grown(b, d).map(([x, y]) => [x + shift[0], y + shift[1]]);
  const na = a.length, nb = b.length;
  // boxes of b's edges, for a quick "cannot meet"
  const eb = new Array(nb);
  for (let j = 0; j < nb; j++) {
    const p = bg[j], q = bg[(j + 1) % nb];
    eb[j] = [Math.min(p[0], q[0]) - tol, Math.min(p[1], q[1]) - tol, Math.max(p[0], q[0]) + tol, Math.max(p[1], q[1]) + tol];
  }
  const onA = Array.from({ length: na }, () => []), onB = Array.from({ length: nb }, () => []);
  const crossings = [];
  for (let i = 0; i < na; i++) {
    const a0 = a[i], a1 = a[(i + 1) % na];
    const ax0 = Math.min(a0[0], a1[0]), ay0 = Math.min(a0[1], a1[1]), ax1 = Math.max(a0[0], a1[0]), ay1 = Math.max(a0[1], a1[1]);
    for (let j = 0; j < nb; j++) {
      const e = eb[j];
      if (ax1 < e[0] || ax0 > e[2] || ay1 < e[1] || ay0 > e[3]) continue;
      const b0 = bg[j], b1 = bg[(j + 1) % nb];
      // a corner resting on the other outline: undecidable at this size of growth
      if (distToSegment(a0, b0, b1) <= tol || distToSegment(b0, a0, a1) <= tol) return null;
      const d1 = orient(b0, b1, a0), d2 = orient(b0, b1, a1), d3 = orient(a0, a1, b0), d4 = orient(a0, a1, b1);
      if ((d1 > 0) === (d2 > 0) || (d3 > 0) === (d4 > 0)) continue;
      const t = d1 / (d1 - d2), u = d3 / (d3 - d4);
      // Where the result turns from one outline to the other: the point where the author's own two edges meet
      // (their lines, so that a flush or axis-aligned cut gives the exact corner). Two edges that meet at a very
      // flat angle have no well-defined meeting point at this precision: there the crossing found on the grown
      // outline is used, moved back by the growth and the nudge.
      const o0 = b[j], o1 = b[(j + 1) % nb];
      const ux = a1[0] - a0[0], uy = a1[1] - a0[1], vx = o1[0] - o0[0], vy = o1[1] - o0[1];
      const den = ux * vy - uy * vx, len = Math.hypot(vx, vy) || 1;
      let p;
      if (Math.abs(den) > 0.05 * Math.hypot(ux, uy) * len) {
        const s = ((o0[0] - a0[0]) * vy - (o0[1] - a0[1]) * vx) / den;
        p = [a0[0] + ux * s, a0[1] + uy * s];
      } else p = [a0[0] + ux * t - ((b1[1] - b0[1]) / len) * d - shift[0], a0[1] + uy * t + ((b1[0] - b0[0]) / len) * d - shift[1]];
      const x = { p, t, u, done: false, aEnters: false, bEnters: false, ia: -1, ib: -1 };
      crossings.push(x); onA[i].push(x); onB[j].push(x);
    }
  }
  if (!crossings.length) return { none: true, aInB: insideLoop(a[0], bg), bInA: insideLoop(bg[0], a) };
  if (crossings.length % 2) return null;

  // the two outlines as lists of corners and crossings, in order
  const la = [], lb = [];
  for (let i = 0; i < na; i++) { la.push({ p: a[i], x: null }); for (const x of onA[i].sort((m, n) => m.t - n.t)) { x.ia = la.length; la.push({ p: x.p, x }); } }
  for (let j = 0; j < nb; j++) { lb.push({ p: b[j], x: null }); for (const x of onB[j].sort((m, n) => m.u - n.u)) { x.ib = lb.length; lb.push({ p: x.p, x }); } }
  let inB = insideLoop(a[0], bg), inA = insideLoop(bg[0], a);
  for (const it of la) if (it.x) { it.x.aEnters = !inB; inB = !inB; }
  for (const it of lb) if (it.x) { it.x.bEnters = !inA; inA = !inA; }
  // two outlines that run the same way round: where one goes in, the other comes out. Anything else is a misread.
  for (const x of crossings) if (x.aEnters === x.bEnters) return null;

  const keepInside = op === 'inter';              // which runs of a are kept: those inside b, or those outside
  const step = op === 'diff' ? lb.length - 1 : 1;  // b is walked backward for a difference
  const loops = [];
  for (const start of crossings) {
    if (start.done || start.aEnters !== keepInside) continue;
    const out = [];
    let x = start, guard = 0;
    do {
      x.done = true;
      out.push(x.p);
      let i = (x.ia + 1) % la.length;
      while (!la[i].x) { out.push(la[i].p); i = (i + 1) % la.length; }
      const y = la[i].x;
      out.push(y.p);
      let j = (y.ib + step) % lb.length;
      while (!lb[j].x) { out.push(lb[j].p); j = (j + step) % lb.length; }
      x = lb[j].x;
      if (++guard > crossings.length + 1) return null;
    } while (x !== start);
    loops.push(out);
  }
  return { loops };
}

/**
 * a and b: simple outlines, any winding. op: 'union' | 'diff' (a minus b) | 'inter'.
 * @returns {{ outer: number[][][], holes: number[][][] } | { none: true, aInB: boolean, bInA: boolean } | null}
 *   outer: the pieces of the result (counter-clockwise); holes: enclosed gaps inside them (clockwise);
 *   none: the outlines do not cross (one may lie inside the other); null: they touch in a way that cannot be decided.
 */
export function combine(a, b, op) {
  if (loopArea(a) < 0) a = a.slice().reverse();
  if (loopArea(b) < 0) b = b.slice().reverse();
  const [x0, y0, x1, y1] = boxOf([a, b]);
  const size = Math.max(x1 - x0, y1 - y0, 1e-300);
  const far = Math.max(Math.abs(x0), Math.abs(y0), Math.abs(x1), Math.abs(y1));
  const unit = 1e-7 * size + 4e-13 * far;          // the hair b is grown by; coordinates far from 0 need a thicker one
  // Points closer than this are one point to the mesher (it welds at 1/50000 of a solid's size), so they are made
  // one point here, where it can be done without tearing anything.
  const weld = MESH_WELD * Math.hypot(x1 - x0, y1 - y0);
  // growth, and the direction of the sideways nudge (always shorter than the growth, so flush edges still overlap)
  for (const [k, sx, sy] of [[1, 0.37, 0.23], [2.7, -0.29, 0.41], [0.37, 0.19, -0.43], [7.3, -0.47, -0.11], [1.9, 0.07, 0.49]]) {
    const d = unit * k;
    const r = attempt(a, b, op, d, d * 1e-3, [sx * d, sy * d]);
    if (!r) continue;
    if (r.none) return r;
    const outer = [], holes = [];
    for (const l of r.loops) {
      const t = tidy(l, weld, unit * 3);
      if (t.length < 3) continue;
      const area = loopArea(t);
      if (Math.abs(area) < weld * weld) continue;              // a sliver left where two edges ran side by side
      (area > 0 ? outer : holes).push(t);
    }
    return { outer, holes };
  }
  return null;
}
