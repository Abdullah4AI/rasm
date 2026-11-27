// lathe, sphere, dome, cone, torus, capsule, wedge, sweep, tube: closed manifolds with the right volume.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as S2 from '../../skills/rasm/engine/src/shapes.js';
import * as S3 from '../../skills/rasm/engine/src/solids.js';
import { analyze } from '../../skills/rasm/engine/src/edges.js';
import { BoxGeometry, SphereGeometry } from '../../skills/rasm/engine/three.js';
import { mulberry32, close, near, assertClosed, signedVolume, topology, TAU, DEG } from './helpers.mjs';

const kappa = (n) => (n / 2) * Math.sin(TAU / n);                      // area of a regular n-gon of circumradius 1
/** Exact volume of a revolved profile whose cross-sections are regular n-gons (a stack of frustums). */
const latheVolume = (profile, seg, closed = false) => {
  let pts = profile.map((p) => [...p]);
  if (closed) pts.push(pts[0]);
  let v = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [r0, z0] = pts[i], [r1, z1] = pts[i + 1];
    v += ((z1 - z0) * (r0 * r0 + r0 * r1 + r1 * r1)) / 3;
  }
  return Math.abs(v) * kappa(seg);
};
const pathLength = (pts, closed = false) => {
  let l = 0;
  for (let i = 0; i + 1 < pts.length; i++) l += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1], pts[i + 1][2] - pts[i][2]);
  if (closed) l += Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1], pts[0][2] - pts[pts.length - 1][2]);
  return l;
};
const extent = (geo) => { const b = S3.geoBounds(geo); return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]; };

test('lathe: random profiles are closed manifolds with the volume of their stack of frustums', () => {
  const rng = mulberry32(61);
  for (let k = 0; k < 300; k++) {
    const n = rng.int(2, 14);
    let z = rng.range(-2, 2);
    let profile = Array.from({ length: n }, () => { z += rng.range(0.05, 1); return [rng.range(0.05, 3), z]; });
    if (rng() < 0.3) profile[0][0] = 0;                                 // starts on the axis: a point, no bottom cap
    if (rng() < 0.3 && (n > 2 || profile[0][0] > 0)) profile[n - 1][0] = 0;
    if (rng() < 0.2 && n > 3) { profile[1][1] = profile[2][1]; }        // a flat step
    if (rng() < 0.2 && n > 3) { profile[2][0] = profile[1][0]; }        // a straight wall
    if (rng() < 0.5) profile = profile.reverse();                       // top to bottom is just as good
    const seg = rng.int(3, 64);
    const what = `#${k} seg ${seg} ${JSON.stringify(profile)}`;
    const geo = S3.lathe(profile, { seg });
    const { volume } = assertClosed(geo, what);
    near(volume, latheVolume(profile, seg), 3e-5, what);
    assert.deepEqual(geo.rims, []);
    const b = S3.geoBounds(geo);
    close(b.min[2], Math.min(...profile.map((p) => p[1])), 1e-5, what);
    close(b.max[2], Math.max(...profile.map((p) => p[1])), 1e-5, what);
    close(b.max[0], Math.max(...profile.map((p) => p[0])), 1e-5, what);  // a vertex of every ring lies on +x
  }
});

test('lathe: thick-walled and closed profiles, whichever way round they are drawn', () => {
  // a bowl: up the outside, over the lip, down the inside
  const bowl = [[0, 0], [1, 0], [1.4, 1], [1.3, 1], [0.95, 0.12], [0, 0.12]];
  for (const profile of [bowl, bowl.slice().reverse()]) {
    const { volume } = assertClosed(S3.lathe(profile, { seg: 40 }), 'bowl');
    near(volume, latheVolume(profile, 40), 3e-5, 'bowl volume');
  }
  // a pipe: a ring profile that never touches the axis, open or closed, clockwise or not
  const section = [[1, 0], [1.5, 0], [1.5, 2], [1, 2]];
  for (const profile of [section, section.slice().reverse()]) {
    const ring = S3.lathe(profile, { seg: 32, closed: true });
    const { volume } = assertClosed(ring, 'pipe', { euler: 0 });
    near(volume, kappa(32) * (1.5 * 1.5 - 1) * 2, 3e-5, 'pipe volume');
  }
  const rng = mulberry32(62);
  for (let k = 0; k < 100; k++) {
    // a convex polygon section somewhere off the axis
    const n = rng.int(3, 12), R = rng.range(1.2, 4), turn = rng.range(0, TAU);
    let profile = Array.from({ length: n }, (_, i) => { const a = turn + (i / n) * TAU; return [R + Math.cos(a) * rng.range(0.6, 1), Math.sin(a) * rng.range(0.6, 1)]; });
    if (rng() < 0.5) profile = profile.reverse();
    const seg = rng.int(3, 48);
    const { volume } = assertClosed(S3.lathe(profile, { seg, closed: true }), `ring #${k}`, { euler: 0 });
    near(volume, latheVolume(profile, seg, true), 3e-5, `ring #${k} volume`);
  }
});

