// A date palm (nakhla): a ringed trunk, a crown of arching fronds and three hanging bunches of dates.
// Hover a bunch and it swings a little on its stalk. Click it and one date drops, bounces and stays on the sand.
// The rules: one module, no imports, no Math.random or Date.now. Every frame comes from the clock f.t and the states.

const RAD = Math.PI / 180;
const SPARE = 4;                       // dates each bunch can have in play at once (three of them rest on the sand)
const DATE_R = 0.12, DATE_L = 0.45;   // one date: a capsule, radius and overall length

// The camera stands at azimuth -45. `turn` is the angle from "toward the camera", positive to the right of the
// picture, so the layout below can be read as it will be seen.
const toward = (turn) => turn - 45;

// The three bunches: one on each side of the trunk and one hanging in front of it. `stalk` is the direction the
// stalk leaves the head in; the front one starts off to the side so that its arch is seen and not foreshortened.
const BUNCHES = [
  { turn: -76, reach: 1.1, tip: 0.12, stalk: -76 },
  { turn: 20, reach: 0.94, tip: 0.0, stalk: 20 },
  { turn: 84, reach: 1.16, tip: 0.2, stalk: 84 },
];

// The crown, as seen: long fronds arch out to the sides and the back, steeper shorter ones come toward the viewer
// so that nothing hangs in front of the bunches. elev: the angle a frond leaves the head at; bend: how far it
// curls over; len: its length; w: half its width; teeth: leaflets on each side.
const FRONDS = [
  { turn: -98, elev: 46, bend: 122, len: 3.9, w: 0.6, teeth: 8 },
  { turn: 97, elev: 48, bend: 124, len: 3.9, w: 0.6, teeth: 8 },
  { turn: -146, elev: 52, bend: 114, len: 3.7, w: 0.58, teeth: 8 },
  { turn: 144, elev: 50, bend: 116, len: 3.7, w: 0.58, teeth: 8 },
  { turn: 182, elev: 56, bend: 110, len: 3.5, w: 0.56, teeth: 8 },
  { turn: -58, elev: 66, bend: 106, len: 3.2, w: 0.52, teeth: 7 },
  { turn: 58, elev: 64, bend: 108, len: 3.2, w: 0.52, teeth: 7 },
  { turn: -124, elev: 72, bend: 98, len: 3.1, w: 0.5, teeth: 7 },
  { turn: 122, elev: 74, bend: 96, len: 3.1, w: 0.5, teeth: 7 },
];

