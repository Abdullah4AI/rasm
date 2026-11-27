// Retro terminal: a boxy monitor on a stand and a small keyboard. The hero is the Enter key:
// it glows on hover, and every press types one more line on the screen.

const ROWS = 5;

export default {
  id: 'retro-terminal',
  title: 'A retro computer terminal with a keyboard; pressing Enter types a line on the screen',
  style: 'bits',
  accent: '#f5821f',
  theme: 'dark',
  intro: 'assemble',
  duration: 9,
  states: { typed: { value: 1, k: 70, c: 17 } },

  build(k) {
    // ---- stand
    const base = k.box(3.1, 2.3, 0.34, { r: 0.4, round: 0.05 }).at(0, 0.9, 0).name('base');
    const neck = k.box(1.0, 0.55, 0.72, { r: 0.12 }).on(base, 0, 0.3).name('neck');

    // ---- monitor: a front bezel and a smaller housing behind it (both drawn as front views, extruded in depth)
    const bezel = k.prism(k.rrect(4.4, 3.5, 0.6), 1.5, { axis: 'y', round: 0.14 }).name('bezel');
    bezel.on(neck, 0, -0.35);
    const [bx, by, mid] = bezel.center;                // where on() put it: mid is the height of its centre
    const back = k.prism(k.rrect(3.4, 2.7, 0.5), 1.2, { axis: 'y', round: 0.1 }).name('housing');
    back.at(bx, by + 1.3, mid);

    // ---- screen and its marks sit just in front of the bezel
    const front = bezel.bounds().min[1];               // y of the bezel's front face
    const screen = k.face(k.rrect(3.3, 2.45, 0.3), { plane: 'xz' }).at(0, front, mid + 0.18).name('screen');
    k.outline(k.circle(0.07, 20), { plane: 'xz' }).at(-1.75, front - 0.002, mid - 1.4);
    k.outline(k.pill(1.25, 0.13), { plane: 'xz' }).at(1.05, front - 0.002, mid - 1.4);

    // ---- lines of "text": a chevron and one or two pills per row
    const rows = [];
    const widths = [[0.55, 0.45], [1.7], [1.05], [0.42, 0.8], [0.95, 0.3]];
    for (let i = 0; i < ROWS; i++) {
      const z = mid + 0.18 + 0.88 - i * 0.42;
      const row = k.group().at(0, front - 0.004, z);
      row.add(k.stroke([[-1.32, 0, 0.09], [-1.2, 0, 0], [-1.32, 0, -0.09]]).tone('crease'));
      let x = -0.98;
      for (const w of widths[i]) {
        row.add(k.outline(k.pill(w, 0.15), { plane: 'xz' }).tone('crease').at(x + w / 2, 0, 0));
        x += w + 0.16;
      }
      rows.push({ row, end: x - 0.04, z });
    }
    // the caret rests at the end of the first row; update() moves it from there with offset()
    const caret = k.face(k.rect(0.12, 0.26), { plane: 'xz' }).at(rows[0].end + 0.12, front - 0.006, rows[0].z).accent().name('caret');

    // ---- keyboard: three rows of ten keys, then a small key, the space bar and the wide Enter key
    const kx = -0.5, ky = -2.35, pitch = 0.4;
    k.box(4.5, 1.8, 0.26, { r: 0.22, round: 0.04 }).at(kx, ky, 0).name('keyboard');
    const cap = (w) => k.box(w, 0.33, 0.14, { r: 0.05, taper: 0.035, rim: false });
    const keys = k.group().at(kx, ky, 0.26);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 10; c++) keys.add(cap(0.33).at(-1.8 + c * pitch, 0.6 - r * pitch, 0));
    keys.add(cap(0.33).at(-1.8, -0.6, 0));
    keys.add(cap(2.33).at(-0.4, -0.6, 0));
    const enter = cap(0.73).at(1.6, -0.6, 0).name('enter').hero();
    keys.add(enter);
    return { rows, caret, enter };
  },

  on: {
    click(id, s) {
      if (s.target('typed') >= ROWS) s.set('typed', 1); else s.add('typed', 1);
    },
  },

  update(f) {
    const { rows, caret, enter } = f.refs;
    // the key: a small lift under the pointer, a firm dip when pressed
    enter.offset(0, 0, 0.025 * f.hover('enter') - 0.075 * f.press('enter'));

    // rows appear one after another as `typed` grows
    const typed = f.s.typed;
    rows.forEach(({ row }, i) => {
      const p = f.clamp(typed - i);
      row.alpha(p > 0.02 ? 1 : 0).draw(f.clamp(p * 1.15));
    });
    // the caret sits at the end of the newest row and blinks
    const i = Math.max(0, Math.min(ROWS - 1, Math.round(typed) - 1));
    const blink = f.reduced ? 1 : (Math.sin(f.t * 5.2) > -0.25 ? 1 : 0);
    caret.offset(rows[i].end - rows[0].end, 0, rows[i].z - rows[0].z).alpha(f.clamp((typed - i) * 2 - 1) * blink);
  },

  demo: [
    { at: 2.3, hover: 'enter' },
    { at: 3.0, click: 'enter' },
    { at: 4.0, click: 'enter' },
    { at: 5.0, click: 'enter' },
    { at: 6.0, click: 'enter' },
    { at: 7.2, leave: true },
  ],
};
