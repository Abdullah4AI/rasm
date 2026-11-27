// lint.mjs: what it must catch, and what it must leave alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lint, scan, declared, syntaxError } from '../../skills/rasm/scripts/lib/lint.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const fig = (body, top = '') => `${top}\nexport default {\n  id: 'x',\n  build(k) {\n    ${body}\n  },\n};\n`;
const failures = (src) => lint(src).filter((c) => c.status === 'fail').map((c) => c.id);
const find = (src, id) => lint(src).find((c) => c.id === id);

test('a clean figure passes every rule', () => {
  const r = lint(fig('const a = k.box(1, 1, 1).name("a").hero(); return { a };'));
  assert.deepEqual(r.map((c) => c.status), r.map(() => 'pass'));
  assert.deepEqual(r.map((c) => c.id), ['lint.syntax', 'lint.export', 'lint.imports', 'lint.determinism', 'lint.network', 'lint.dom', 'lint.internals', 'lint.names']);
});

test('the shipped figures are clean: the template, the example and every control', () => {
  const files = [join(ROOT, 'skills/rasm/templates/figure.js'), join(ROOT, 'examples/retro-terminal/figure.js'),
    ...readdirSync(join(ROOT, 'test/verifier/control')).map((d) => join(ROOT, 'test/verifier/control', d, 'figure.js'))];
  for (const f of files) assert.deepEqual(failures(readFileSync(f, 'utf8')), [], f);
});

