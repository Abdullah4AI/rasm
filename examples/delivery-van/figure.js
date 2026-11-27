// Delivery van
// A still isometric icon for a logistics landing page: a high-roof panel van seen from the front right.
// No hero, no intro, no demo: it answers nothing and does not move. The one colour is the body.
// The van's nose points to +x (right of the picture); its near side faces -y (left of the picture).
//
// The look is the built-in two-tone style (duo) with two changes:
//   1. The body's two blues. Stock duo never paints the accent itself on a solid: it derives a lighter top
//      (#4379ff) and a darker side (#2759d5) from it. Here the walls are the brand blue exactly and the top is a
//      tint of it. TO CHANGE THE BRAND COLOUR, change BRAND and TINT below (TINT is BRAND mixed 24% toward white).
//   2. On dark pages only, the tyres are graphite. They are filled with the line colour, which is near-black on a
//      light page and near-white on a dark one, and white tyres are the one thing a negative gets wrong.

const BRAND = '#2f6bff';              // the brand blue: the walls of the van
const TINT = '#618fff';               // the same blue, lit: roof and bonnet

export default {
  id: 'delivery-van',
  title: 'A delivery van seen from the front right',
  style: {
    extends: 'duo',                                   // two-tone: tops light, every other face one darker tone
    hero: { ramp: [TINT, BRAND, BRAND] },             // lit, middle, shade
    dark: { inkFill: '#555862' },
  },
  accent: BRAND,
  intro: 'none',                      // a still: everything is there at t = 0
  hero: false,                        // a plain icon: no part answers the pointer
  stage: false,                       // no floor grid, no footprint: the van alone
  aspect: '1 / 1',                    // an icon: a square frame
  fit: { pad: 0.08 },                 // fill the square, with a little air

  build(k) {
    // ---- the plan (the van is 6 long, 2.4 wide, 3 tall) ----
    const W = 2.4;                    // width, along y
    const X0 = -3.0, X1 = 3.0;        // rear end, nose
    const Z0 = 0.42, ZR = 3.0;        // underside, roof
    const RW = 0.55, RA = 0.69;       // wheel radius, wheel-arch radius
    const XR = -1.8, XF = 1.7;        // rear and front axle
    const SIDE = -W / 2;              // the near side wall, y = -1.2
    const HAIR = 0.003;               // marks sit this far in front of the surface they are on
    const WALL = SIDE - HAIR;         // where the marks on the near side wall sit

    // ---- body: the side view, extruded across the width ----
    const NOSE = [X1, 1.4];           // top of the grille, where the bonnet starts
    const COWL = [2.15, 1.6];         // where the bonnet meets the windscreen
    const BROW = [1.32, ZR];          // where the windscreen meets the roof
    const side = k.poly([[X0, Z0], [X1, Z0], NOSE, COWL, BROW, [X0, ZR]],
      { round: [0.06, 0.08, 0, 0, 0, 0.1] });   // sharp where a line should show (nose, cowl, brow), eased at the rear
    k.prism(side, W, { axis: 'y' }).sit(Z0).name('body').accent();

    // ---- wheels: the tyre stands a little proud of the wall; the arch is a line on the wall around it ----
    const foot = (Math.asin((RW - Z0) / RA) * 180) / Math.PI;       // the arch meets the underside this far below the axle
    for (const [x, tag] of [[XR, 'rear'], [XF, 'front']]) {
      k.cylinder(RW, 0.44, { axis: 'y', seg: 40 }).at(x, SIDE + 0.18, 0).sit().name(`tyre-${tag}-near`).fillWith('ink');
      k.cylinder(RW, 0.44, { axis: 'y', seg: 24 }).at(x, -SIDE - 0.18, 0).sit().name(`tyre-${tag}-far`).fillWith('ink');
      k.cylinder(0.3, 0.06, { axis: 'y', seg: 32 }).at(x, SIDE - 0.055, RW).name(`hub-${tag}`);
      k.stroke(k.arc(RA, -foot, 180 + foot, { plane: 'xz', at: [x, WALL, RW], seg: 64 })).tone('ink').name(`arch-${tag}`);
    }
    k.box(0.28, W - 0.06, 0.32, { r: 0.05 }).at(X1 - 0.02, 0, Z0).name('bumper');   // a band across the foot of the nose

    // ---- glass ----
    const run = BROW[0] - COWL[0], rise = BROW[1] - COWL[1];          // the windscreen slope
    const len = Math.hypot(run, rise);
    const lean = (Math.atan2(-run, rise) * 180) / Math.PI;            // how far it leans back from upright
    const mid = 0.78;                                                 // centre of the glass, measured up the slope
    k.face(k.rrect(1.9, 1.16, 0.1), { plane: 'yz' }).rot(0, -lean, 0)
      .at(COWL[0] + (run / len) * mid + HAIR, 0, COWL[1] + (rise / len) * mid + HAIR).name('windscreen');
    const slope = -run / rise;                                        // x lost per unit of height on the pillar
    const pillarAt = (z) => COWL[0] - slope * (z - COWL[1]);          // where the windscreen edge is at height z
    const sill = 1.8, head = 2.68, pillar = 0.2;                      // door window: bottom, top, pillar width
    k.face(k.poly([[0.74, sill], [pillarAt(sill) - pillar, sill], [pillarAt(head) - pillar, head], [0.74, head]],
      { round: 0.08 }), { plane: 'xz' }).at(0, WALL, 0).name('door-window');

    // ---- the face of the van ----
    k.face(k.rrect(1.0, 0.28, 0.08), { plane: 'yz' }).at(X1 + HAIR, 0, 1.04).name('grille');
    for (const [y, tag] of [[-0.86, 'near'], [0.86, 'far']]) {
      k.face(k.rrect(0.38, 0.22, 0.08), { plane: 'yz' }).at(X1 + HAIR, y, 1.06).name(`lamp-${tag}`);
    }
    const MIRROR = 1.92;              // the door mirror stands out from the foot of the pillar
    k.box(0.1, 0.26, 0.42, { r: 0.035 }).at(MIRROR, SIDE - 0.12, 1.7).name('mirror');

    // ---- the near side: a sliding door and the cab door (they share one shut line), two handles ----
    const SHUT = 0.6, SILL = 0.62, TOP = SILL + 2.22;                 // the shut line; the foot and the head of both doors
    k.outline(k.rrect(1.58, 2.22, 0.08), { plane: 'xz' }).at(SHUT - 0.79, WALL, SILL + 1.11).tone('ink').name('sliding-door');
    const archAt = (x) => RW + Math.sqrt(RA * RA - (x - XF) * (x - XF));            // height of the front arch above x
    const archFoot = XF - Math.sqrt(RA * RA - (SILL - RW) * (SILL - RW));           // where that arch meets the door foot
    k.stroke(k.polyline([[archFoot, WALL, SILL], [SHUT, WALL, SILL], [SHUT, WALL, TOP], [pillarAt(TOP), WALL, TOP]],
      { round: 0.08 })).tone('ink').name('cab-door');                 // foot, shut line, head: up to the pillar
    k.stroke([[MIRROR, WALL, archAt(MIRROR)], [MIRROR, WALL, 1.7]]).tone('ink').name('cab-door-front');
    k.outline(k.pill(0.22, 0.07), { plane: 'xz' }).at(SHUT - 0.22, WALL, 1.56).tone('ink').name('handle-cargo');
    k.outline(k.pill(0.22, 0.07), { plane: 'xz' }).at(SHUT + 0.28, WALL, 1.56).tone('ink').name('handle-cab');
  },
};
