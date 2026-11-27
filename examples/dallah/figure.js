// Dallah: a traditional Arabic coffee pot. The lid is hinged on the rim above the handle; click it and it swings
// open and steam rises from the coffee inside.
// The pot is modelled in its own plane (the spout points to -x, the handle to +x, z is up) and the whole pot is then
// turned by TURN degrees about the vertical axis, so the default camera sees it almost in profile.

const TURN = 55;                 // degrees: where the handle points on the ground; the spout points the other way
const OPEN = 68;                 // degrees the lid swings when it is open
const TOP = 5.4;                 // height of the rim, where the lid sits
const HINGE = [1.27, TOP + 0.02];   // the hinge line, in the pot's plane: [distance from the axis, height]
const LID_H = 2.75;              // the lid with its finial
const FACE = -45 - TURN;         // the side of the pot that faces the default camera, as an angle in the pot's own space

const rad = (deg) => (deg * Math.PI) / 180;
const step = (t, a, b) => { const k = Math.min(1, Math.max(0, (t - a) / (b - a))); return k * k * (3 - 2 * k); };   // 0 before a, 1 after b
// a point of the pot's plane (d along the handle direction, z up) in world coordinates
const world = (d, z) => [d * Math.cos(rad(TURN)), d * Math.sin(rad(TURN)), z];
// where the tip of the finial is when the lid is swung by `deg`
const tipAt = (deg) => {
  const x = -HINGE[0], z = TOP + LID_H - HINGE[1];
  return world(HINGE[0] + x * Math.cos(rad(deg)) + z * Math.sin(rad(deg)), HINGE[1] - x * Math.sin(rad(deg)) + z * Math.cos(rad(deg)));
};

// a smooth curve through 2D points (Catmull-Rom), n pieces between each pair
function smooth2(pts, n) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[Math.max(i - 1, 0)], b = pts[i], c = pts[i + 1], d = pts[Math.min(i + 2, pts.length - 1)];
    for (let s = 0; s < n; s++) {
      const t = s / n;
      out.push([0, 1].map((j) => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t * t * t)));
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
// n + 1 points spaced evenly along a 2D polyline, so a fraction of the points is the same fraction of the length
function evenly(pts, n) {
  const acc = [0];
  for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const out = [];
  for (let j = 0, i = 1; j <= n; j++) {
    const s = (acc[acc.length - 1] * j) / n;
    while (i < pts.length - 1 && acc[i] < s) i++;
    const t = (s - acc[i - 1]) / (acc[i] - acc[i - 1] || 1);
    out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]);
  }
  return out;
}
// the radius of a lathe profile ([radius, z] points in rising z) at height z
function radiusAt(profile, z) {
  for (let i = 1; i < profile.length; i++) {
    if (z <= profile[i][1]) { const a = profile[i - 1], b = profile[i]; return a[0] + ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]); }
  }
  return profile[profile.length - 1][0];
}
// fine V grooves cut into a lathe profile at the heights `at`. Each is shallow enough to draw as one engraved line,
// and because it is real geometry it wraps round the part and ends cleanly at the outline
function grooved(profile, at, depth, half) {
  const out = profile.filter(([, z]) => at.every((g) => Math.abs(z - g) > half * 1.7));
  for (const g of at) out.push([radiusAt(profile, g - half), g - half], [radiusAt(profile, g) - depth, g], [radiusAt(profile, g + half), g + half]);
  return out.sort((a, b) => a[1] - b[1]);
}
// [d, z] points of the pot's plane as a 3D path (before the pot is turned)
const inPlane = (pts) => pts.map(([d, z]) => [d, 0, z]);