const CATCH = [
  ['no default export', `const d = { id: 'x', build(k) {} };`, 'lint.export', /no default export/],
  ['static import', `import { a } from './a.js';\nexport default { id: 'x', build(k) {} };`, 'lint.imports', /Line 1: import \{ a \}/],
  ['side-effect import', `import './a.js';\nexport default { id: 'x', build(k) {} };`, 'lint.imports', /Line 1/],
  ['dynamic import', fig('const m = import("./x.js");'), 'lint.imports', /import\("\.\/x\.js"\)/],
  ['import.meta', fig('const u = import.meta.url;'), 'lint.imports', /import\.meta/],
  ['re-export', `export * from './a.js';\nexport default { id: 'x', build(k) {} };`, 'lint.imports', /Line 1/],
  ['Math.random', fig('const j = Math.random();'), 'lint.determinism', /Math\.random\(\)/],
  ['Math . random with spaces', fig('const j = Math . random ();'), 'lint.determinism', /Math\.random/],
  ['Date.now', fig('const t = Date.now();'), 'lint.determinism', /Date\.now\(\)/],
  ['new Date', fig('const t = new Date().getTime();'), 'lint.determinism', /new Date\(\)/],
  ['performance.now', fig('const t = performance.now();'), 'lint.determinism', /performance\.now\(\)/],
  ['setTimeout', fig('setTimeout(() => {}, 5);'), 'lint.determinism', /setTimeout/],
  ['setInterval', fig('setInterval(() => {}, 5);'), 'lint.determinism', /setInterval/],
  ['requestAnimationFrame', fig('requestAnimationFrame(() => {});'), 'lint.determinism', /requestAnimationFrame/],
  ['crypto', fig('const b = crypto.getRandomValues(new Uint8Array(4));'), 'lint.determinism', /crypto/],
  ['random inside a template literal', fig('const s = `${Math.random()}`;'), 'lint.determinism', /Math\.random/],
  ['fetch', fig('fetch("data.json");'), 'lint.network', /fetch\(\)/],
  ['XMLHttpRequest', fig('const x = new XMLHttpRequest();'), 'lint.network', /XMLHttpRequest/],
  ['WebSocket', fig('const w = new WebSocket("x");'), 'lint.network', /WebSocket/],
  ['new Image', fig('const i = new Image();'), 'lint.network', /new Image\(\)/],
  ['https URL in a string', fig(`const u = 'https://example.com/a.json';`), 'lint.network', /https:\/\/example\.com\/a\.json/],
  ['http URL in a template', fig('const u = `http://example.com/${1}`;'), 'lint.network', /http:\/\/example\.com/],
  ['protocol-relative URL', fig(`const u = '//cdn.example.com/a.js';`), 'lint.network', /cdn\.example\.com/],
  ['code after a string that looks like a comment', fig(`const u = 'x//'; fetch(u);`), 'lint.network', /fetch/],
  ['code after a regex with a quote', fig(`const r = /'/; fetch('a');`), 'lint.network', /fetch/],
  ['window', fig('window.x = 1;'), 'lint.dom', /window/],
  ['document', fig('document.title = "x";'), 'lint.dom', /document/],
  ['navigator', fig('if (navigator.webdriver) return;'), 'lint.dom', /navigator/],
  ['location', fig('const q = location.search;'), 'lint.dom', /location/],
  ['top (the outer window)', fig('top.x = 1;'), 'lint.dom', /top/],
  ['localStorage', fig('localStorage.setItem("a", "b");'), 'lint.dom', /localStorage/],
  ['innerHTML', fig('k.canvas.innerHTML = "";'), 'lint.dom', /innerHTML/],
  ['part.fig', fig('const p = k.box(1, 1, 1); p.fig.inspect = () => ({});'), 'lint.internals', /\.fig/],
  ["part['fig']", fig(`const p = k.box(1, 1, 1); p['fig'].seek(0);`), 'lint.internals', /\['fig'\]/],
  ['globalThis', fig('globalThis.x = 1;'), 'lint.internals', /globalThis/],
  ['the harness by name', fig('if (typeof __harness !== "undefined") return;'), 'lint.internals', /__harness/],
  ['the figure registry by name', fig('const all = __rasm.figures;'), 'lint.internals', /__rasm/],
  ['eval', fig('eval("1");'), 'lint.internals', /eval/],
  ['Function constructor', fig('const g = new Function("return this")();'), 'lint.internals', /Function\(\)/],
  ['.constructor', fig('const P = k.box(1, 1, 1).constructor;'), 'lint.internals', /\.constructor/],
  ['prototype', fig('Object.getPrototypeOf(k.box(1, 1, 1)).eachPoint = () => {};'), 'lint.internals', /getPrototypeOf/],
  ['__proto__', fig('k.box(1, 1, 1).__proto__.sync = () => {};'), 'lint.internals', /__proto__/],
  ['part.localPoints', fig('k.box(1, 1, 1).localPoints = new Float32Array(0);'), 'lint.internals', /\.localPoints/],
  ['a misspelt state', `export default { id: 'x', states: { open: 0 }, build(k) {}, on: { click(id, s) { s.toggle('open'); } }, update(f) { f.parts.lid.turn(40 * f.s.opne); } };`, 'lint.names', /"opne"[\s\S]*Did you mean "open"/],
  ['a state nothing sets', `export default { id: 'x', build(k) {}, update(f) { f.parts.lid.alpha(f.s.shown); } };`, 'lint.names', /reads a state that nothing sets: "shown"/],
  ['a misspelt hero id', `export default { id: 'x', build(k) { k.box(1, 1, 1).name('lid').hero(); }, update(f) { f.parts.lid.turn(40 * f.on('lib')); } };`, 'lint.names', /"lib"[\s\S]*Did you mean "lid"/],
  ['a misspelt hero id with another frame name', `export default { id: 'x', build(k) { k.box(1, 1, 1).name('lid').hero(); }, update(frame) { frame.parts.lid.turn(40 * frame.hover('lip')); } };`, 'lint.names', /"lip"/],
  ['a handler that sets a state nothing reads', `export default { id: 'x', states: { open: 0 }, build(k) {}, on: { click(id, s) { s.toggle('opne'); } }, update(f) { f.parts.lid.turn(40 * f.s.open); } };`, 'lint.names', /changes a state that nothing reads: "opne"[\s\S]*Did you mean "open"/],
  ['syntax error', `export default {\n  id: 'x',\n  build(k) {\n    const a = k.box(1, 1, 1;\n  },\n};\n`, 'lint.syntax', /Line 4/],
  ['missing comma between properties', `export default {\n  id: 'x'\n  build(k) {},\n};\n`, 'lint.syntax', /Line 3/],
];
for (const [label, src, id, says] of CATCH) {
  test(`catches: ${label}`, () => {
    const c = find(src, id);
    assert.ok(c && c.status === 'fail', `${id} should fail; failures were [${failures(src)}]`);
    assert.match(`${c.title}\n${c.detail}`, says);
    assert.ok(c.fix.length > 20, 'every failure says what to do next');
    assert.deepEqual(failures(src), [id], 'and nothing else is blamed');
  });
}