test('lathe: open shells, options and errors', () => {
  // cap: false leaves the ends open: a lampshade has two open rims
  const shade = S3.lathe([[1, 0], [0.5, 1]], { seg: 24, cap: false });
  const an = analyze(shade.positions, shade.indices);
  assert.deepEqual([an.stats.open, an.stats.degenerate, an.stats.nonManifold], [48, 0, 0]);
  // an end on the axis needs no cap
  const cup = S3.lathe([[0, 0], [1, 0], [1, 1]], { seg: 24, cap: false });
  assert.equal(analyze(cup.positions, cup.indices).stats.open, 24);
  assert.equal(S3.lathe([[1, 0], [1, 1]]).positions.length / 3 > 48 * 2, true, 'default is 48 segments');
  // repeated profile points and points that both lie on the axis add nothing
  const a = S3.lathe([[0, 0], [1, 0], [1, 1], [0, 1]], { seg: 12 });
  const b = S3.lathe([[0, -1], [0, 0], [0, 0], [1, 0], [1, 0], [1, 1], [0, 1], [0, 1], [0, 3]], { seg: 12 });
  assertClosed(b, 'messy cylinder profile');
  assert.equal(b.indices.length, a.indices.length);
  near(signedVolume(b), signedVolume(a), 1e-9);

  assert.throws(() => S3.lathe([[1, 0]]), /rasm: lathe\(\) needs at least 2 profile points/);
  assert.throws(() => S3.lathe('nope'), /rasm: lathe\(\) needs/);
  assert.throws(() => S3.lathe([[1, 0], [NaN, 1]]), /rasm: lathe radius must be a finite number/);
  assert.throws(() => S3.lathe([[1, 0], [1]]), /rasm: lathe .*\[radius, z\]/);
  assert.throws(() => S3.lathe([[1, 0], [-1, 1]]), /rasm: lathe radius must not be negative/);
  assert.throws(() => S3.lathe([[0, 0], [0, 1]]), /rasm: lathe.*on the axis/);
  assert.throws(() => S3.lathe([[1, 0], [1, 1]], { seg: 2 }), /rasm: .*seg/);
});

test('lathe: a partial turn ({ angle }) has flat end caps and a proportional volume', () => {
  const rng = mulberry32(63);
  for (let k = 0; k < 150; k++) {
    const n = rng.int(2, 8);
    let z = 0;
    let profile = Array.from({ length: n }, () => { z += rng.range(0.1, 1); return [rng.range(0.2, 2), z]; });
    if (rng() < 0.3) profile[0][0] = 0;
    if (rng() < 0.3 && (n > 2 || profile[0][0] > 0)) profile[n - 1][0] = 0;
    if (rng() < 0.5) profile = profile.reverse();
    const angle = rng.range(5, 355) * (rng() < 0.2 ? -1 : 1);
    const seg = rng.int(3, 64);
    const what = `#${k} angle ${angle.toFixed(1)} seg ${seg} ${JSON.stringify(profile)}`;
    const geo = S3.lathe(profile, { seg, angle });
    const { volume } = assertClosed(geo, what);
    // steps of the partial turn, as documented: seg * |angle| / 360 rounded up, at least 1
    const steps = Math.max(1, Math.ceil((seg * Math.abs(angle)) / 360));
    const slice = (steps / 2) * Math.sin((Math.abs(angle) * DEG) / steps);     // area of the fan of a unit slice
    near(volume, (latheVolume(profile, seg) / kappa(seg)) * slice, 5e-5, what);
    // the slice starts on the +x axis and turns counter-clockwise (clockwise for a negative angle)
    let minA = Infinity, maxA = -Infinity;
    for (let i = 0; i < geo.positions.length; i += 3) {
      const x = geo.positions[i], y = geo.positions[i + 1];
      if (Math.hypot(x, y) < 1e-6) continue;
      let a = Math.atan2(y, x) / DEG;
      if (angle > 0 && a < -1e-3) a += 360;
      if (angle < 0 && a > 1e-3) a -= 360;
      minA = Math.min(minA, a); maxA = Math.max(maxA, a);
    }
    close(angle > 0 ? minA : maxA, 0, 1e-3, what);
    close(angle > 0 ? maxA : minA, angle, 1e-3, what);
  }
  // a closed section swept part of the way round: a bent bar with two flat ends
  const bar = S3.lathe([[1, 0], [1.5, 0], [1.5, 0.5], [1, 0.5]], { closed: true, angle: 90, seg: 32 });
  const { volume } = assertClosed(bar, 'quarter ring');
  near(volume, 0.5 * (1.5 * 1.5 - 1) * 4 * Math.sin((90 * DEG) / 8), 5e-5);
  // 360 or more is a full turn; 0 is an error
  assert.equal(S3.lathe([[1, 0], [1, 1]], { angle: 360, seg: 16 }).indices.length, S3.lathe([[1, 0], [1, 1]], { seg: 16 }).indices.length);
  assert.throws(() => S3.lathe([[1, 0], [1, 1]], { angle: 0 }), /rasm: lathe angle/);
  assert.throws(() => S3.lathe([[1, 0], [1, 1]], { angle: NaN }), /rasm: lathe angle/);
  // the cut faces are flat: with a 180 degree turn every vertex has y >= 0 and the cut lies in y = 0
  const half = S3.lathe([[0.5, 0], [1, 1], [0.2, 2]], { angle: 180, seg: 24 });
  assert.ok(S3.geoBounds(half).min[1] > -1e-6);
  const hard = analyze(half.positions, half.indices);
  assert.ok(hard.stats.hard > 0, 'the cut faces meet the round wall in hard edges');
});