// One frond: a thin blade along an arching midrib, folded like a roof along it. A broad base clasps the head,
// narrows to a bare stem, then the edge is cut into leaflets that lean toward the tip. It is a closed skin (a
// stretched ball): u runs from the base to the tip, v goes once round the blade: left edge, top of the midrib,
// right edge, underside. The two faces meet in a knife edge, so the edge is drawn as one line.
function frond(k, o) {
  const nu = 2 * o.teeth + 3, s0 = o.stem ?? 0.2, N = 48;  // base, neck, then leaflet tip and notch in turn
  const ca = Math.cos(o.az * RAD), sa = Math.sin(o.az * RAD);
  const ang = (s) => (o.elev - o.bend * Math.pow(s, 1.5)) * RAD;     // it curls over faster toward the tip
  const rib = [[o.r0, o.z0]];
  for (let n = 0; n < N; n++) {
    const a = ang((n + 0.5) / N), last = rib[n];
    rib.push([last[0] + (o.len / N) * Math.cos(a), last[1] + (o.len / N) * Math.sin(a)]);
  }
  const at = (s) => {                                       // the midrib and its upward normal, in the frond's (r, z) plane
    const x = Math.min(Math.max(s, 0), 1) * N, n = Math.min(Math.floor(x), N - 1), t = x - n, a = ang(s);
    return { r: rib[n][0] + (rib[n + 1][0] - rib[n][0]) * t, z: rib[n][1] + (rib[n + 1][1] - rib[n][1]) * t, nr: -Math.sin(a), nz: Math.cos(a) };
  };
  const step = (1 - s0) / (nu - 2);
  const droop = Math.sin(o.fold * RAD), flat = Math.cos(o.fold * RAD);
  return k.surface((u, v) => {
    const i = Math.round(u * nu), j = Math.round(v * 4) % 4;
    if (i === 0 || i === nu) { const c = at(i ? 1 : 0); return [c.r * ca, c.r * sa, c.z]; }   // both ends close in a point
    let s = i === 1 ? 0.03 : s0 + (i - 2) * step;
    let hw = i === 1 ? o.base : 0.045;                                // half width: the broad base, the bare stem
    if (i >= 3) {
      const q = (s - s0) / (1 - s0);
      const full = o.w * Math.pow(Math.sin(Math.PI * Math.pow(q, 0.55)), 0.7);
      const tip = i % 2 === 1;
      hw = tip ? Math.max(full, 0.06) : 0.045;
      if (tip && j % 2 === 0) s = Math.min(1 - 0.2 * step, s + Math.min(o.lean * full / o.len, 0.85 * (1 - s)));   // tips lean toward the end
    }
    const c = at(s);
    if (j === 1) return [c.r * ca, c.r * sa, c.z];                    // the top of the midrib
    if (j === 3) return [(c.r - 0.04 * c.nr) * ca, (c.r - 0.04 * c.nr) * sa, c.z - 0.04 * c.nz];   // its underside
    const lat = (j - 1) * hw * flat, down = hw * droop;               // an edge: out to the side and a little down
    const r = c.r - down * c.nr, z = c.z - down * c.nz;
    return [r * ca - lat * sa, r * sa + lat * ca, z];
  }, nu, 4);
}

// One bunch of dates as a single solid: capsules hanging in tiers below the tip of the stalk (the origin).
function clusterGeo(k) {
  const tiers = [
    { z: -0.37, n: 2, rr: 0.12, tilt: 6, a0: 20 },
    { z: -0.64, n: 3, rr: 0.2, tilt: 10, a0: 80 },
    { z: -0.91, n: 3, rr: 0.19, tilt: 8, a0: 140 },
    { z: -1.14, n: 1, rr: 0, tilt: 0, a0: 0 },
  ];
  const dates = [];
  for (const t of tiers) {
    for (let n = 0; n < t.n; n++) {
      const a = (t.a0 + (n * 360) / t.n) * RAD, ca = Math.cos(a), sa = Math.sin(a);
      const ct = Math.cos(t.tilt * RAD), st = Math.sin(t.tilt * RAD);
      dates.push(k.geo.mapGeo(k.geo.capsule(DATE_R, DATE_L, 14), (x, y, z) => {
        const up = z - DATE_L / 2;                                   // measured from the middle of the date
        const out = x * ca + y * sa, along = -x * sa + y * ca;
        const o2 = out * ct - up * st + t.rr, u2 = out * st + up * ct;   // the lower end swings outward
        return [o2 * ca - along * sa, o2 * sa + along * ca, u2 + t.z];
      }));
    }
  }
  return k.geo.mergeGeos(dates);
}

