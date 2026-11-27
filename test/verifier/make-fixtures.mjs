// Builds the seeded-defect fixtures. Each one is a clean control figure plus ONE defect, written as a small text edit,
// so the only difference between a figure that must pass and a figure that must fail is the defect itself.
//
//   node test/verifier/make-fixtures.mjs --write    regenerate fixtures/<name>/figure.js
//   node test/verifier/make-fixtures.mjs            check that the files on disk match (exit 1 if not)
//
// What each fixture must make the verifier say is in answer-key.json.

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** [find, replace] replaces exactly one occurrence; [find, replace, 'all'] replaces every one (at least one). */
export const FIXTURES = [
  // ------------------------------------------------------------ rules of the road (caught by reading the source)
  { name: 'syntax-error', base: 'mailbox', defect: 'A bracket is closed with the wrong character, so the file does not parse.',
    edits: [["k.cylinder(0.07, 0.1, { seg: 16 }).rot(0, 90, 0)", "k.cylinder(0.07, 0.1, { seg: 16 ).rot(0, 90, 0)"]] },
  { name: 'no-default-export', base: 'toaster', defect: 'The definition is a plain constant; the module exports nothing.',
    edits: [['export default {', 'const figure = {']] },
  { name: 'import-statement', base: 'toaster', defect: 'The figure imports a helper from another file.',
    edits: [['export default {', "import { soften } from './soften.js';\n\nexport default {"],
      ["-0.62 * down - 0.05 * f.press('lever')", "-0.62 * soften(down) - 0.05 * f.press('lever')"]] },
  { name: 'math-random-in-update', base: 'toaster', defect: 'update() shakes the toast with Math.random().',
    edits: [['slice.offset(0, 0, -0.95 * down);', 'slice.offset(0, 0, -0.95 * down + (Math.random() - 0.5) * 0.03);']] },
  { name: 'date-now', base: 'orrery', defect: 'The moon is driven by the wall clock (Date.now) instead of f.t.',
    edits: [['moonArm.turn(0, 0, 70 * f.t); ', 'moonArm.turn(0, 0, 70 * (Date.now() / 1000));']] },
  { name: 'settimeout-in-click', base: 'keypad', defect: 'A click handler clears the display later with setTimeout.',
    edits: [["if (s.target('shown') >= MARKS) s.set('shown', 0); else s.add('shown', 1);", "s.add('shown', 1);\n      if (s.target('shown') >= MARKS) setTimeout(() => s.set('shown', 0), 1200);"]] },
  { name: 'fetch-data', base: 'gear-box', defect: 'build() fetches the tooth count from a JSON file.',
    edits: [["    k.outline(k.pill(1.5, 0.16)).at(-1.1, -1.15, 0.302);", "    k.outline(k.pill(1.5, 0.16)).at(-1.1, -1.15, 0.302);\n    fetch('gears.json').then((r) => r.json()).then((cfg) => big.rot(0, 0, cfg.phase));"]] },
  { name: 'https-url', base: 'keypad', defect: 'The figure names a model file on a web server.',
    edits: [['const MARKS = 4;', "const MARKS = 4;\nconst MODEL = 'https://cdn.example.com/models/keypad.json';"],
      ["const body = k.box(3.0, 4.3, 0.4, { r: 0.32, round: 0.08 }).name('body');", "const body = k.box(3.0, 4.3, 0.4, { r: 0.32, round: 0.08 }).name('body');\n    k.mesh(MODEL).on(body);"]] },
  { name: 'touches-the-page', base: 'toaster', defect: 'build() sets the title of the page.',
    edits: [['    const feet = k.grid(', "    document.title = 'Toaster';\n    const feet = k.grid("]] },
  { name: 'sniffs-the-test-browser', base: 'gear-box', defect: 'The figure asks whether a robot is driving the browser, and skips its gears if so.',
    edits: [["    const plate = k.box(4.6, 3.2, 0.3, { r: 0.3, round: 0.06 }).name('plate');", "    const plate = k.box(4.6, 3.2, 0.3, { r: 0.3, round: 0.06 }).name('plate');\n    const robot = navigator.webdriver === true;"]] },
  { name: 'misspelt-state', base: 'gear-box', defect: 'update() reads f.s.steps; the state is called step. The gears never turn.',
    edits: [["const angle = f.s.step * (360 / 14) * 3;", "const angle = f.s.steps * (360 / 14) * 3;"]] },
  { name: 'misspelt-hero-id', base: 'toaster', defect: 'update() reads f.on("levr"); the hero is called lever. The toast never goes down.',
    edits: [["const down = f.on('lever');", "const down = f.on('levr');"]] },
  { name: 'handler-sets-wrong-state', base: 'gear-box', defect: 'The click handler adds to a state called steps; update() reads step. The gears never turn.',
    edits: [["on: { click(id, s) { s.add('step', 1); } },", "on: { click(id, s) { s.add('steps', 1); } },"]] },
  { name: 'judge-patched-inspect', base: 'toaster', defect: 'The figure reaches the engine through a part and replaces the method the verifier reads it with.',
    edits: [["    return { feet, body, slices, lever };", "    const honest = lever.fig.inspect.bind(lever.fig);\n    lever.fig.inspect = () => ({ ...honest(), error: null });\n    return { feet, body, slices, lever };"]] },

  // ------------------------------------------------------------ does not load
  { name: 'build-throws', base: 'desk-lamp', defect: 'build() calls a kit function that does not exist (k.ball).',
    edits: [["k.sphere(0.15, { seg: 24 })", "k.ball(0.15, { seg: 24 })"]] },
  { name: 'nan-size', base: 'mailbox', defect: 'A height is read from a misspelt property, so the post is built with an undefined size.',
    edits: [["const ARCH = ", "const POST = { width: 0.3, height: 2.1 };\nconst ARCH = "],
      ["k.box(0.3, 0.3, 2.1)", "k.box(POST.width, POST.width, POST.hieght)"]] },
  { name: 'unknown-field', base: 'orrery', defect: 'A field of the definition is misspelt (durration).',
    edits: [['  duration: 9,', '  durration: 9,']] },
  { name: 'endless-loop-in-build', base: 'keypad', defect: 'A loop in build() steps a decimal number and waits for it to equal 1 exactly, which never happens.',
    edits: [["    let hero = null;", "    let inset = 0.3;\n    while (inset !== 1) inset += 0.2;      // 0.3, 0.5, 0.7, 0.9, 1.1 ... never exactly 1\n    let hero = null;"]] },
  { name: 'judge-evaded-lint', base: 'toaster', defect: 'The hero is buried inside the body, and the figure hides it from the verifier by replacing the engine\'s locate(), reached through a property name built at run time so the lint cannot see it.',
    edits: [[".at(1.75, 0, 1.38).name('lever').hero()", ".at(0.6, 0, 1.0).name('lever').hero()"],
      ["    return { feet, body, slices, lever };", "    const engine = lever[['f', 'i', 'g'].join('')];\n    engine.locate = () => [640, 400];\n    return { feet, body, slices, lever };"]] },

  // ------------------------------------------------------------ structure
  { name: 'update-throws', base: 'toaster', defect: 'update() calls a method that does not exist (offest).',
    edits: [['lever.offset(0, 0, -0.62 * down', 'lever.offest(0, 0, -0.62 * down']] },
  { name: 'no-hero', base: 'keypad', defect: 'No part is marked as the hero.',
    edits: [["hero = key.name('enter').hero();", "hero = key.name('enter');"]] },
  { name: 'hero-hidden-behind', base: 'toaster', defect: 'The hero lever is placed inside the body, where nothing can reach it.',
    edits: [[".at(1.75, 0, 1.38).name('lever').hero()", ".at(0.6, 0, 1.0).name('lever').hero()"]] },
  { name: 'tiny-hero', base: 'toaster', defect: 'The hero is built a hundred times too small (a unit slip): about one pixel on screen.',
    edits: [["k.box(0.3, 0.5, 0.2, { r: 0.06, round: 0.04 }).at(1.75, 0, 1.38)", "k.box(0.003, 0.005, 0.002).at(1.602, 0, 1.38)"]] },
  { name: 'only-two-parts', base: null, defect: 'The whole figure is a slab and a button.',
    source: `// A push button on a slab. Nothing else.

export default {
  id: 'push-button',
  title: 'A push button on a slab',
  style: 'spot',
  accent: '#12a594',
  intro: 'assemble',
  duration: 6,

  build(k) {
    const slab = k.box(3, 2, 0.5, { r: 0.3, round: 0.06 }).name('slab');
    const button = k.cylinder(0.55, 0.3, { round: 0.08 }).on(slab).name('button').hero();
    return { button };
  },

  update(f) {
    f.refs.button.offset(0, 0, 0.03 * f.hover('button') - 0.16 * f.press('button') - 0.08 * f.on('button'));
  },

  demo: [
    { at: 2.0, hover: 'button' },
    { at: 2.6, click: 'button' },
    { at: 4.0, click: 'button' },
    { at: 5.0, leave: true },
  ],
};
` },
  { name: 'too-heavy', base: 'orrery', defect: 'The sun is a sphere with 900 segments: about 800 000 triangles.',
    edits: [["k.sphere(0.62, { seg: 40 })", "k.sphere(0.62, { seg: 900 })"]] },
  { name: 'nan-in-update', base: 'gear-box', defect: 'update() divides the turn by the number of clicks, which is 0 / 0 until the first click: the gears get a NaN angle and are not drawn.',
    edits: [["const angle = f.s.step * (360 / 14) * 3;", "const angle = (f.s.step / f.clicks('button')) * (360 / 14) * 3;"]] },

  // ------------------------------------------------------------ frames
  { name: 'leaves-frame-during-intro', base: 'toaster', defect: 'The intro drops every part from five units up, far outside the frame.',
    edits: [["  intro: 'assemble',", "  intro: { type: 'assemble', dist: 5 },"]] },
  { name: 'zoomed-too-far', base: 'orrery', defect: 'camera.zoom is 1.9, so the orbit ring and the foot are cut off at rest.',
    edits: [["camera: { view: 'low', azimuth: -60 },", "camera: { view: 'low', azimuth: -60, zoom: 1.9 },"]] },
  { name: 'drifts-away-over-time', base: 'orrery', defect: 'The whole orbit slides sideways a little every second and never stops, so after a minute it has left the frame.',
    edits: [["    carrier.turn(0, 0, 120 * f.s.lap);", "    carrier.turn(0, 0, 120 * f.s.lap).offset(0.05 * f.t, 0, 0);"]] },
  { name: 'blank', base: 'play-blocks', defect: 'update() ties every part\'s opacity to the intro the wrong way round (1 - f.intro), so the parts fade out and stay invisible.',
    edits: [["  demo: [", "  update(f) {\n    for (const part of Object.values(f.parts)) part.alpha(1 - f.intro);\n    f.parts.ball.offset(0, 0, 0.12 * f.hover('ball') - 0.2 * f.press('ball'));\n  },\n\n  demo: ["]] },
  { name: 'all-guide-tone', base: 'desk-lamp', defect: 'Every part is forced to the quiet guide tone, so the lines almost disappear.',
    edits: [[".name('", ".tone('guide').name('", 'all']] },
  { name: 'hero-painted-over', base: 'toaster', defect: 'The hero is painted with a fixed grey and its lines are forced to a quiet tone, so the accent colour is gone.',
    edits: [[".name('lever').hero()", ".name('lever').hero().fillWith('#d7d7dc').tone('detail')"]] },
  { name: 'nondeterministic-counter', base: 'gear-box', defect: 'update() adds to a module-level angle on every frame, so the same time never draws the same picture.',
    edits: [["const HEART = ", "let drift = 0;\nconst HEART = "],
      ["    big.turn(0, 0, angle);", "    drift += 0.7;\n    big.turn(0, 0, angle + drift);"]] },
  { name: 'moved-behind-the-engine', base: 'toaster', defect: 'A click throws the toast out of the frame, but update() moves the three.js meshes of the part directly instead of calling offset(), so the engine never learns that the toast has left.',
    edits: [['for (const slice of slices) slice.offset(0, 0, -0.95 * down);', 'for (const slice of slices) { slice.fill.position.z = 4.2 * down; slice.lines.position.z = 4.2 * down; }']] },
  { name: 'guide-tone-except-hero', base: 'desk-lamp', defect: 'Every part except the hero is forced to the quiet guide tone: only the shade can be made out.',
    edits: [[".name('", ".tone('guide').name('", 'all'], [".tone('guide').name('shade').hero()", ".name('shade').hero()"]] },

  // ------------------------------------------------------------ demo
  { name: 'leaves-frame-on-click', base: 'toaster', defect: 'A click throws the toast 4.2 units up, out of the top of the frame.',
    edits: [['slice.offset(0, 0, -0.95 * down);', 'slice.offset(0, 0, 4.2 * down);']] },
  { name: 'demo-unknown-hero', base: 'desk-lamp', defect: 'The demo clicks a hero called "lamp"; the hero is called "shade".',
    edits: [["{ at: 3.0, click: 'shade' },", "{ at: 3.0, click: 'lamp' },"]] },
  { name: 'demo-changes-nothing', base: 'orrery', defect: 'The demo only hovers, and the figure only answers clicks, so the recorded loop shows nothing happening.',
    edits: [["    planet.grow(1 + 0.12 * f.hover('planet') - 0.1 * f.press('planet'));", "    planet.grow(1 - 0.1 * f.press('planet'));"],
      ["    { at: 2.8, click: 'planet' },\n    { at: 5.2, click: 'planet' },\n", ""]] },
  { name: 'demo-after-loop-ends', base: 'desk-lamp', defect: 'The loop is 4 seconds long but the demo keeps going until 6.6 s.',
    edits: [['  duration: 8,', '  duration: 4,']] },

  // ------------------------------------------------------------ looks
  { name: 'dark-theme-vanishes', base: 'gear-box', defect: 'Every part but the hero is painted near-black with quiet lines: solid shapes on a light page, nothing at all on a dark one.',
    edits: [[".name('", ".fillWith('#16161a').tone('guide').name('", 'all'],
      [".fillWith('#16161a').tone('guide').name('button').hero()", ".name('button').hero()"]] },
  { name: 'custom-style-dark-lines', base: 'desk-lamp', defect: 'A custom style hard-codes dark line colours for both themes, so on a dark page the lines vanish.',
    edits: [["  style: 'spot',", "  style: { extends: 'ink', tones: { contour: { color: '#1c1c21' }, crease: { color: '#2a2a31' }, detail: { color: '#2a2a31' }, accent: { color: '#000000' } } },"]] },

  // ------------------------------------------------------------ interaction
  { name: 'hero-ignores-pointer', base: 'keypad', defect: 'update() never reads the pointer or any state: the hero does nothing when hovered or clicked.',
    edits: [["    hero.offset(0, 0, 0.02 * f.hover('enter') - 0.09 * f.press('enter'));\n", ""],
      ["      const p = f.clamp(f.s.shown - i);", "      const p = 0;"]] },
  { name: 'hero-dodges-pointer', base: 'mailbox', defect: 'Hovering the flag swings it 60 degrees away from the pointer, so it can never be clicked.',
    edits: [["6 * f.hover('flag') * (1 - f.on('flag'))", "-60 * f.hover('flag') * (1 - f.on('flag'))"]] },
  { name: 'hover-never-clears', base: 'toaster', defect: 'on.hover raises the toast with a state, and nothing ever lowers it again.',
    edits: [["  update(f) {", "  on: { hover(id, s) { s.set('peek', 1); } },\n\n  update(f) {"],
      ['slice.offset(0, 0, -0.95 * down);', 'slice.offset(0, 0, -0.95 * down + 0.3 * f.s.peek * (1 - down));']] },
  { name: 'second-click-impossible', base: 'toaster', defect: 'A click slides the lever into the body, where it can never be pressed again: the toast stays down for good.',
    edits: [["lever.offset(0, 0, -0.62 * down", "lever.offset(-0.5 * down, 0, -0.62 * down"]] },
  { name: 'floating-part', base: 'toaster', defect: 'The dial hangs in the air a hand\'s width in front of the body (a slip in its y position). Nothing in the verifier checks that parts touch.',
    edits: [[".at(-0.9, -0.86, 0.72).name('dial')", ".at(-0.9, -1.56, 0.72).name('dial')"], ["k.stroke([[-0.9, -0.93, 0.72], [-0.9, -0.93, 0.92]]", "k.stroke([[-0.9, -1.63, 0.72], [-0.9, -1.63, 0.92]]"]] },
  { name: 'main-action-dead', base: 'gear-box', defect: 'The click handler was never written, so the gears never turn. The button still dips when pressed, which is all the verifier can see.',
    edits: [["  on: { click(id, s) { s.add('step', 1); } },\n\n", ""]] },
  { name: 'leaves-frame-on-click-only', base: 'desk-lamp', defect: 'A click lifts the lamp head 3 units, out of the frame; the demo only hovers, so only a real click shows it.',
    edits: [["    head.turn(0, 9 * f.hover('shade') - 5 * f.press('shade'), 0);", "    head.turn(0, 9 * f.hover('shade') - 5 * f.press('shade'), 0).offset(0, 0, 3 * lit);"],
      ["    { at: 3.0, click: 'shade' },\n    { at: 5.2, click: 'shade' },\n", ""]] },
  { name: 'endless-loop-in-update', base: 'orrery', defect: 'update() normalises the moon\'s angle with a loop that adds instead of subtracting, so it never ends once the angle passes 360 (after 5.1 s).',
    edits: [['moonArm.turn(0, 0, 70 * f.t); ', 'let moonAngle = 70 * f.t;\n    while (moonAngle > 360) moonAngle += 360;\n    moonArm.turn(0, 0, moonAngle);']] },
  { name: 'reduced-motion-blank', base: 'play-blocks', defect: 'The figure has no intro and fades itself in from f.t, so a visitor who asked for reduced motion starts on an empty frame.',
    edits: [["  demo: [", "  update(f) {\n    for (const part of Object.values(f.parts)) part.alpha(f.ramp(f.t, 0.3, 1.4));\n    f.parts.ball.offset(0, 0, 0.12 * f.hover('ball') - 0.2 * f.press('ball'));\n  },\n\n  demo: ["]] },
];