test('sphere, dome, cone, pyramid, torus, capsule, wedge: closed, right size, right volume, standing on z = 0', () => {
  const rng = mulberry32(64);
  for (let k = 0; k < 60; k++) {
    const r = rng.range(0.1, 5), h = rng.range(0.2, 8), seg = rng.pick([8, 12, 16, 24, 32, 48, 64]);
    const stands = (geo, what, w, d, top) => {
      const b = S3.geoBounds(geo);
      close(b.min[2], 0, 1e-6 * (1 + top), `${what} stands on the ground`);
      close(b.max[2], top, 1e-5 * (1 + top), `${what} height`);
      close(b.min[0], -w / 2, 1e-5 * (1 + w), `${what} x`); close(b.max[0], w / 2, 1e-5 * (1 + w), `${what} x`);
      if (d !== null) { close(b.min[1], -d / 2, 1e-5 * (1 + d), `${what} y`); close(b.max[1], d / 2, 1e-5 * (1 + d), `${what} y`); }
    };

    const ball = S3.sphere(r, seg);
    let v = assertClosed(ball, `sphere(${r}, ${seg})`).volume;
    assert.ok(v < (4 / 3) * Math.PI * r ** 3, 'an inscribed sphere is a little smaller than the real one');
    near(v, (4 / 3) * Math.PI * r ** 3, seg >= 48 ? 0.01 : 0.2, `sphere(${r}, ${seg}) volume`);
    stands(ball, 'sphere', 2 * r, seg % 4 === 0 ? 2 * r : null, 2 * r);

    const dome = S3.dome(r, seg);
    v = assertClosed(dome, `dome(${r}, ${seg})`).volume;
    near(v, (2 / 3) * Math.PI * r ** 3, seg >= 48 ? 0.01 : 0.2, 'dome volume');
    stands(dome, 'dome', 2 * r, seg % 4 === 0 ? 2 * r : null, r);

    const r2 = rng() < 0.5 ? 0 : rng.range(0.05, 5);
    const cone = S3.cone(r, h, { r2, seg });
    v = assertClosed(cone, `cone(${r}, ${h}, r2 ${r2}, seg ${seg})`).volume;
    near(v, (kappa(seg) * h * (r * r + r * r2 + r2 * r2)) / 3, 3e-5, 'cone volume');
    stands(cone, 'cone', 2 * Math.max(r, r2), null, h);
    near(assertClosed(S3.cone(0, h, { r2: r, seg }), 'upside-down cone').volume, (kappa(seg) * h * r * r) / 3, 3e-5);

    const sides = rng.int(3, 9);
    const pyr = S3.cone(r, h, { sides });
    v = assertClosed(pyr, `pyramid ${sides}`).volume;
    near(v, (kappa(sides) * h * r * r) / 3, 3e-5, 'pyramid volume');

    const R = r + rng.range(0.2, 4), tube = rng.pick([8, 12, 20]);
    const torus = S3.torus(R, r, { seg, tube });
    v = assertClosed(torus, `torus(${R}, ${r})`, { euler: 0 }).volume;
    near(v, 2 * Math.PI ** 2 * R * r * r, seg >= 48 && tube >= 20 ? 0.03 : 0.25, 'torus volume');
    assert.ok(v < 2 * Math.PI ** 2 * R * r * r);
    stands(torus, 'torus', 2 * (R + r), seg % 4 === 0 ? 2 * (R + r) : null, 2 * r);

    const ch = rng() < 0.2 ? 2 * r : 2 * r + rng.range(0.1, 6);
    const cap = S3.capsule(r, ch, seg);
    v = assertClosed(cap, `capsule(${r}, ${ch}, ${seg})`).volume;
    near(v, Math.PI * r * r * (ch - 2 * r) + (4 / 3) * Math.PI * r ** 3, seg >= 48 ? 0.012 : 0.2, 'capsule volume');
    stands(cap, 'capsule', 2 * r, seg % 4 === 0 ? 2 * r : null, ch);
    // a capsule shorter than a ball is a ball
    stands(S3.capsule(r, r, seg), 'short capsule', 2 * r, null, 2 * r);

    const w = rng.range(0.2, 6), d = rng.range(0.2, 6);
    const wedge = S3.wedge(w, d, h);
    v = assertClosed(wedge, `wedge(${w}, ${d}, ${h})`).volume;
    near(v, (w * d * h) / 2, 1e-5, 'wedge volume');
    stands(wedge, 'wedge', w, d, h);
    // the high side of the ramp is at the back (+y)
    let lowY = Infinity;
    for (let i = 0; i < wedge.positions.length; i += 3) if (wedge.positions[i + 2] > 0) lowY = Math.min(lowY, wedge.positions[i + 1]);
    assert.ok(lowY > 0, 'the raised edge is on the +y side');
  }
  const pyr = S3.cone(1, 3, { sides: 5 });
  assert.equal(analyze(pyr.positions, pyr.indices).stats.hard, 10, 'a steep pyramid shows its base and its ridges');
});

test('round solids reject sizes that make no solid', () => {
  assert.throws(() => S3.sphere(0), /rasm: sphere radius must be greater than 0/);
  assert.throws(() => S3.sphere(1, 2), /rasm: .*seg/);
  assert.throws(() => S3.dome(-1), /rasm: dome radius must be greater than 0/);
  assert.throws(() => S3.cone(0, 1), /rasm: a cone needs a radius greater than 0/);
  assert.throws(() => S3.cone(1, 0), /rasm: cone height must be greater than 0/);
  assert.throws(() => S3.cone(-1, 1, { r2: 1 }), /rasm: cone radius must not be negative/);
  assert.throws(() => S3.cone(1, 1, { sides: 2 }), /rasm: .*sides/);
  assert.throws(() => S3.torus(1, 1), /rasm: torus tube radius .* must be smaller than/);
  assert.throws(() => S3.torus(1, 0), /rasm: torus tube radius must be greater than 0/);
  assert.throws(() => S3.capsule(0, 1), /rasm: capsule radius must be greater than 0/);
  assert.throws(() => S3.capsule(1, NaN), /rasm: capsule height must be a finite number/);
  assert.throws(() => S3.wedge(1, 1, 0), /rasm: wedge height must be greater than 0/);
});

