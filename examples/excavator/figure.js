// A tracked excavator for an "Equipment" section. Click the arm and it runs one dig cycle:
// the boom lowers, the stick pulls in, the bucket curls, then the arm swings back to rest.
// The rules: one module, no imports, no Math.random or Date.now. Every frame comes from the clock f.t and the states.

// ---- the arm, in its own side plane -------------------------------------------------------------------------
// u = forward (the scene's -y), v = up (the scene's z), measured from the boom's foot pin.
// A positive angle turns clockwise seen from the right side: boom down, stick in, bucket curl.
// In the scene that is a positive turn about the x axis.
const DEG = Math.PI / 180;
const spin = (deg, [u, v]) => {
  const c = Math.cos(deg * DEG), s = Math.sin(deg * DEG);
  return [u * c + v * s, -u * s + v * c];
};
const plus = (a, b) => [a[0] + b[0], a[1] + b[1]];

const ARM_X = -0.25;            // the plane the arm swings in
const FOOT_Y = -0.95;           // boom foot pin in the scene
const FOOT_Z = 1.7;
const TIP = [2.7, 2.1];         // boom tip pin (where the stick hangs), from the foot, boom as drawn
const STICK = 1.8;              // stick: its pivot to the bucket's pivot
const BOOM_REST = 7;            // at rest the boom is carried a little lower than drawn
const STICK_REST = -50;         // at rest the stick reaches 50 degrees forward of hanging straight down
const BUCKET_REST = -30;        // at rest the bucket is opened out
const STICK_IN = 56;            // how far the stick pulls in
const CURL = 70;                // how far the bucket curls
const GROUND = 0.03;            // the bucket never goes lower than this

// Outlines, seen from the right side, each with its own pivot at (0, 0). The boom is drawn as it stands;
// the stick and the bucket are drawn hanging straight down, and get their rest angles from the constants above.
const BOOM =[[-0.186, 0.118], [0.813, 1.972], [2.655, 2.264], [2.745, 1.936], [1.228, 1.409], [0.186, -0.118]];
const BOOM_ROUND = [0.2, 0.45, 0.16, 0.16, 0.5, 0.2];
const STICK_SHAPE = [[-0.22, -0.05], [-0.05, 0.3], [0.36, 0.54], [0.3, -0.3], [0.13, -1.88], [-0.13, -1.88]];
const STICK_ROUND = [0.12, 0.1, 0.14, 0.3, 0.1, 0.1];
// The bucket's shell, from its top plate round the back to the cutting lip. The open side faces the cab.
const SHELL = [[-0.17, -0.08], [0.425, -0.044], [0.629, -0.367], [0.629, -0.707], [0.425, -1.013], [0, -1.132], [-0.527, -1.047]];
const SHELL_ROUND = [0, 0.1, 0.17, 0.2, 0.25, 0.25, 0];
const TOOTH = [[-0.448, -0.999], [-0.788, -1.035], [-0.468, -1.117]];
const EAR = [[-0.16, -0.1], [0.52, -0.06], [0.5, 0.17], [0.28, 0.2], [-0.1, 0.12]];

// Hydraulic rams: where the barrel is pinned (in the frame of the part that carries it) and where the rod pushes.
const BOOM_RAM = { base: [0.8, -0.32], grip: [1.0, 1.35], barrel: 1.05, rod: 0.9 };      // house -> boom
const STICK_RAM = { base: [1.02, 2.1], grip: [0.26, 0.42], barrel: 1.25, rod: 1.0 };     // boom -> stick
const BUCKET_RAM = { base: [0.36, 0.05], grip: [0.38, 0.085], barrel: 1.1, rod: 1.05 };  // stick -> bucket