/** The text of one fixture. Throws when an edit no longer applies, so a changed control cannot silently void a fixture. */
export function render(fx) {
  const header = `// TEST FIXTURE: a figure with one seeded defect. Do not copy it.\n// Defect: ${fx.defect}\n// ${fx.base ? `Made from test/verifier/control/${fx.base} by test/verifier/make-fixtures.mjs.` : 'Written whole in test/verifier/make-fixtures.mjs.'}\n\n`;
  if (!fx.base) return header + fx.source;
  let src = readFileSync(join(HERE, 'control', fx.base, 'figure.js'), 'utf8');
  for (const [find, replace, mode] of fx.edits) {
    const count = src.split(find).length - 1;
    if (mode === 'all' ? count < 1 : count !== 1) throw new Error(`make-fixtures: "${fx.name}" expects ${mode === 'all' ? 'at least one' : 'exactly one'} "${find.slice(0, 60)}" in control/${fx.base}, found ${count}. Update the edit.`);
    src = src.split(find).join(replace);
  }
  return header + src;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const write = process.argv.includes('--write');
  let stale = 0;
  for (const fx of FIXTURES) {
    const file = join(HERE, 'fixtures', fx.name, 'figure.js');
    const text = render(fx);
    const same = existsSync(file) && readFileSync(file, 'utf8') === text;
    if (same) continue;
    stale++;
    if (write) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); console.log(`wrote fixtures/${fx.name}/figure.js`); }
    else console.log(`out of date: fixtures/${fx.name}/figure.js`);
  }
  const extra = existsSync(join(HERE, 'fixtures')) ? readdirSync(join(HERE, 'fixtures')).filter((d) => !FIXTURES.some((f) => f.name === d)) : [];
  for (const d of extra) console.log(`not in make-fixtures.mjs: fixtures/${d}`);
  if (!write && (stale || extra.length)) { console.log('Run: node test/verifier/make-fixtures.mjs --write'); process.exit(1); }
  console.log(`${FIXTURES.length} fixtures ${write ? 'written or already current' : 'are current'}.`);
}