test('sweep: straight and mitred paths are exact prisms; the section is drawn with y up', () => {
  const rng = mulberry32(65);
  const section = S2.rect(0.4, 0.1);
  // straight up: the same solid as extrude
  const up = S3.sweep(section, [[0, 0, 0], [0, 0, 3]], { smooth: false });
  near(assertClosed(up, 'vertical sweep').volume, 0.04 * 3, 1e-5);
  for (const [a, b] of extent(up).map((v, i) => [v, [0.4, 0.1, 3][i]])) close(a, b, 1e-6);
  // toward the viewer (-y) and to the right (+x): like prism({ axis: 'y' }) and prism({ axis: 'x' })
  for (const [a, b] of extent(S3.sweep(section, [[0, 0, 0], [0, -3, 0]])).map((v, i) => [v, [0.4, 3, 0.1][i]])) close(a, b, 1e-6, 'along -y: shape x is world x, shape y is up');
  for (const [a, b] of extent(S3.sweep(section, [[0, 0, 0], [3, 0, 0]])).map((v, i) => [v, [3, 0.4, 0.1][i]])) close(a, b, 1e-6, 'along +x: shape x is world y, shape y is up');
  // `up` turns the section about the path
  for (const [a, b] of extent(S3.sweep(section, [[0, 0, 0], [3, 0, 0]], { up: [0, 1, 0] })).map((v, i) => [v, [3, 0.1, 0.4][i]])) close(a, b, 1e-6, 'up = +y');

  // a sharp L keeps its full section through the corner (a mitre), so volume = area * length
  const L = S3.sweep(section, [[0, 0, 0], [2, 0, 0], [2, 2, 0]], { smooth: false });
  near(assertClosed(L, 'mitred L').volume, 0.04 * 4, 1e-5);
  const lb = S3.geoBounds(L);
  close(lb.max[0], 2.2, 1e-6, 'the outside of the corner reaches the full width'); close(lb.min[1], -0.2, 1e-6);

  for (let k = 0; k < 120; k++) {
    // a random polyline with no turn sharper than about 120 degrees
    const pts = [[0, 0, 0]];
    let dir = [1, 0, 0];
    const n = rng.int(2, 9);
    for (let i = 0; i < n; i++) {
      let d;
      do { d = [rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)]; const l = Math.hypot(...d); d = d.map((v) => v / l); } while (d[0] * dir[0] + d[1] * dir[1] + d[2] * dir[2] < -0.5);
      const len = rng.range(0.8, 3), p = pts[pts.length - 1];
      pts.push([p[0] + d[0] * len, p[1] + d[1] * len, p[2] + d[2] * len]);
      dir = d;
    }
    const shape = rng.pick([S2.rect(0.3, 0.2), S2.circle(0.15, rng.int(3, 20)), S2.rrect(0.3, 0.3, 0.08, 2), S2.ring(0.2, 0.12, 12), S2.ngon(3, 0.2)]);
    const geo = S3.sweep(shape, pts, { smooth: false });
    const { volume } = assertClosed(geo, `polyline #${k}`, { euler: 2 - 2 * shape.holes.length });
    near(volume, shape.area * pathLength(pts), 2e-4, `polyline #${k}: volume = area * length`);
  }
  // a closed square frame: four mitred corners
  const frame = S3.sweep(section, [[0, 0, 0], [3, 0, 0], [3, 3, 0], [0, 3, 0]], { smooth: false, closed: true });
  near(assertClosed(frame, 'frame', { euler: 0 }).volume, 0.04 * 12, 1e-5);
  close(S3.geoBounds(frame).max[0], 3.2, 1e-6);
});

