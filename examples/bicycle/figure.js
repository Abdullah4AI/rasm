// A bicycle for an empty state ("No rides yet"). Line art, light and dark.
// Click a wheel or the crank: the pedals go round once and the wheels twice, then everything coasts to a stop.
// The rules: one module, no imports, no Math.random or Date.now. Every frame comes from the clock f.t and the states.

export default {
  id: 'bicycle',
  title: 'A bicycle; clicking it spins the wheels and the pedals for a moment',
  style: 'ink',                       // monochrome line art; try 'spot' with a brand accent for one colour
  accent: '#f5821f',                  // not used by ink; the colour of the wheels and crank in the other styles
  theme: 'auto',                      // follows the visitor's light or dark setting
  intro: 'trace',
  camera: { azimuth: -62, elevation: 18 },   // a three-quarter view from the drive side; -90 would be the flat side view
  stage: false,                       // no floor grid or footprint: the figure brings its own dashed ground bay

  // One click adds one turn of the crank. The spring is critically damped: it speeds up, then coasts to a stop
  // without swinging back.
  states: { roll: { value: 0, k: 7, c: 5.3 } },

  build(k) {
    const rad = (deg) => (deg * Math.PI) / 180;
    const along = (p, deg, len) => [p[0] + len * Math.cos(rad(deg)), p[1] + len * Math.sin(rad(deg))];

    // ---- the side view, as (x, z) points. The bike heads toward +x; its drive side faces the camera (-y). ----
    const R = 1.3;                              // wheel radius to the tread: the axles sit exactly this high
    const TIRE = 0.085;                         // radius of the tyre's section
    const rear = [-1.9, R];
    const front = [1.95, R];
    const bb = [-0.34, 1.03];                   // bottom bracket: the crank's axis
    const SEAT = 107;                           // the seat tube leans back 17 degrees
    const HEAD = 108;                           // the steering axis leans back 18 degrees
    const seatTop = along(bb, SEAT, 2.17);
    const steerFoot = [front[0] - 0.162, front[1] - 0.053];   // the steering axis passes just behind the front axle
    const crown = along(steerFoot, HEAD, 1.47); // fork crown, above the tyre
    const headLo = along(crown, HEAD, 0.06);
    const headHi = along(crown, HEAD, 0.66);
    const CRANK = 0.6;                          // crank length
    const CRANK0 = 212;                         // rest angle: the near pedal back and up, the far one forward and down,
                                                // so both show: one against the rear wheel, one in the open before the front wheel
    const REAR_Y = 0.24;                        // half the width between the rear dropouts
    const FORK_Y = 0.17;                        // half the width between the fork blades
    const DRIVE_Y = -0.19;                      // the plane of the chainring, the chain and the cog

    const tube = (name, a, b, r, ya = 0, yb = ya) =>
      k.tube([[a[0], ya, a[1]], [b[0], yb, b[1]]], r, { seg: 12 }).name(name);

    // ---- frame ----
    tube('seat-tube', bb, seatTop, 0.065);
    tube('top-tube', along(bb, SEAT, 2.07), along(crown, HEAD, 0.5), 0.06);
    tube('down-tube', bb, along(crown, HEAD, 0.14), 0.07);
    tube('head-tube', headLo, headHi, 0.09);
    k.cylinder(0.1, 0.3, { axis: 'y', seg: 24 }).at(bb[0], 0, bb[1]).name('bottom-bracket');
    for (const [side, s] of [['near', -1], ['far', 1]]) {
      tube(`seat-stay-${side}`, along(bb, SEAT, 2.1), rear, 0.032, s * 0.05, s * REAR_Y);
      tube(`chain-stay-${side}`, bb, rear, 0.034, s * 0.11, s * REAR_Y);
      k.cylinder(0.08, 0.1, { axis: 'y', seg: 16 }).at(rear[0], s * (REAR_Y + 0.01), rear[1]).name(`rear-nut-${side}`);
    }

    // ---- fork, stem, handlebar ----
    const bend = along(steerFoot, HEAD, 0.45);
    for (const [side, s] of [['near', -1], ['far', 1]]) {
      k.tube([[crown[0], s * FORK_Y, crown[1]], [bend[0], s * FORK_Y, bend[1]], [front[0], s * FORK_Y, front[1]]], 0.042, { seg: 12 })
        .name(`fork-${side}`);
      k.cylinder(0.07, 0.1, { axis: 'y', seg: 16 }).at(front[0], s * (FORK_Y + 0.01), front[1]).name(`front-nut-${side}`);
    }
    k.tube([[crown[0], -FORK_Y, crown[1]], [crown[0], FORK_Y, crown[1]]], 0.05, { seg: 12 }).name('fork-crown');
    // a tall, short stem: the bar sits clear above the head tube, so both halves of it show
    const stemTop = along(headHi, HEAD, 0.34);
    const clamp = [stemTop[0] + 0.2, stemTop[1] + 0.04];
    k.tube(k.polyline([[headHi[0], 0, headHi[1]], [stemTop[0], 0, stemTop[1]], [clamp[0], 0, clamp[1]]], { round: 0.08 }), 0.05,
      { smooth: false, seg: 12 }).name('stem');
    k.cylinder(0.064, 0.2, { axis: 'y', seg: 16 }).at(clamp[0], 0, clamp[1]).name('stem-clamp');
    k.tube([[clamp[0], -1.0, clamp[1]], [clamp[0], 1.0, clamp[1]]], 0.04, { seg: 12 }).name('handlebar');
    for (const [side, s] of [['near', -1], ['far', 1]]) {
      k.cylinder(0.068, 0.42, { axis: 'y', seg: 20 }).at(clamp[0], s * 0.8, clamp[1]).name(`grip-${side}`);
    }

    // ---- seat post and saddle ----
    const post = tube('seat-post', seatTop, along(seatTop, SEAT, 0.42), 0.045);
    const saddleOutline = k.spline([
      [0.56, 0], [0.36, 0.07], [0.08, 0.1], [-0.18, 0.19], [-0.4, 0.26], [-0.52, 0.17],
      [-0.56, 0], [-0.52, -0.17], [-0.4, -0.26], [-0.18, -0.19], [0.08, -0.1], [0.36, -0.07],
    ]);
    k.prism(saddleOutline, 0.13, { round: 0.05 }).on(post, -0.09, 0).move(0, 0, -0.045).name('saddle');

    // ---- wheels: everything in a wheel group turns about the axle ----
    // The tyre is a round section with a flat inner side, so its inner edge is one crisp circle all the way round.
    const tireSection = Array.from({ length: 25 }, (_, i) => {
      const a = rad(-135 + (270 * i) / 24);
      return [R - TIRE + TIRE * Math.cos(a), TIRE * Math.sin(a)];
    });
    const wheel = (name, at, hubWidth) => {
      const g = k.group().at(at[0], 0, at[1]).name(name);
      const tire = k.lathe(tireSection, { closed: true, axis: 'y', seg: 72 }).name(`${name}-tire`).hero('wheels');
      // a thin disc in the plate colour: it is the wheel's click target and hides what passes behind the wheel.
      // Its edge ends in the middle of the tyre's section, well under the surface.
      const disc = k.prism(k.circle(R - TIRE, 72), 0.02, { axis: 'y' })
        .name(`${name}-disc`).hero('wheels').fillWith('plate').pattern(false);
      const RIM = R - 2 * TIRE - 0.055;         // the rim's inner edge: one quiet circle on the disc
      const rim = k.outline(k.circle(RIM, 72), { plane: 'xz' }).at(0, -0.012, 0).tone('crease').name(`${name}-rim`);
      const spokes = k.strokes(Array.from({ length: 12 }, (_, i) => {
        const a = rad(i * 30 + 15);
        return [[0.05 * Math.cos(a), -0.012, 0.05 * Math.sin(a)], [RIM * Math.cos(a), -0.012, RIM * Math.sin(a)]];
      })).name(`${name}-spokes`);
      const hub = k.cylinder(0.055, hubWidth, { axis: 'y', seg: 16 }).name(`${name}-hub`);
      g.add(tire, disc, rim, spokes, hub);
      return g;
    };
    const rearWheel = wheel('rear-wheel', rear, 2 * REAR_Y - 0.06);
    const frontWheel = wheel('front-wheel', front, 2 * FORK_Y - 0.06);

    // ---- drive: chainring, cranks and pedals turn about the bottom bracket; the cog rides with the rear wheel ----
    rearWheel.add(k.prism(k.gear(10, 0.19, 0.045), 0.03, { axis: 'y' }).at(0, DRIVE_Y, 0).name('cog'));

    const crank = k.group().at(bb[0], 0, bb[1]).name('crank');
    let ringShape = k.circle(0.4, 40);
    for (let i = 0; i < 5; i++) {
      const a = rad(i * 72 + 36);
      ringShape = ringShape.hole(k.circle(0.08, 14), 0.24 * Math.cos(a), 0.24 * Math.sin(a));
    }
    const chainring = k.prism(ringShape, 0.03, { axis: 'y' }).at(0, DRIVE_Y, 0).name('chainring').hero('wheels');
    const axle = k.cylinder(0.045, 0.66, { axis: 'y', seg: 16 }).name('crank-axle');   // its ends show as the crank bolts
    const arm = (name, s) => k.prism(k.pill(CRANK + 0.16, 0.16), 0.06, { axis: 'y' })
      .at((-s * CRANK) / 2, s * 0.27, 0).name(name).hero('wheels');
    const pedal = (name, s) => k.box(0.3, 0.26, 0.08, { r: 0.04 })
      .pivot(0, 0, 0.04).rot(0, -CRANK0, 0).at(-s * CRANK, s * 0.4, -0.04).name(name).hero('wheels');
    const pedalNear = pedal('pedal-near', -1);
    const pedalFar = pedal('pedal-far', 1);
    crank.add(axle, chainring, arm('crank-near', -1), arm('crank-far', 1), pedalNear, pedalFar);
    crank.rot(0, CRANK0, 0);

    // the chain: one dashed line (the links) round the chainring and the cog
    const chainPath = (() => {
      const r1 = 0.45, r2 = 0.21;
      const dx = bb[0] - rear[0], dz = bb[1] - rear[1];
      const phi = Math.atan2(dz, dx);                         // from the cog toward the chainring
      const beta = Math.asin((r1 - r2) / Math.hypot(dx, dz));
      const up = phi + Math.PI / 2 + beta, down = phi - Math.PI / 2 - beta;   // where the straight runs touch
      const pts = [];
      for (let i = 0; i <= 28; i++) {                          // round the front of the chainring
        const a = down + ((up - down) * i) / 28;
        pts.push([bb[0] + r1 * Math.cos(a), DRIVE_Y, bb[1] + r1 * Math.sin(a)]);
      }
      for (let i = 0; i <= 14; i++) {                          // round the back of the cog
        const a = up + ((down + 2 * Math.PI - up) * i) / 14;
        pts.push([rear[0] + r2 * Math.cos(a), DRIVE_Y, rear[1] + r2 * Math.sin(a)]);
      }
      pts.push(pts[0]);
      return pts;
    })();
    k.stroke(chainPath).name('chain').tone('contour').weight(1.5).dash(3, 2.5);

    // ---- the ground: a dashed bay under the bike. It is a part, so the frame always has room for it ----
    k.outline(k.pill(front[0] - rear[0] + 2 * R - 0.2, 1.5), { plane: 'xy' })
      .at((rear[0] + front[0]) / 2, 0, 0).dash(5, 5).name('ground');

    return { rearWheel, frontWheel, crank, pedalNear, pedalFar };
  },

  on: {
    click(id, s) { s.add('roll', 1); },
  },

  update(f) {
    const { rearWheel, frontWheel, crank, pedalNear, pedalFar } = f.refs;
    // hover: a small nudge forward. press: the pedals wind back a little, the way a rider sets off.
    const crankTurn = 360 * f.s.roll + 7 * f.hover('wheels') - 12 * f.press('wheels');
    const wheelTurn = 720 * f.s.roll + 12 * f.hover('wheels');
    rearWheel.turn(0, wheelTurn, 0);
    frontWheel.turn(0, wheelTurn, 0);
    crank.turn(0, crankTurn, 0);
    pedalNear.turn(0, -crankTurn, 0);           // pedals stay level while the crank goes round
    pedalFar.turn(0, -crankTurn, 0);
  },

  demo: [
    { at: 3.0, click: 'wheels' },       // the cursor comes in, lands on the hero and clicks
    { at: 3.6, move: [0.5, 0.9] },      // then steps back below the bike while everything spins
    { at: 6.2, leave: true },
  ],
};