// A point of the bucket, in the frame of the boom as drawn, for a stick angle and a curl.
const onStick = (curl, q) => plus([0, -STICK], spin(BUCKET_REST + curl, q));
const onBoom = (stick, p) => plus(TIP, spin(STICK_REST + stick, p));
// How far the boom may come down (from "as drawn") before the bucket touches the ground.
const boomLimit = (stick, curl) => {
  let limit = 60;
  const drop = FOOT_Z - GROUND;
  for (const q of [...SHELL, TOOTH[1]]) {
    const p = onBoom(stick, onStick(curl, q));
    const reach = Math.hypot(p[0], p[1]);
    if (reach <= drop) continue;                       // this point can never reach the ground
    const angle = (Math.atan2(p[1], p[0]) + Math.asin(drop / reach)) / DEG;
    if (angle < limit) limit = angle;
  }
  return limit;
};
// Length and lean of a ram between its base and the point it pushes.
const ramPose = (base, grip) => {
  const du = grip[0] - base[0], dv = grip[1] - base[1];
  return { len: Math.hypot(du, dv), lean: Math.atan2(du, dv) / DEG };
};
const boomRam = (boom) => ramPose(BOOM_RAM.base, spin(boom, BOOM_RAM.grip));
const stickRam = (stick) => ramPose(STICK_RAM.base, onBoom(stick, STICK_RAM.grip));
const bucketRam = (curl) => ramPose(BUCKET_RAM.base, onStick(curl, BUCKET_RAM.grip));

// A strip of even thickness along the inside of an open outline (the bucket's shell, seen from the side).
const strip = (pts, t) => {
  const normals = pts.slice(1).map((b, i) => {
    const a = pts[i], du = b[0] - a[0], dv = b[1] - a[1], len = Math.hypot(du, dv);
    return [dv / len, -du / len];
  });
  const inner = pts.map((p, i) => {
    const n1 = normals[Math.max(i - 1, 0)], n2 = normals[Math.min(i, normals.length - 1)];
    const m = [n1[0] + n2[0], n1[1] + n2[1]], len = Math.hypot(m[0], m[1]);
    const scale = t / ((m[0] * n2[0] + m[1] * n2[1]) / len) / len;
    return [p[0] + m[0] * scale, p[1] + m[1] * scale];
  });
  return [...pts, ...inner.reverse()];
};

const CYCLE = 3.3;              // seconds one dig takes
const ARM_ENTERS = 1.2;         // when the arm lands in the intro, after the machine has been put together