test('sweep and tube along smooth paths: closed, full radius everywhere, volume = area * length', () => {
  const rng = mulberry32(66);
  const distToPath = (p, path, closed) => {
    let best = Infinity;
    const m = path.length;
    for (let i = 0; i < (closed ? m : m - 1); i++) {
      const a = path[i], b = path[(i + 1) % m];
      const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
      const t = Math.max(0, Math.min(1, (ab[0] * ap[0] + ab[1] * ap[1] + ab[2] * ap[2]) / (ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2])));
      best = Math.min(best, Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t));
    }
    return best;
  };
  for (let k = 0; k < 80; k++) {
    const closed = rng() < 0.4;
    let pts;
    if (closed) {
      // a wobbly ring that leaves its plane: frames must come back round without a twist at the seam
      const n = rng.int(5, 12), tilt = rng.range(0, 1.5), lobes = rng.int(1, 3);
      pts = Array.from({ length: n }, (_, i) => { const a = (i / n) * TAU; return [Math.cos(a) * 4, Math.sin(a) * 4 * rng.range(0.8, 1), Math.sin(a * lobes) * tilt]; });
    } else {
      pts = [[0, 0, 0]];
      for (let i = 0; i < rng.int(2, 8); i++) { const p = pts[pts.length - 1]; pts.push([p[0] + rng.range(1, 2.5), p[1] + rng.range(-1.5, 1.5), p[2] + rng.range(-1.5, 1.5)]); }
    }
    const r = rng.range(0.05, 0.25), seg = rng.int(6, 20);
    const what = `#${k} ${closed ? 'closed' : 'open'} ${JSON.stringify(pts)}`;
    const geo = S3.tube(pts, r, { seg, closed });
    const { volume } = assertClosed(geo, what, { euler: closed ? 0 : 2 });
    const path = S3.smoothPath(pts, { closed });
    near(volume, kappa(seg) * r * r * pathLength(path, closed), 0.01, `${what}: volume`);
    // no pinching: every vertex of the wall is at least the inscribed radius from the centre line
    for (let i = 0; i < geo.positions.length / 3; i++) {
      const d = distToPath(geo.positions.subarray(3 * i, 3 * i + 3), path, closed);
      assert.ok(d > r * 0.97 && d < r * 1.35, `${what}: wall vertex ${i} is ${d} from the centre line (radius ${r})`);
    }
  }
  // the classic test for frames: a trefoil knot
  const knot = Array.from({ length: 60 }, (_, i) => { const t = (i / 60) * TAU; return [Math.sin(t) + 2 * Math.sin(2 * t), Math.cos(t) - 2 * Math.cos(2 * t), -Math.sin(3 * t)]; });
  const kg = S3.tube(knot, 0.15, { closed: true, seg: 12 });
  near(assertClosed(kg, 'trefoil', { euler: 0 }).volume, kappa(12) * 0.15 * 0.15 * pathLength(S3.smoothPath(knot, { closed: true }), true), 0.01);
});

test('smoothPath: passes through its points, keeps dense paths as they are, never returns NaN', () => {
  const rng = mulberry32(67);
  for (let k = 0; k < 100; k++) {
    const n = rng.int(3, 12), closed = rng() < 0.5;
    const pts = closed
      ? Array.from({ length: n }, (_, i) => { const a = (i / n) * TAU; return [Math.cos(a) * rng.range(3, 4), Math.sin(a) * rng.range(3, 4), rng.range(-1, 1)]; })
      : Array.from({ length: n }, (_, i) => [i * 2 + rng.range(-0.5, 0.5), rng.range(-1, 1), rng.range(-1, 1)]);
    const out = S3.smoothPath(pts, { closed });
    for (const p of out) assert.ok(p.every(Number.isFinite) && p.length === 3);
    for (const p of pts) assert.ok(out.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 1e-9), 'the curve passes through every control point');
    if (!closed) { assert.deepEqual(out[0], pts[0]); assert.deepEqual(out[out.length - 1], pts[n - 1]); }
    else assert.ok(Math.hypot(...out[0].map((v, c) => v - out[out.length - 1][c])) > 1e-9, 'a closed path does not repeat its first point');
    assert.ok(out.length >= n && out.length <= n * 10 + 1, `${out.length} samples for ${n} points`);
    // smoothing takes the corners out: with room for enough samples the path turns at most ~12 degrees at each one,
    // and with the default budget the sharpest turn is still at least three times gentler than the sharpest corner given
    const turns = (L) => L.map((q, i) => {
      if (!closed && (i === 0 || i === L.length - 1)) return 0;
      const a = L[(i + L.length - 1) % L.length], c = L[(i + 1) % L.length];
      const u = q.map((v, k) => v - a[k]), w = c.map((v, k) => v - q[k]);
      return Math.acos(Math.max(-1, Math.min(1, (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (Math.hypot(...u) * Math.hypot(...w))))) / DEG;
    });
    const sharpest = Math.max(...turns(pts));
    assert.ok(Math.max(...turns(out)) <= Math.max(12.01, sharpest / 3), `sharpest turn ${Math.max(...turns(out))} after smoothing, ${sharpest} before`);
    if (sharpest < 150) assert.ok(Math.max(...turns(S3.smoothPath(pts, { closed, steps: 64 }))) <= 12.01, 'with room for more samples no turn exceeds 12 degrees');
  }
  // points on a straight line need no extra samples, and a finely sampled curve is returned as it is
  assert.equal(S3.smoothPath([[0, 0, 0], [1, 0, 0], [2, 0, 0], [5, 0, 0]]).length, 4);
  const arc = Array.from({ length: 61 }, (_, i) => [Math.cos(i * 3 * DEG), Math.sin(i * 3 * DEG), 0]);
  assert.equal(S3.smoothPath(arc).length, 61);
  // two points are a straight line; repeated points are dropped
  assert.deepEqual(S3.smoothPath([[0, 0, 0], [1, 2, 3]]), [[0, 0, 0], [1, 2, 3]]);
  for (const p of S3.smoothPath([[0, 0, 0], [0, 0, 0], [1, 0, 0], [1, 0, 0], [1, 1, 0], [1, 1, 0]])) assert.ok(p.every(Number.isFinite));
  // steps caps the samples per span
  assert.ok(S3.smoothPath([[0, 0, 0], [1, 0, 0], [1, 1, 0]], { steps: 3 }).length <= 7);
});