export default {
  id: 'dallah',
  title: 'دلّة قهوة عربية بمنقار طويل مقوّس؛ اضغط على الغطاء لينفتح ويتصاعد البخار',
  style: 'spot',
  accent: '#f5821f',
  intro: 'assemble',
  fit: { include: [tipAt(OPEN), tipAt(OPEN + 8)] },   // the finial swings out past the handle

  build(k) {
    const all = [];
    const keep = (part) => { all.push(part); return part; };

    // body, one turned profile: a low foot ring, a bell that is widest low down, a narrow waist with a flat collar,
    // a tall neck that flares gently to the rim, then back down inside the mouth, so the open pot is hollow.
    // The bell swells straight out of the foot with no tuck under it: one clean line at the foot, not a nest of arcs
    const wall = smooth2([[1.86, 0.2], [1.93, 0.45], [1.95, 0.8], [1.9, 1.2], [1.7, 1.62], [1.4, 2.05],
      [1.12, 2.45], [0.93, 2.8], [0.85, 3.08], [0.86, 3.45], [0.92, 3.95], [1.0, 4.5], [1.1, 5.0], [1.17, TOP - 0.1]], 5);
    const RINGS = [1.1, 1.74];                             // two engraved rings on the shoulder of the bell
    const C0 = 2.99, C1 = 3.13, CW = 0.07;                 // the collar round the waist: from, to, how far it stands out
    const skin = grooved(wall, RINGS, 0.009, 0.016);
    const body = keep(k.lathe([[0, 0], [1.8, 0], [1.8, 0.16],
      ...skin.filter(([, z]) => z < C0 - 0.02),
      [radiusAt(wall, C0 - 0.02), C0 - 0.02], [radiusAt(wall, C0) + CW, C0], [radiusAt(wall, C1) + CW, C1], [radiusAt(wall, C1 + 0.02), C1 + 0.02],
      ...skin.filter(([, z]) => z > C1 + 0.02),
      [1.22, TOP], [1.08, TOP], [1.0, TOP - 0.22], [0, TOP - 0.22]], { seg: 64 }).name('body'));
    const onBody = (deg, z) => { const r = radiusAt(wall, z) + 0.01; return [r * Math.cos(rad(deg)), r * Math.sin(rad(deg)), z]; };   // a hair in front of the surface
    keep(k.face(k.circle(0.99, 48)).at(0, 0, TOP - 0.216).fillWith('shade').name('coffee'));    // the coffee, seen when the lid is open

    // a zigzag engraved between the rings, as one panel on the front and one on the back, with plain metal under
    // the spout and under the handle. At rest the front panel stops short of the outline, the way a pen drawing does
    const TEETH = 9, SPAN = 104, Z0 = RINGS[0] + 0.12, Z1 = RINGS[1] - 0.12;
    [FACE, FACE + 180].forEach((mid, n) => {
      const zig = [];
      for (let i = 0; i < TEETH * 2; i++) {
        for (let s = 0; s < 6; s++) {
          const t = s / 6;
          zig.push(onBody(mid - SPAN / 2 + ((i + t) * SPAN) / (TEETH * 2), i % 2 ? Z1 + (Z0 - Z1) * t : Z0 + (Z1 - Z0) * t));
        }
      }
      zig.push(onBody(mid + SPAN / 2, Z0));
      keep(k.stroke(zig).tone('crease').name(n ? 'engraving-back' : 'engraving'));
    });

    // spout: a crescent beak pushed into the neck. Its section is a half ellipse with a hollowed top; it shrinks to
    // a point along the path and flares a little where it meets the neck
    const W = 0.34, H = 1.3, DIP = 0.3, STEPS = 40;
    const taper = (t) => Math.pow(1 - t, 0.9) * (1 + 0.22 * (1 - step(t, 0.12, 0.3)));
    const beak = [];
    for (let i = 0; i <= 36; i++) { const u = (Math.PI * i) / 36; beak.push([-W * Math.cos(u), H / 2 - H * Math.sin(u)]); }
    for (let j = 1; j < 12; j++) { const x = W - (2 * W * j) / 12; beak.push([x, H / 2 - DIP * (1 - (x / W) ** 2)]); }
    const beakLine = inPlane(evenly(smooth2([[-0.4, 3.98], [-0.99, 4.05], [-1.75, 4.1], [-2.48, 4.42], [-3.05, 5.0], [-3.45, 5.64], [-3.7, 6.2]], 8), STEPS));
    keep(k.sweep(k.poly(beak), beakLine, { smooth: false, scale: taper }).name('spout'));
    // the open channel is shown the way the mouth is: a dark level lying low in the hollow, with the pale inside
    // wall above it. Its underside stays inside the beak; scaled below about 0.7 of the beak it sinks under the
    // channel floor, which is how it closes just before the tip
    const WF = 0.96 * W, TOPF = H / 2 - 0.14, LOWF = H / 2 - DIP - 0.06, fill = [[-WF, TOPF], [WF, TOPF]];
    for (let j = 1; j < 12; j++) { const x = WF - (2 * WF * j) / 12; fill.push([x, LOWF + (TOPF - LOWF) * (x / WF) ** 2]); }
    keep(k.sweep(k.poly(fill), beakLine, { smooth: false, scale: (t) => taper(t) * (1 - 0.5 * step(t, 0.9, 0.99)) })
      .fillWith('shade').name('spout-channel'));

    // handle: a round bar that leaves the neck well below the lid, arches out and comes down to the widest part
    // of the bell. Both ends run into the body
    const handleLine = inPlane(evenly(smooth2([[0.8, 4.3], [1.35, 4.62], [2.05, 4.95], [2.75, 4.75], [3.15, 4.0], [3.12, 3.1], [2.88, 2.2], [2.42, 1.55], [1.7, 1.15]], 8), 64));
    keep(k.sweep(k.ellipse(0.11, 0.2, 24), handleLine, { smooth: false, up: [0, 1, 0] }).name('handle'));

    // lid: a lip, a full dome, a collar, then a ball with one engraved ring and a pointed finial; hollow underneath.
    // It is the hero and turns about the hinge. The thumb piece over the hinge belongs to it and swings with it
    const dome = smooth2([[1.17, 0.14], [1.16, 0.28], [1.09, 0.47], [0.95, 0.66], [0.74, 0.83], [0.5, 0.96], [0.32, 1.04], [0.23, 1.08]], 4);
    const finial = grooved(smooth2([[0.19, 1.16], [0.155, 1.31], [0.145, 1.43], [0.155, 1.53], [0.215, 1.67], [0.29, 1.79], [0.31, 1.88], [0.27, 1.98],
      [0.18, 2.08], [0.105, 2.17], [0.06, 2.41]], 4), [1.87], 0.012, 0.022);
    const lid = keep(k.lathe([[0, 0.36], [0.72, 0.27], [0.98, 0], [1.15, 0], [1.2, 0.04], [1.2, 0.11], ...dome, ...finial, [0, LID_H]], { seg: 64 })
      .on(body).name('lid').hero());
    lid.pivot(HINGE[0], 0, HINGE[1] - TOP);
    lid.add(k.prism(k.rrect(0.36, 0.26, 0.1), 0.07, { round: 0.02 }).name('thumb').hero('lid').at(HINGE[0] + 0.07, 0, 0.02));

    // steam: three wisps that draw on when the lid opens
    const steam = [[-0.5, 0.15, 2.2], [-0.05, -0.2, 2.6], [0.2, 0.2, 1.9]].map(([x, y, h], i) => {
      const pts = [];
      for (let j = 0; j <= 24; j++) { const t = j / 24; pts.push([x + 0.16 * Math.sin(t * 7 + i * 2) * (0.3 + t), y, TOP - 0.18 + h * t]); }
      return keep(k.stroke(pts).name('steam-' + i));
    });

    k.group(...all).rot(0, 0, TURN).name('pot');
    return { lid, steam };
  },

  update(f) {
    const { lid, steam } = f.refs;
    // f.on is a spring that swings a little past 0 as the lid shuts; abs() turns that into a small rebound
    // off the rim, so the lid never dips into the pot
    const open = Math.abs(f.on('lid'));
    lid.turn(0, OPEN * open + 4 * f.hover('lid') * (1 - 0.6 * f.press('lid')), 0);
    // steam: each wisp draws on as the lid passes a third of its swing, then keeps breathing and swaying a little
    const rise = f.clamp((open - 0.35) / 0.65);
    steam.forEach((wisp, i) => {
      const live = f.reduced ? 0 : 1;
      const breath = 1 - 0.14 * live * (0.5 + 0.5 * Math.sin(f.t * 1.3 + i * 2.1));
      wisp.draw(f.clamp(rise * 1.3 - i * 0.12) * breath).offset(0.05 * live * rise * Math.sin(f.t * 0.9 + i * 1.7), 0, 0);
    });
  },

  demo: [
    { at: 2.4, hover: 'lid' },
    { at: 3.0, click: 'lid' },
    { at: 5.4, click: 'lid' },
    { at: 6.6, leave: true },
  ],
};