export default {
  id: 'excavator',
  title: 'An excavator on tracks. Click its arm and it digs: the boom lowers, the stick pulls in, the bucket curls, then the arm swings back.',
  style: 'spot',                 // ink | spot | bits | duo | tint | block | xray | dots | sketch
  accent: '#f2b705',             // the brand colour
  intro: 'assemble',
  camera: { azimuth: -36 },      // a little more from the side than the default -45, so the arm is seen in profile
  aspect: '3 / 2',               // a long object: a wide frame suits it when the page gives no height
  stage: { footprint: 0.25 },    // the dashed outline on the ground hugs the machine and the reach of its arm
  fit: { pad: 0.1, include: [[-0.7, -6.3, 0], [0.2, -6.3, 0]] },   // where the bucket lands when the boom comes down

  states: {
    t0: { mode: 'step' },        // the moment the running dig began
    digs: { mode: 'step' },      // how many digs have begun
  },

  build(k) {
    const side = (points) => points.map(([u, v]) => [-u, v]);          // (u, v) to a side view: forward is -y

    // ---- undercarriage ----
    for (const x of [-1, 1]) {
      k.prism(k.pill(3.8, 0.85), 0.62, { axis: 'x' }).at(x, 0, 0).sit().name(x > 0 ? 'track-right' : 'track-left');
    }
    const wheelX = 1.313;                                              // a hair outside the right track
    k.outline(k.pill(3.56, 0.61), { plane: 'yz' }).at(wheelX, 0, 0.425).name('belt');
    for (const y of [-1.475, 1.475]) k.outline(k.circle(0.25, 28), { plane: 'yz' }).at(wheelX, y, 0.425);
    for (const y of [-0.7, 0, 0.7]) k.outline(k.circle(0.11, 16), { plane: 'yz' }).at(wheelX, y, 0.24);
    const frame = k.box(1.5, 2.3, 0.5).at(0, 0, 0.2).name('frame');
    k.cylinder(0.85, 0.35).on(frame).name('slew-ring');

    // ---- house ----
    k.prism(k.rrect(2.6, 3.25, 0.1), 0.25).at(0, 0.125, 1.05).name('deck');
    k.prism(k.rrect(2.6, 0.75, [0.04, 0.04, 0.5, 0.5]), 0.95, { round: 0.08 }).at(0, 2.075, 1.05).name('counterweight');
    k.box(2.6, 1.62, 0.8, { r: 0.06, round: 0.08 }).at(0, 0.91, 1.3).name('engine');
    k.outline(k.rrect(1.0, 0.42, 0.05), { plane: 'yz' }).at(1.303, 0.95, 1.72).name('hatch');
    k.cylinder(0.07, 0.45, { seg: 16 }).at(-0.7, 1.1, 2.1).name('exhaust');
    const cab = k.box(1.05, 1.4, 1.5, { r: 0.1, round: 0.1 }).at(0.745, -0.6, 1.3).name('cab');
    k.box(1.13, 1.55, 0.07, { r: 0.1 }).at(0.745, -0.65, cab.top).name('roof');
    k.outline(k.rrect(1.12, 0.7, 0.08), { plane: 'yz' }).at(1.273, -0.6, 2.33).name('door-glass');
    k.outline(k.rrect(1.12, 0.3, 0.06), { plane: 'yz' }).at(1.273, -0.6, 1.72).name('door-glass-low');
    k.outline(k.rrect(0.8, 1.1, 0.08), { plane: 'xz' }).at(0.745, -1.303, 2.12).name('windshield');
    k.box(1.0, 0.5, 0.3, { r: 0.05 }).at(ARM_X, -1.75, 1.05).name('nose');
    for (const dx of [-0.275, 0.275]) {
      k.prism(k.poly([[-0.36, 0], [0.36, 0], [0.13, 0.58], [-0.13, 0.58]], { round: [0, 0, 0.12, 0.12] }), 0.09, { axis: 'x' })
        .at(ARM_X + dx, FOOT_Y, 1.3).name(dx > 0 ? 'lug-right' : 'lug-left');
    }

    // ---- the arm: boom > stick > bucket, each hanging from the one before ----
    const boom = k.prism(k.poly(side(BOOM), { round: BOOM_ROUND }), 0.46, { axis: 'x' })
      .at(ARM_X, FOOT_Y, FOOT_Z).rot(BOOM_REST, 0, 0).name('boom').hero('arm');
    const stick = k.prism(k.poly(side(STICK_SHAPE), { round: STICK_ROUND }), 0.34, { axis: 'x' })
      .at(0, -TIP[0], TIP[1]).rot(STICK_REST, 0, 0).name('stick').hero('arm');
    const bucket = k.group().at(0, 0, -STICK).rot(BUCKET_REST, 0, 0).name('bucket');
    bucket.add(k.prism(k.poly(side(strip(SHELL, 0.06)), { round: [...SHELL_ROUND, 0, 0.2, 0.2, 0.15, 0.12, 0.06, 0] }), 0.8, { axis: 'x' })
      .name('shell').hero('arm'));
    for (const x of [-0.42, 0.42]) {                                   // side plates, a little proud of the shell
      bucket.add(k.prism(k.poly(side(SHELL), { round: SHELL_ROUND }).offset(0.015), 0.05, { axis: 'x' }).at(x, 0, 0)
        .name(x > 0 ? 'cheek-right' : 'cheek-left').hero('arm'));
    }
    for (const x of [-0.205, 0.205]) {
      bucket.add(k.prism(k.poly(side(EAR), { round: 0.06 }), 0.05, { axis: 'x' }).at(x, 0, 0)
        .name(x > 0 ? 'ear-right' : 'ear-left').hero('arm'));
    }
    for (const x of [-0.27, 0, 0.27]) {
      bucket.add(k.prism(k.poly(side(TOOTH)), 0.14, { axis: 'x' }).at(x, 0, 0).hero('arm'));
    }
    stick.add(bucket);
    boom.add(stick);
    boom.intro({ type: 'assemble', delay: ARM_ENTERS, dist: 0.8 });   // the whole arm lands as one piece, last
    // pins, drawn on the faces that look at the camera
    boom.add(k.outline(k.circle(0.09, 20), { plane: 'yz' }).at(0.233, 0, 0).tone('ink'));
    boom.add(k.outline(k.circle(0.08, 20), { plane: 'yz' }).at(0.233, -TIP[0], TIP[1]).tone('ink'));
    bucket.add(k.outline(k.circle(0.06, 16), { plane: 'yz' }).at(0.233, 0, 0).tone('ink'));
    // the cross pin the two boom rams push on
    boom.add(k.cylinder(0.06, 0.92, { axis: 'x', seg: 14 }).at(0, -BOOM_RAM.grip[0], BOOM_RAM.grip[1]).name('boom-pin'));

    // ---- hydraulic rams: a barrel pinned at its base, and a rod that slides out of it ----
    const ram = (name, spec, rest, x, thick) => {
      const barrel = k.cylinder(thick, spec.barrel, { seg: 20 }).name(name);
      const rod = k.cylinder(thick * 0.5, spec.rod, { seg: 12 }).at(0, 0, rest.len - spec.rod).name(name + '-rod');
      barrel.add(rod);
      barrel.at(x, -spec.base[0], spec.base[1]).rot(rest.lean, 0, 0);
      return { barrel, rod, rest };
    };
    const boomRams = [0.35, -0.35].map((dx, i) => {
      const r = ram(i ? 'boom-ram-left' : 'boom-ram-right', BOOM_RAM, boomRam(BOOM_REST), ARM_X + dx, 0.1);
      r.barrel.move(0, FOOT_Y, FOOT_Z);                               // its base is given from the boom's foot
      r.barrel.intro({ type: 'assemble', delay: ARM_ENTERS, dist: 0.8 });
      return r;
    });
    const stickR = ram('stick-ram', STICK_RAM, stickRam(0), 0, 0.09);
    boom.add(stickR.barrel);
    const bucketR = ram('bucket-ram', BUCKET_RAM, bucketRam(0), 0, 0.075);
    stick.add(bucketR.barrel);

    return { boom, stick, bucket, boomRams, stickR, bucketR };
  },

  on: {
    // One click, one whole dig. A click while the arm is still digging is left alone.
    click(id, s) {
      const digging = s.get('digs') > 0 && s.t - s.get('t0') < CYCLE;
      if (!digging) { s.set('t0', s.t); s.add('digs', 1); }
    },
  },

  update(f) {
    const { boom, stick, bucket, boomRams, stickR, bucketR } = f.refs;
    const t = f.s.digs > 0 ? f.t - f.s.t0 : -1;                       // seconds into the dig; before any click: -1

    // the dig, one move after the other, then the way back
    const down = f.ramp(t, 0.0, 0.7, 'inOutCubic');                    // boom down
    const pull = f.ramp(t, 0.6, 1.4, 'inOutCubic');                    // stick in
    const curl = f.ramp(t, 1.3, 1.9, 'inOutCubic');                    // bucket curls
    const lift = f.ramp(t, 2.1, 2.8, 'inOutCubic');                    // boom back up, with the load
    const reach = f.ramp(t, 2.5, 3.2, 'inOutCubic');                   // stick back out
    const tip = f.ramp(t, 2.65, 3.3, 'inOutCubic');                    // bucket opens again

    const hover = f.hover('arm'), press = f.press('arm');
    const stickA = STICK_IN * (pull - reach);
    const curlA = CURL * (curl - tip) + 9 * hover;                     // a small eager curl under the pointer
    // The boom comes down until the bucket meets the ground, and follows the ground while the stick drags it in.
    const floor = Math.min(boomLimit(stickA, curlA), boomLimit(stickA, 0)) - BOOM_REST;
    const boomA = down * (1 - lift) * Math.max(0, floor) + (1 - down + lift) * (1.5 * press - 1.5 * hover);

    boom.turn(boomA, 0, 0);
    stick.turn(stickA, 0, 0);
    bucket.turn(curlA, 0, 0);

    const pose = (r, now) => { r.barrel.turn(now.lean - r.rest.lean, 0, 0); r.rod.offset(0, 0, now.len - r.rest.len); };
    for (const r of boomRams) pose(r, boomRam(BOOM_REST + boomA));
    pose(stickR, stickRam(stickA));
    pose(bucketR, bucketRam(curlA));
  },

  // A scripted pointer, used for video and for `?demo=1`.
  demo: [
    { at: 2.4, hover: 'arm' },
    { at: 3.0, click: 'arm' },
    { at: 3.8, move: [0.82, 0.86] },
    { at: 6.9, leave: true },
  ],
};