test('sweep options: scale tapers, twist turns, holes make pipes; bad input is refused', () => {
  // a straight taper is a frustum
  const horn = S3.tube([[0, 0, 0], [0, 0, 4]], 1, { seg: 24, scale: [1, 0.5], smooth: false });
  near(assertClosed(horn, 'horn').volume, (kappa(24) * 4 * (1 + 0.5 + 0.25)) / 3, 1e-5);
  // scale as a function of the fraction of the way along, 0..1
  const bulb = S3.tube([[0, 0, 0], [0, 0, 1], [0, 0, 2], [0, 0, 3], [0, 0, 4]], 1, { seg: 16, smooth: false, scale: (t) => 1 + t });
  const bb = S3.geoBounds(bulb);
  close(bb.max[0], 2, 1e-6); assertClosed(bulb, 'bulb');
  // a twisted square bar: rings are added along the path and points along the sides, so two path points are enough
  const bar = S3.sweep(S2.rect(1, 1), [[0, 0, 0], [0, 0, 4]], { twist: 180 });
  const ba = assertClosed(bar, 'twisted bar').an;
  near(signedVolume(bar), 4, 0.02);                          // flat triangles on a twisted face are a little off
  assert.ok(new Set(Array.from(bar.positions).filter((_, i) => i % 3 === 2)).size >= 16, 'at least 15 pieces for half a turn');
  // the only creases are the four corners winding up the bar and the two end faces: no triangle edge shows on a face
  for (let i = 0; i < ba.hard.length; i += 4) {
    const [p, q] = [ba.hard[i], ba.hard[i + 1]].map((v) => [...ba.P.subarray(3 * v, 3 * v + 3)]);
    const onEnd = (p[2] === 0 && q[2] === 0) || (p[2] === 4 && q[2] === 4);
    const onCorner = Math.abs(Math.hypot(p[0], p[1]) - Math.SQRT1_2) < 1e-5 && Math.abs(Math.hypot(q[0], q[1]) - Math.SQRT1_2) < 1e-5;
    assert.ok(onEnd || onCorner, `a crease runs across a face from ${p} to ${q}`);
  }
  // a scale given as a function is followed between the path points too
  const vase = S3.tube([[0, 0, 0], [0, 0, 3]], 1, { seg: 12, scale: (t) => 1 + Math.sin(t * Math.PI) });
  close(S3.geoBounds(vase).max[0], 2, 1e-3);
  assertClosed(vase, 'vase');
  // ... but a plain straight tube, or a straight taper, gets no extra rings
  assert.equal(S3.tube([[0, 0, 0], [0, 0, 3]], 1, { seg: 12, scale: [1, 0.5] }).positions.length / 3, 24);
  // ... and the top face really is turned: with 45 degrees the corners of the top are on the axes
  const quarter = S3.sweep(S2.rect(1, 1), [[0, 0, 0], [0, 0, 1], [0, 0, 2]], { smooth: false, twist: 45 });
  close(S3.geoBounds(quarter).max[0], Math.SQRT1_2, 1e-6);
  // a hollow section gives a pipe: genus 1
  const pipe = S3.sweep(S2.ring(0.5, 0.4, 24), [[0, 0, 0], [2, 0, 0], [3, 1, 0], [3, 3, 0]]);
  assertClosed(pipe, 'pipe', { euler: 0 });
  // [x, y] points are read as z = 0
  near(assertClosed(S3.tube([[0, 0], [3, 0]], 0.5, { seg: 8 }), 'flat path').volume, kappa(8) * 0.25 * 3, 1e-5);

  assert.throws(() => S3.sweep(S2.rect(1, 1), [[0, 0, 0]]), /rasm: a sweep or tube needs a path of at least 2 points/);
  assert.throws(() => S3.sweep(S2.rect(1, 1), [[0, 0, 0], [0, 0, 0], [0, 0, 0]]), /rasm: .*path.*same place/);
  assert.throws(() => S3.sweep(S2.rect(1, 1), [[0, 0, 0], [1, NaN, 0]]), /rasm: path coordinate must be a finite number/);
  assert.throws(() => S3.sweep(S2.rect(1, 1), [[0, 0, 0], 5]), /rasm: .*path point/);
  assert.throws(() => S3.sweep([[0, 0], [1, 0], [0, 1]], [[0, 0, 0], [1, 0, 0]]), /rasm: sweep\(\) needs a shape/);
  assert.throws(() => S3.tube([[0, 0, 0], [1, 0, 0]], 0), /rasm: tube radius must be greater than 0/);
  assert.throws(() => S3.tube([[0, 0, 0], [1, 0, 0]], 1, { scale: 0 }), /rasm: .*scale/);
  assert.throws(() => S3.tube([[0, 0, 0], [1, 0, 0]], 1, { closed: true }), /rasm: .*closed path.*3/);
  assert.throws(() => S3.sweep(S2.rect(0.4, 0.4), [[0, 0, 0], [0, 0, 3]], { twist: 1e6 }), /rasm: a twist that turns 1000000 degrees .*more than the 2,000/);
  assert.throws(() => S3.tube([[0, 0, 0], [1, 0, 0]], 1, 8), /rasm: tube takes its options as an object/);
});