const ALLOW = [
  ['commented-out code', fig('// Math.random(); fetch("https://x.y"); window.a\n    /* document.title = 1; import x from "y" */ const a = 1;')],
  ['a part called window, top, parent, self, location, document', fig('const window = k.box(1, 1, 1); const top = k.box(1, 1, 1), parent = k.group(); const self = top; const { location, document } = { location: 1, document: 2 }; window.at(0, 0, 1); top.on(window); parent.add(top); return { window, top, parent, self, location, document };')],
  ['browser words as object keys and after a dot', fig('const o = { top: 1, parent: 2, open: 3, location: [0, 0], history: [] }; return o.top + o.parent + k.box(1, 1, 1).top;')],
  ['parameters named like globals', fig('const g = (top, self) => top + self; [1].map((parent) => parent); function h(location) { return location; } return g(1, 2) + h(3);')],
  ['words that only contain a rule word', fig('const important = 1, imports = 2, updated = 3, fetched = 4, randomish = 5, evaluate = 6; return important + imports + updated + fetched + randomish + evaluate;')],
  ['division is not a regex', fig('const a = 8 / 2 / 2; const b = (a + 1) / 2; return a / b;')],
  ['a title that mentions a window and the time', `export default { id: 'x', title: 'A window with a clock showing the date', build(k) { return {}; } };`],
  ['export { x as default }', `const d = { id: 'x', build(k) {} };\nexport { d as default };`],
  ['named exports beside the default', `export const SIZE = 2;\nexport default { id: 'x', build(k) { return { s: SIZE }; } };`],
  ['multi-line declarations without semicolons', fig('const a = k.box(1,\n      2, 3)\n    const top = a\n    top.at(0, 0, 1)')],
  ['f.fig-like names that are not .fig', fig('const figure = 1, config = { figs: 2 }; return figure + config.figs;')],
  ['states that are declared, set in a handler, or named in a variable', `const NAME = 'glow';\nexport default { id: 'x', states: { open: { k: 90 } }, build(k) { k.box(1, 1, 1).name('lid').hero(); }, on: { click(id, s) { s.kick('wobble'); s.set(NAME, 1); } }, update(f) { f.parts.lid.turn(f.s.open + f.s.wobble + f.s.glow + f.hover('lid') + f.clicks('lid')); } };`],
  ['a state set in a handler and read through a variable or a loop', `const LIGHTS = ['red', 'green'];\nexport default { id: 'x', states: { red: 0, green: 0 }, build(k) {}, on: { click(id, s) { s.toggle('red'); s.set('mode', 2); } }, update(f) { const { mode } = f.s; return LIGHTS.map((n) => f.s[n] * mode); } };`],
  ['hero ids built at run time are not second-guessed', 'export default { id: "x", build(k) { for (let i = 0; i < 3; i++) k.box(1, 1, 1).name(`key-${i}`).hero(); }, update(f) { f.parts["key-1"].offset(0, 0, f.press("key-1")); } };'],
  ['a hero id given to .hero() rather than .name()', `export default { id: 'x', build(k) { k.box(1, 1, 1).hero('pad'); k.box(1, 1, 1).hero('pad'); }, update(f) { return f.on('pad'); } };`],
  ['Math functions other than random', fig('const a = Math.sin(1) + Math.max(1, 2) + Math.PI;')],
];
for (const [label, src] of ALLOW) {
  test(`allows: ${label}`, () => assert.deepEqual(failures(src), []));
}

test('a very large source is a warning, not a failure', () => {
  const big = fig(`const data = [${'1.2345, '.repeat(45000)}];`);
  const c = find(big, 'lint.size');
  assert.equal(c.status, 'warn');
  assert.deepEqual(failures(big), []);
});

test('scan keeps length and line breaks, blanks comments and string contents', () => {
  const src = 'const a = "x // y"; // gone\nconst b = `t ${a + "q"} u`; /* gone\n too */ const c = /[/"]+/g;\n';
  const { code, text } = scan(src);
  assert.equal(code.length, src.length); assert.equal(text.length, src.length);
  assert.equal(code.split('\n').length, src.split('\n').length);
  assert.ok(!code.includes('gone') && !text.includes('gone'));
  assert.ok(!code.includes('x // y') && text.includes('x // y'));
  assert.ok(code.includes('${a + "'), 'code inside a template expression stays code');
  assert.ok(code.includes('const c = /'), 'the statement after the comment survives');
});

test('declared finds variables, destructured names, functions, classes and parameters', () => {
  const names = declared(scan(`const { a, b: c, d = 5 } = f.refs, [e, , g] = arr; let h; var i = (1, zz), j;
    for (const [kk, v] of list) {} function fn(p1, { p2 }) {} class K {} try {} catch (err) {} const lam = async (q1, q2 = 3) => q1; x.map(solo => solo);`).code);
  for (const n of ['a', 'c', 'd', 'e', 'g', 'h', 'i', 'j', 'kk', 'v', 'fn', 'p1', 'p2', 'K', 'err', 'lam', 'q1', 'q2', 'solo']) assert.ok(names.has(n), `missing ${n}`);
  for (const n of ['b', 'zz', 'f', 'arr', 'list', 'x']) assert.ok(!names.has(n), `${n} is used, not declared`);
});

test('syntaxError reports the line and ignores modules it cannot judge', () => {
  assert.equal(syntaxError(fig('const a = 1;')), null);
  assert.equal(syntaxError(`const x = await 5;\nexport default { id: 'x', build(k) {} };`), null, 'top-level await is legal in a module');
  const e = syntaxError(`export default {\n  id: 'x',\n  build(k) { return [1, 2; },\n};\n`);
  assert.equal(e.line, 3);
  assert.match(e.src, /return \[1, 2;/);
});