export default {
  id: 'date-palm',
  title: 'A date palm with a ringed trunk, arching fronds and three bunches of dates; a bunch swings when hovered and drops a date when clicked',
  style: 'sketch',                    // pencil. Any of the nine works: ink | spot | bits | duo | tint | block | xray | dots | sketch
  accent: '#f5821f',                  // the coloured pencil of the bunches: change this one colour to restyle
  intro: 'trace',                     // the drawing is pencilled in, ground up
  camera: { zoom: 1.12 },             // the crown is round, so the corners of its box are empty: come a little closer
  stage: { footprint: false },        // the sand patch is the footprint

  states: {
    sway0: { value: 0, k: 44, c: 2.6 }, sway1: { value: 0, k: 44, c: 2.6 }, sway2: { value: 0, k: 44, c: 2.6 },   // loose springs: pendulums
    drop0: { mode: 'tween', dur: 0.95, ease: 'linear' },             // one unit per date that has left the bunch
    drop1: { mode: 'tween', dur: 0.95, ease: 'linear' },
    drop2: { mode: 'tween', dur: 0.95, ease: 'linear' },
  },

  build(k) {
    // A patch of sand with a loose, hand-drawn outline: where the dates land.
    const edge = [1.96, 1.84, 1.92, 2.04, 1.88, 1.82, 2.0, 1.86].map((r, n) => [r * Math.cos(n * 45 * RAD), r * Math.sin(n * 45 * RAD)]);
    const sand = k.prism(k.spline(edge), 0.07, { round: 0.03 }).name('sand');

    // Trunk: a root cone, then rings that each widen upward, like the stubs of old leaf bases, and a rounded
    // head where the fronds and the stalks come out.
    const rings = 9, ringH = 0.36, rootH = 0.2;
    const profile = [[0.46, 0], [0.33, rootH]];
    for (let i = 0; i < rings; i++) {
      const z = rootH + i * ringH, r = 0.3 - 0.003 * i + 0.022 * Math.max(0, i - 6);
      profile.push([r, z], [r + 0.06, z + ringH - 0.04]);
    }
    const crownZ = rootH + rings * ringH;
    for (let a = 0; a <= 90; a += 15) profile.push([0.33 * Math.cos(a * RAD), crownZ + 0.36 * Math.sin(a * RAD)]);   // a smooth bud
    const trunk = k.lathe(profile, { seg: 36 }).on(sand).name('trunk');
    const top = trunk.top - 0.16;                                    // the fronds and stalks are placed from here

    // The flatter a frond leaves the head, the lower on it it starts.
    FRONDS.forEach((o, n) => {
      const low = (90 - o.elev) / 44;
      frond(k, { ...o, az: toward(o.turn), r0: 0.06 + 0.08 * low, z0: top - 0.08 - 0.16 * low, fold: 24, lean: 1.0, base: 0.17 }).name('frond-' + n);
    });
    frond(k, { az: toward(-150), elev: 89, bend: 22, len: 1.8, w: 0.2, teeth: 4, r0: 0.0, z0: top - 0.1, fold: 24, lean: 1.2, stem: 0.3, base: 0.1 }).name('spear');

    // The bunches. Each is a stalk that arches out of the crown and a cluster of dates hanging from its tip.
    const bunches = BUNCHES.map((b, i) => {
      const id = 'bunch-' + i;
      const az = toward(b.turn);
      const out = (r, z, turn = b.turn) => [r * Math.cos(toward(turn) * RAD), r * Math.sin(toward(turn) * RAD), z];
      const tip = out(b.reach, top - 0.5 + b.tip);
      const mid = (2 * b.stalk + b.turn) / 3, near = (b.stalk + 3 * b.turn) / 4;   // the stalk swings round to its bunch
      k.tube([out(0.05, top - 0.16, b.stalk), out(0.6, top + 0.06 + b.tip * 0.5, mid), out(b.reach - 0.1, top - 0.14 + b.tip, near), tip], 0.045, { seg: 16, scale: [1, 0.65] })
        .name('stalk-' + i).hero(id);
      const cluster = k.mesh(clusterGeo(k)).at(tip[0], tip[1], tip[2]).name('dates-' + i).hero(id);
      const strands = k.strokes([[0.11, 0.04, -0.2], [-0.1, -0.05, -0.2], [0.05, 0.18, -0.46], [-0.19, -0.02, -0.46], [0.1, -0.16, -0.46]]
        .map((end) => [[0, 0, 0.02], end])).name('strands-' + i).accent();
      cluster.add(strands);

      // The dates that can fall. Each rests where it will land; update() lifts it back into the bunch until its click.
      const start = [tip[0], tip[1], tip[2] - 1.14];                 // the lowest date of the cluster
      const falls = [];
      for (let j = 0; j < SPARE; j++) {
        const [da, d] = [[35, 0.42], [-50, 0.4], [125, 0.5], [-130, 0.46]][j];
        const a = (az + da) * RAD, heading = 25 + j * 70 + i * 40;
        const land = [tip[0] + d * Math.cos(a), tip[1] + d * Math.sin(a), sand.top + DATE_R];
        const date = k.capsule(DATE_R, DATE_L, { axis: 'x', seg: 14 }).name('date-' + i + '-' + j).accent();
        k.group(date).rot(0, 0, heading).at(land[0], land[1], land[2]);
        const ch = Math.cos(heading * RAD), sh = Math.sin(heading * RAD);
        const dx = start[0] - land[0], dy = start[1] - land[1];
        falls.push({ date, back: [dx * ch + dy * sh, -dx * sh + dy * ch], height: start[2] - (sand.top + DATE_L / 2) });
      }
      return { cluster, falls };
    });
    return { bunches };
  },

  on: {
    hover(id, s) { s.kick('sway' + id.slice(-1), 2.6); },          // a touch sets the bunch swinging, gently: it must stay under the pointer
    click(id, s) { s.add('drop' + id.slice(-1), 1); s.kick('sway' + id.slice(-1), -5); },   // a date lets go, the bunch jolts
  },

  update(f) {
    f.refs.bunches.forEach((b, i) => {
      const id = 'bunch-' + i;
      // the swing, across the picture: a turn about the line of sight
      const swing = (f.reduced ? 0 : 6.5 * f.s['sway' + i]) + 2.5 * f.hover(id);   // less motion asked for: a lean, no swinging
      b.cluster.turn(0.7071 * swing, -0.7071 * swing, 0).offset(0, 0, -0.05 * f.press(id));

      const v = f.s['drop' + i];
      const gone = Math.ceil(v - 1e-6);                              // dates that have left the bunch so far
      b.falls.forEach((d, j) => {
        const last = gone - ((((gone - 1 - j) % SPARE) + SPARE) % SPARE);   // the latest click that used this date
        if (last < 1) { d.date.alpha(0); return; }
        const age = v - (last - 1);                                  // 0..1 in the air, more once it lies on the sand
        const p = f.clamp(age, 0, 1);
        let lift;                                                    // height above standing on end on the sand
        if (p < 0.56) { const q = p / 0.56; lift = d.height * (1 - q * q); }
        else if (p < 0.84) { const q = (p - 0.56) / 0.28; lift = 0.26 * 4 * q * (1 - q); }
        else { const q = (p - 0.84) / 0.16; lift = 0.07 * 4 * q * (1 - q); }
        const upright = 1 - f.ramp(p, 0.52, 0.96, 'outQuad');        // it falls on end, then topples over
        const stand = (DATE_L / 2 - DATE_R) * Math.sin(upright * 90 * RAD);
        d.date.offset(d.back[0] * (1 - p), d.back[1] * (1 - p), lift + stand).turn(0, 90 * upright, 0);
        // seen as soon as it lets go; the oldest one fades while a fourth is in the air; all fade as a loop ends
        d.date.alpha(f.ramp(p, 0, 0.05) * (1 - f.ramp(age, SPARE - 1, SPARE - 0.35)) * f.ramp(f.intro, 0.8, 1));
      });
    });
  },

  // A scripted pointer, used for video and for `?demo=1`. Times are in seconds; the ids are hero ids.
  demo: [
    { at: 3.0, hover: 'bunch-0' },
    { at: 3.8, click: 'bunch-0' },
    { at: 5.1, click: 'bunch-0' },
    { at: 6.5, hover: 'bunch-2' },
    { at: 7.1, click: 'bunch-2' },
    { at: 8.4, click: 'bunch-1' },
    { at: 9.9, leave: true },
  ],
};