test('geo helpers: fromGeometry, mapGeo, mergeGeos, geoBounds', () => {
  // three.js geometries come through with their triangles intact
  const box = S3.fromGeometry(new BoxGeometry(1, 2, 3));
  const an = analyze(box.positions, box.indices);
  assert.deepEqual([an.stats.triangles, an.stats.open, an.stats.hard], [12, 0, 12]);
  near(signedVolume(box), 6, 1e-6);
  const ball = S3.fromGeometry(new SphereGeometry(1, 24, 12));
  const ba = analyze(ball.positions, ball.indices);
  assert.deepEqual([ba.stats.open, ba.stats.nonManifold], [0, 0], 'the seam of a three.js sphere welds shut');
  assert.equal(topology(ba).euler, 2);
  const plain = { positions: new Float32Array(9), indices: null };
  assert.equal(S3.fromGeometry(plain).positions, plain.positions);
  assert.throws(() => S3.fromGeometry({}), /rasm: mesh\(\) needs a THREE.BufferGeometry or \{ positions, indices \}/);
  assert.throws(() => S3.fromGeometry(null), /rasm: mesh\(\) needs/);

  const geo = S3.extrude(S2.rrect(2, 1, 0.2), 1, { round: 0.1 });
  const moved = S3.mapGeo(geo, (x, y, z) => [x + 10, y * 2, z - 1]);
  assert.notEqual(moved.positions, geo.positions);
  near(signedVolume(moved), 2 * signedVolume(geo), 1e-5);
  assert.deepEqual(moved.rims[0][0], [geo.rims[0][0][0] + 10, geo.rims[0][0][1] * 2, geo.rims[0][0][2] - 1], 'rims move with the mesh');
  assert.deepEqual(S3.geoBounds(moved).min.map((v) => Math.round(v * 1e4) / 1e4), [9, -1, -1]);
  // a mirror turns the faces inside out; mapGeo flips them back so the solid stays outward-facing
  assertClosed(S3.mapGeo(geo, (x, y, z) => [-x, y, z]), 'mirrored');

  const both = S3.mergeGeos([geo, moved]);
  assert.equal(both.positions.length, geo.positions.length * 2);
  assert.equal(both.indices.length, geo.indices.length * 2);
  assert.equal(both.rims.length, 2);
  near(signedVolume(both), 3 * signedVolume(geo), 1e-5);
  assert.equal(topology(analyze(both.positions, both.indices)).components, 2);
  assert.throws(() => S3.mergeGeos([]), /rasm: mergeGeos\(\) needs/);
  assert.throws(() => S3.mergeGeos([geo, {}]), /rasm: mergeGeos\(\) needs/);
});

test('sweep scale: a function with a kink is followed on a straight run, wherever the kink falls', () => {
  // radius of the tube at height z: the largest distance from the axis among the points at that height
  const radiusAt = (geo, z) => {
    let r = -1;
    for (let i = 0; i < geo.positions.length; i += 3) if (Math.abs(geo.positions[i + 2] - z) < 1e-6) r = Math.max(r, Math.hypot(geo.positions[i], geo.positions[i + 1]));
    return r;
  };
  const straight = [[0, 0, 0], [0, 0, 2]];
  const hourglass = S3.tube(straight, 0.5, { scale: (t) => 0.3 + 1.4 * Math.abs(t - 0.5) });
  assertClosed(hourglass, 'hourglass');
  close(radiusAt(hourglass, 1), 0.15, 1e-6, 'the waist');
  close(radiusAt(hourglass, 0), 0.5, 1e-6, 'the foot');
  const spindle = S3.tube(straight, 0.5, { scale: (t) => 1 - Math.abs(2 * t - 1) });
  assertClosed(spindle, 'spindle');
  close(radiusAt(spindle, 1), 0.5, 1e-6, 'the spindle is full width in the middle');
  for (const kink of [0.25, 0.75, 0.125, 0.3]) {
    const tent = S3.tube(straight, 0.5, { scale: (t) => (t < kink ? 1 + t : 1 + kink - (t - kink)) });
    assertClosed(tent, `kink at ${kink}`);
    assert.ok(tent.positions.length / 3 > 16 * 10, `kink at ${kink}: rings were added along the run`);
  }
  // [sx, sy] from a function, kinked at the middle
  assertClosed(S3.sweep(S2.rect(1, 1), straight, { scale: (t) => [1, 1.5 - Math.abs(t - 0.5)] }), 'two-axis kink');
  // a function that is a straight line still gets only its two end rings
  assert.equal(S3.tube(straight, 1, { seg: 12, scale: (t) => 1 - 0.5 * t }).positions.length / 3, 24);
});

test('lathe checks its profile: a forgotten closed loop, a profile that crosses or touches itself, or no thickness', () => {
  assert.throws(() => S3.lathe([[1, 0], [1.4, 0], [1.4, 0.8], [1, 0.8], [1, 0]]), /rasm: the lathe profile ends where it starts \(\[1, 0\]\), so it is a closed loop: pass \{ closed: true \}/);
  assert.throws(() => S3.lathe([[0.5, 0.4], [1.3, 0.4]]), /rasm: the lathe profile has no thickness/);
  assert.throws(() => S3.lathe([[0, 1], [1, 1]]), /rasm: the lathe profile has no thickness/);
  assert.throws(() => S3.lathe([[0, 0], [1, 0], [1.3, 1.4], [1.4, 1.4], [0.9, 0.12], [0, 0.12]]), /rasm: the lathe profile crosses itself near \[radius, z\] = \[/);
  assert.throws(() => S3.lathe([[1, 0], [1, 1], [2, 1], [1, 1], [1, 2]]), /rasm: the lathe profile touches itself near \[radius, z\] = \[1, 1\]/);
  assert.throws(() => S3.lathe([[0.5, 0], [0.5, 1], [1.5, 1], [1.5, 0.8], [0.7, 0.8], [0.7, 0]]), /touches itself .*pass \{ closed: true \}/);
  assert.throws(() => S3.lathe([[1, 0], [2, 0]], { closed: true }), /rasm: a closed lathe profile .*at least 3/);
  assert.throws(() => S3.lathe([[1, 0], [2, 1], [2, 0], [1, 1]], { closed: true }), /rasm: the lathe profile crosses itself/);
  // an open shell is checked as an open line: it may wind back under its start without a closing edge in the way
  assert.throws(() => S3.lathe([[1, 1], [1, 0], [0.5, 0], [0.5, 2]]), /rasm: the lathe profile crosses itself/);   // capped, the cap at z 1 cuts the wall
  assertClosed(S3.lathe([[1, 1], [1, 0], [0.5, 0], [0.5, 0.5]], { seg: 16 }), 'a hook profile');
  assert.ok(S3.lathe([[1, 1], [1, 0], [0.5, 0], [0.5, 2]], { cap: false }).indices.length > 0, 'an open hook shell builds');
  assert.throws(() => S3.lathe([[1, 0], [1, 1], [0.5, 1], [1.5, 0.5]], { cap: false }), /rasm: the lathe profile crosses itself/);
  // still allowed: touching the axis in the middle (two solids meeting in a point), runs along the axis
  assert.ok(S3.lathe([[0, 0], [1, 0.5], [0, 1], [1, 1.5], [0, 2]]).indices.length > 0);
  assertClosed(S3.lathe([[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]), 'a profile that goes back down the axis');
  // and random vases with walls that clear each other build closed; those whose walls cross are refused
  const rng = mulberry32(83);
  let built = 0, refused = 0;
  for (let k = 0; k < 200; k++) {
    const n = rng.int(3, 7), t = rng.range(0.02, 0.3);
    const outer = Array.from({ length: n }, (_, i) => [rng.range(0.4, 1.5), (i / (n - 1)) * 2]);
    const inner = outer.slice(1).reverse().map(([r, z]) => [r - t, z + t * rng.range(-1.5, 1.5)]).filter(([r]) => r > 0);
    const profile = [[0, 0], ...outer, ...inner, [0, t]];
    try { assertClosed(S3.lathe(profile, { seg: 16 }), `vase ${k}`); built++; } catch (e) { assert.match(e.message, /^rasm: the lathe profile (crosses|touches) itself/, `vase ${k}`); refused++; }
  }
  assert.ok(built > 50 && refused > 5, `${built} built, ${refused} refused`);
});

test('closed sweeps with a twist: seamless when the section repeats at that angle, refused otherwise', () => {
  const ring = S3.loopPath(S2.circle(1.3, 64));
  assertClosed(S3.sweep(S2.rect(0.7, 0.08), ring, { closed: true, smooth: false, twist: 180 }), 'a band with a half twist', { euler: 0 });
  assertClosed(S3.sweep(S2.rect(0.3, 0.3), ring, { closed: true, smooth: false, twist: 90 }), 'a square bar with a quarter twist', { euler: 0 });
  assertClosed(S3.sweep(S2.ngon(3, 0.2), ring, { closed: true, twist: 120 }), 'a three-lobed bar', { euler: 0 });
  assertClosed(S3.sweep(S2.rect(0.7, 0.08), ring, { closed: true, smooth: false, twist: 720 }), 'two whole turns', { euler: 0 });
  assert.throws(() => S3.sweep(S2.rect(0.7, 0.08), ring, { closed: true, smooth: false, twist: 45 }), /rasm: a closed sweep with a twist of 45 degrees would crack where its ends meet/);
  // a one-sided surface cannot be given a thickness
  const moebius = (u, v) => { const a = u * TAU, w = (v - 0.5) * 0.6; return [(1 + w * Math.cos(a / 2)) * Math.cos(a), (1 + w * Math.cos(a / 2)) * Math.sin(a), 1 + w * Math.sin(a / 2)]; };
  assert.throws(() => S3.surface(moebius, 48, 4, { thickness: 0.05 }), /rasm: surface thickness needs a surface with two sides.*k\.sweep/);
});

test("tube and sweep cap: 'round' end in a dome with no line at the join", () => {
  const straight = S3.tube([[0, 0, 0], [0, 0, 2]], 0.3, { cap: 'round', seg: 24 });
  const { an, volume } = assertClosed(straight, 'sausage');
  assert.equal(an.stats.hard, 0, 'no crease at the join or anywhere');
  const b = S3.geoBounds(straight);
  close(b.min[2], -0.3, 1e-6); close(b.max[2], 2.3, 1e-6);
  near(volume, kappa(24) * 0.09 * 2 + (4 / 3) * Math.PI * 0.027, 0.04);
  assertClosed(S3.tube(S3.polyline([[0, 0, 0], [0, 0, 2], [1, 0, 2]], { round: 0.4 }), 0.2, { cap: 'round', smooth: false }), 'a bent arm');
  assertClosed(S3.tube([[0, 0, 0], [0, 0, 2]], 0.3, { cap: 'round', scale: [1, 0.5] }), 'a tapered arm');
  assertClosed(S3.sweep(S2.rect(0.4, 0.2), [[0, 0, 0], [2, 0, 0]], { cap: 'round' }), 'a flat bar with round ends');
  assert.throws(() => S3.sweep(S2.ring(0.4, 0.2), [[0, 0, 0], [2, 0, 0]], { cap: 'round' }), /rasm: cap: 'round' needs a section without holes/);
  assert.throws(() => S3.tube([[0, 0, 0], [1, 0, 0], [1, 1, 0]], 0.1, { cap: 'round', closed: true }), /a closed path has none/);
  assert.throws(() => S3.tube([[0, 0, 0], [1, 0, 0]], 0.1, { cap: 'dome' }), /rasm: sweep cap must be true \(flat\), false \(open\) or 'round'/);
});
