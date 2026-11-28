// Lint: read the figure's source without running it. These are the rules of the road a figure agrees to; when one is
// broken the browser checks are not run at all, because their measurements could not be trusted.
//
//   lint.syntax       the file parses
//   lint.export       one default export
//   lint.imports      no imports: a figure stands alone
//   lint.determinism  no wall clock, no randomness, no timers
//   lint.network      nothing is loaded from anywhere
//   lint.dom          the figure does not touch the page
//   lint.internals    the figure does not reach behind the kit into the engine (which is also how a figure could
//                     try to change what the verifier reads)
//   lint.names        update() does not read a state or a hero id that nothing declares (a misspelling reads 0 for ever)
//   lint.size         (warning) a very large source file
//
// It is a scanner, not a parser. Known gaps are listed in test/verifier/README.md; the harness and the pixel checks
// stand behind it.

import { Script } from 'node:vm';

export const LINT_LIMITS = { maxSourceBytes: 300000 };

const REGEX_MAY_FOLLOW = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|do|else|in|of|void|delete|throw|new|yield|await))\s*$/;

/**
 * Two views of the source, both the same length and line layout as the original:
 *   code  comments removed; the insides of strings, template text and regex literals blanked (what the program does)
 *   text  comments removed; strings kept (for URLs and quoted property names)
 */
export function scan(source) {
  const n = source.length;
  const code = new Array(n), text = new Array(n);
  const stack = [];                 // open template literals: brace depth at which each `${` closes
  let i = 0, depth = 0;
  const keep = (ch) => { code[i] = ch; text[i] = ch; i++; };
  const blank = (inText) => { const ch = source[i]; const v = ch === '\n' ? '\n' : ' '; code[i] = v; text[i] = inText ? ch : v; i++; };
  const template = () => {         // at the first character after ` or after the } that ends ${ ... }
    while (i < n) {
      const ch = source[i];
      if (ch === '\\') { blank(true); if (i < n) blank(true); continue; }
      if (ch === '`') { keep(ch); return; }
      if (ch === '$' && source[i + 1] === '{') { keep('$'); keep('{'); stack.push(depth); depth++; return; }
      blank(true);
    }
  };
  while (i < n) {
    const ch = source[i], next = source[i + 1];
    if (ch === '/' && next === '/') { while (i < n && source[i] !== '\n') blank(false); continue; }
    if (ch === '/' && next === '*') {
      blank(false); blank(false);
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) blank(false);
      if (i < n) { blank(false); blank(false); }
      continue;
    }
    if (ch === '"' || ch === "'") {
      keep(ch);
      while (i < n && source[i] !== ch && source[i] !== '\n') { if (source[i] === '\\') blank(true); if (i < n) blank(true); }
      if (i < n && source[i] === ch) keep(ch);
      continue;
    }
    if (ch === '`') { keep(ch); template(); continue; }
    if (ch === '{') { depth++; keep(ch); continue; }
    if (ch === '}') {
      depth--;
      if (stack.length && stack[stack.length - 1] === depth) { stack.pop(); keep(ch); template(); continue; }
      keep(ch); continue;
    }
    if (ch === '/' && REGEX_MAY_FOLLOW.test(code.slice(Math.max(0, i - 24), i).join(''))) {
      // a regex literal: blank its body so quotes inside it cannot hide code that follows
      let j = i + 1, inClass = false, ok = false;
      for (; j < n && source[j] !== '\n'; j++) {
        if (source[j] === '\\') { j++; continue; }
        if (source[j] === '[') inClass = true; else if (source[j] === ']') inClass = false;
        else if (source[j] === '/' && !inClass) { ok = true; break; }
      }
      if (ok) { keep(ch); while (i < j) blank(true); keep('/'); continue; }
    }
    keep(ch);
  }
  return { code: code.join(''), text: text.join('') };
}

/**
 * Compile (never run) the module to find a syntax error and its line. A figure has no imports, so turning its
 * `export` keywords into plain declarations of the same length gives a script V8 can check.
 * @returns {{ message: string, line: number|null, src: string }|null}
 */
export function syntaxError(source, code = scan(source).code) {
  const chars = [...source];
  if (chars.length !== source.length) return null;             // astral characters: indexes would not line up
  const put = (index, length, text) => { for (let i = 0; i < length; i++) chars[index + i] = text[i] ?? ' '; };
  for (const m of code.matchAll(/(?<![.\w$])export\s+default\b/g)) put(m.index, m[0].length, 'var __default=');
  for (const m of code.matchAll(/(?<![.\w$])export\s*\{[^}]*\}\s*;?/g)) put(m.index, m[0].length, '');
  for (const m of code.matchAll(/(?<![.\w$])export(?=\s+(?:const|let|var|function|class|async)\b)/g)) put(m.index, m[0].length, '');
  try { new Script(chars.join(''), { filename: 'figure.js' }); return null; } catch (e) {
    if (!(e instanceof SyntaxError) || /await is only valid|Cannot use import|Unexpected token 'export'/.test(e.message)) return null;
    const m = /figure\.js:(\d+)/.exec(String(e.stack || ''));
    const line = m ? +m[1] : null;
    return { message: e.message, line, src: line ? (source.split('\n')[line - 1] || '').trim().slice(0, 110) : '' };
  }
}

const IDENT = /[A-Za-z_$][\w$]*/g;
const CONTROL = new Set(['if', 'for', 'while', 'switch', 'with', 'return', 'typeof', 'await', 'do', 'else', 'new', 'in', 'of', 'void', 'delete', 'throw', 'yield', 'case']);

const OPEN = '([{', CLOSE = ')]}';

/** Binding names of one `const | let | var` statement that starts at `from` (just after the keyword). */
function declarators(code, from, names) {
  let i = from, depth = 0, binding = true, last = '';
  const n = code.length;
  while (i < n) {
    const ch = code[i];
    if (depth === 0 && ch === ';') break;
    if (depth === 0 && ch === '\n' && last && !',=+-*/%&|?:([{.'.includes(last)) break;   // the statement ended without a semicolon
    if (OPEN.includes(ch)) {
      if (binding && depth === 0 && ch !== '(') {            // a destructuring pattern: every name in it is a binding
        let j = i + 1, d = 1;
        while (j < n && d > 0) { if (OPEN.includes(code[j])) d++; else if (CLOSE.includes(code[j])) d--; j++; }
        addNames(code.slice(i + 1, j - 1), names);
        i = j; binding = false; last = '}';
        continue;
      }
      depth++;
    } else if (CLOSE.includes(ch)) { if (depth === 0) break; depth--; }
    else if (depth === 0 && ch === ',') binding = true;
    else if (depth === 0 && binding && /[A-Za-z_$]/.test(ch)) {
      const m = /^[A-Za-z_$][\w$]*/.exec(code.slice(i, i + 80));
      if (m[0] === 'of' || m[0] === 'in') break;             // for (const x of ...)
      names.add(m[0]); i += m[0].length; binding = false; last = 'a';
      continue;
    }
    if (ch.trim()) last = ch;
    i++;
  }
}

function addNames(pattern, names) {
  const s = pattern.replace(/=[^,)}\]]*/g, ' ').replace(/[A-Za-z_$][\w$]*\s*:/g, ' ');
  for (const m of s.matchAll(IDENT)) names.add(m[0]);
}

/** Names the module declares itself (variables, functions, classes, parameters). Approximate on purpose. */
export function declared(code) {
  const names = new Set();
  for (const m of code.matchAll(/(?<![.\w$])(?:const|let|var)\s/g)) declarators(code, m.index + m[0].length, names);
  for (const m of code.matchAll(/(?<![.\w$])(?:function\s*\*?|class)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  for (const m of code.matchAll(/(?:(?<![.\w$])function\b\s*\*?\s*[\w$]*|(?<![.\w$])catch\b|(?<![.\w$])([A-Za-z_$][\w$]*))\s*\(([^()]*)\)\s*(?:=>|\{)/g)) {
    if (m[1] && CONTROL.has(m[1])) continue;
    addNames(m[2], names);
  }
  for (const m of code.matchAll(/\(([^()]*)\)\s*=>/g)) addNames(m[1], names);
  for (const m of code.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*=>/g)) names.add(m[1]);
  return names;
}

const free = (name) => new RegExp(`(?<![.\\w$])${name.replace(/[$]/g, '\\$')}\\b(?!\\s*:(?!:))`);
const lineOf = (source, index) => source.slice(0, index).split('\n').length;
const lineText = (source, index) => {
  const a = source.lastIndexOf('\n', index - 1) + 1; let b = source.indexOf('\n', index); if (b < 0) b = source.length;
  const s = source.slice(a, b).trim();
  return s.length > 110 ? s.slice(0, 107) + '...' : s;
};

// name -> what to say. Order matters: the first hit in each group is reported.
const CLOCK = [
  [/(?<![\w$])Math\s*\.\s*random\b/, 'Math.random()'], [/(?<![.\w$])Date\s*\.\s*now\b/, 'Date.now()'], [/(?<![.\w$])new\s+Date\b/, 'new Date()'],
  [free('Date'), 'Date'], [/(?<![.\w$])performance\s*\.\s*now\b/, 'performance.now()'], [free('performance'), 'performance'],
  [free('requestAnimationFrame'), 'requestAnimationFrame'], [free('cancelAnimationFrame'), 'cancelAnimationFrame'],
  [free('setTimeout'), 'setTimeout'], [free('setInterval'), 'setInterval'], [free('requestIdleCallback'), 'requestIdleCallback'],
  [free('crypto'), 'crypto'],
];
const NET_CODE = [
  [free('fetch'), 'fetch()'], [free('XMLHttpRequest'), 'XMLHttpRequest'], [free('WebSocket'), 'WebSocket'], [free('EventSource'), 'EventSource'],
  [free('Worker'), 'Worker'], [free('SharedWorker'), 'SharedWorker'], [free('importScripts'), 'importScripts'], [/\bsendBeacon\b/, 'sendBeacon'],
  [/(?<![.\w$])new\s+Image\b/, 'new Image()'],
];
const NET_TEXT = [[/\b(?:https?|wss?|ftp):\/\/[^\s'"`)<>]+/, null], [/(['"`])\/\/[\w-]+(?:\.[\w-]+)+[^\s'"`]*\1/, null]];
// Browser globals. A figure may have its own variable with one of these names (a part called `window`): then it is its own.
const PAGE = ['window', 'document', 'self', 'top', 'parent', 'frames', 'opener', 'location', 'navigator', 'history',
  'localStorage', 'sessionStorage', 'indexedDB', 'caches', 'cookieStore', 'matchMedia', 'getComputedStyle', 'postMessage',
  'alert', 'confirm', 'prompt', 'open', 'customElements', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver'];
const PAGE_ALWAYS = [[/\binnerHTML\b/, 'innerHTML'], [/\bouterHTML\b/, 'outerHTML'], [/\bcreateElement\b/, 'createElement'],
  [/\bquerySelector(?:All)?\b/, 'querySelector'], [/\bgetElementById\b/, 'getElementById'], [/\baddEventListener\b/, 'addEventListener']];
const INTERNALS_CODE = [
  [free('globalThis'), 'globalThis'], [/\b__(?:harness|figure|rasm)\b/, null], [free('eval'), 'eval'],
  [/(?<![.\w$])(?:new\s+)?Function\s*\(/, 'Function()'], [/\.\s*constructor\b/, '.constructor'], [/\b__proto__\b/, '__proto__'],
  [/\b(?:get|set)PrototypeOf\b/, 'getPrototypeOf / setPrototypeOf'], [/\.\s*prototype\b/, '.prototype'], [free('Reflect'), 'Reflect'],
  [/\bdefinePropert(?:y|ies)\b/, 'defineProperty'],
  [/\.\s*(?:fig|allParts|userParts|localPoints|turnNode|userData|uniforms|introRec|effAlpha|pipe|lineUniforms|fillUniforms|_d)\b(?!\s*\()/, null],
];
const INTERNALS_TEXT = [[/\[\s*(['"`])(?:fig|allParts|userParts|localPoints|userData|uniforms|constructor|prototype|__proto__|inspect|locate|pick)\1\s*\]/, null]];

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]; row[0] = i;
    for (let j = 1; j <= b.length; j++) { const keep = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = keep; }
  }
  return row[b.length];
}
const nearest = (name, known) => [...known].map((k) => [distance(name, k), k]).filter(([d]) => d <= 2).sort((a, b) => a[0] - b[0])[0]?.[1] || null;

/**
 * States and hero ids that update() reads but nothing in the file declares. Unknown names read as 0, silently, so a
 * misspelling makes a part of the figure dead. Cautious on purpose: a name counts as known when it appears anywhere
 * else as a quoted string or an object key, and hero ids are only checked when every .name() / .hero() is a literal.
 * Also the other way round: a handler that changes a state which nothing reads.
 * @returns {{ index: number, what: string, kind: 'state'|'hero'|'unread', hint: string|null }[]}
 */
export function unknownNames(code, text) {
  const out = [];
  const m = /(?<![.\w$])update\s*(?::\s*(?:async\s+)?(?:function\b\s*[\w$]*\s*)?)?\(\s*([A-Za-z_$][\w$]*)/.exec(code);
  const f = esc(m ? m[1] : 'f');
  const quoted = new Set([...text.matchAll(/(['"`])([A-Za-z_$][\w$-]*)\1/g)].map((x) => x[2]));
  const keys = new Set([...code.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*:(?!:)/g)].map((x) => x[1]));
  const seen = new Set();
  for (const r of code.matchAll(new RegExp(`(?<![.\\w$])${f}\\s*\\.\\s*s\\s*\\.\\s*([A-Za-z_$][\\w$]*)`, 'g'))) {
    const name = r[1];
    if (seen.has(name) || quoted.has(name) || keys.has(name)) continue;
    seen.add(name);
    out.push({ index: r.index, what: name, kind: 'state', hint: nearest(name, new Set([...quoted, ...keys])) });
  }
  // a handler changes a state by name, and that name appears nowhere else: nothing can be reading it
  const readNames = new Set([...code.matchAll(new RegExp(`(?<![.\\w$])${f}\\s*\\.\\s*s\\s*\\.\\s*([A-Za-z_$][\\w$]*)`, 'g'))].map((x) => x[1]));
  if (readNames.size || keys.has('states')) {
    for (const w of text.matchAll(/\.\s*(?:set|add|toggle|kick|tap)\s*\(\s*(['"`])([A-Za-z_$][\w$]*)\1/g)) {
      const name = w[2];
      if (seen.has('w:' + name) || readNames.has(name) || keys.has(name)) continue;
      const uses = [...code.matchAll(new RegExp(`(?<![.\\w$])${esc(name)}(?![\\w$])`, 'g'))].length;
      const quotes = [...text.matchAll(new RegExp(`(['"\`])${esc(name)}\\1`, 'g'))].length;
      if (uses > 0 || quotes > 1) continue;                      // used as a variable, or named more than once
      seen.add('w:' + name);
      out.push({ index: w.index, what: name, kind: 'unread', hint: nearest(name, new Set([...readNames, ...keys])) });
    }
  }
  // hero ids: every literal given to .name(), .hero() or .hit(); give up if any of them is computed
  const ids = new Set();
  let computed = false;
  for (const c of text.matchAll(/\.\s*(name|hero|hit)\s*\(\s*([^)]*)\)/g)) {
    const arg = c[2].trim();
    if (arg === '') continue;                                    // .hero() takes the part's name
    const lits = [...arg.matchAll(/(['"`])([^'"`$\\]*)\1/g)].map((x) => x[2]);
    // a literal, or a choice between literals (cond ? 'a' : 'b'); anything assembled at run time is out of reach
    if (!lits.length || arg.includes('${') || /['"`]\s*\+|\+\s*['"`]/.test(arg)) computed = true;
    for (const l of lits) ids.add(l);
  }
  if (!computed && ids.size) {
    for (const r of text.matchAll(new RegExp(`(?<![.\\w$])${f}\\s*\\.\\s*(hover|press|on|clicks|since)\\s*\\(\\s*(['"\`])([^'"\`$\\\\]*)\\2\\s*\\)`, 'g'))) {
      const id = r[3];
      if (ids.has(id) || seen.has('hero:' + id)) continue;
      seen.add('hero:' + id);
      out.push({ index: r.index, what: id, kind: 'hero', hint: nearest(id, ids) });
    }
  }
  return out.sort((a, b) => a.index - b.index);
}

function firstHit(view, source, rules, skip) {
  let best = null;
  for (const [re, label] of rules) {
    const m = re.exec(view);
    if (!m) continue;
    if (skip && skip(m[0])) continue;
    if (!best || m.index < best.index) best = { index: m.index, what: label || m[0].trim() };
  }
  if (!best) return null;
  return { ...best, line: lineOf(source, best.index), src: lineText(source, best.index) };
}

/**
 * @param {string} source  the text of figure.js
 * @returns {object[]} one check per rule: { id, stage: 'lint', status, title, detail, fix, line? }
 */
export function lint(source) {
  const out = [];
  const add = (id, status, title, detail = '', fix = '', extra = {}) => out.push({ id, stage: 'lint', status, title, detail, fix, ...extra });
  const where = (h) => `Line ${h.line}: ${h.src}`;
  const { code, text } = scan(source);
  const own = declared(code);

  const bad = /(?<![.\w$])import\b/.test(code) ? null : syntaxError(source, code);
  if (bad) {
    add('lint.syntax', 'fail', `The file does not parse: ${bad.message}`,
      `${bad.line ? `Line ${bad.line}: ${bad.src}\n` : ''}JavaScript stopped reading the file there; the real mistake is on that line or just before it (an unclosed bracket, a missing comma between properties, a stray character).`,
      'Fix the syntax error and run verify again.', bad.line ? { line: bad.line } : {});
    return out;
  }
  add('lint.syntax', 'pass', 'The file parses');

  if (!/(?<![.\w$])export\s+default\b/.test(code) && !/(?<![.\w$])export\s*\{[^}]*\bas\s+default\b/.test(code)) {
    add('lint.export', 'fail', 'The module has no default export',
      'A figure is one module whose default export is the definition object. Nothing was found that reads `export default`.',
      'End the file with `export default { id, title, build(k) { ... }, update(f) { ... } }`.');
  } else add('lint.export', 'pass', 'Default export present');

  const imp = firstHit(code, source, [[/(?<![.\w$])import\b/, null], [/(?<![.\w$])export\s*(?:\*|\{[^}]*\})\s*from\b/, 'export ... from'], [/(?<![.\w$])require\s*\(/, 'require()']]);
  if (imp) {
    add('lint.imports', 'fail', 'The figure imports another module',
      `${where(imp)}\nA figure must stand alone, so that it can be verified and embedded anywhere as one file.`,
      'Remove the import and move what it provided into this file. Shapes, solids and three.js are on `k` in build(k); easing and timing helpers are on `f` in update(f).', { line: imp.line });
  } else add('lint.imports', 'pass', 'Self-contained (no imports)');

  const clock = firstHit(code, source, CLOCK);
  if (clock) {
    add('lint.determinism', 'fail', `Uses ${clock.what}`,
      `${where(clock)}\nA figure must draw the same frame for the same time, or it cannot be captured, exported or verified.`,
      'Use the clock `f.t` in update(), `f.ramp` / `f.pulse` for timed moves and states for anything that reacts to events. For "random" numbers use a fixed formula of an index, for example `Math.sin(i * 12.9898) * 43758.5453 % 1`.', { line: clock.line });
  } else add('lint.determinism', 'pass', 'No wall clock, timers or randomness');

  const net = firstHit(code, source, NET_CODE, (name) => own.has(name.replace(/\W.*/, ''))) || firstHit(text, source, NET_TEXT);
  if (net) {
    add('lint.network', 'fail', `Reaches outside the file: ${net.what.slice(0, 70)}`,
      `${where(net)}\nFigures are drawn in code. They load no images, fonts, models, data or scripts, from the network or from disk.`,
      'Build the object from shapes and solids. To use a model or data file, convert it to numbers inside figure.js (positions and indices for k.mesh, points for k.path or k.poly).', { line: net.line });
  } else add('lint.network', 'pass', 'No network use');

  const pageRules = [...PAGE.filter((name) => !own.has(name)).map((name) => [free(name), name]), ...PAGE_ALWAYS];
  const dom = firstHit(code, source, pageRules);
  if (dom) {
    add('lint.dom', 'fail', `Touches the page: ${dom.what}`,
      `${where(dom)}\nA figure only describes parts and motion; the engine owns the canvas and the page. `
      + `(If \`${dom.what}\` is meant to be one of your own parts, declare it with const before using it.)`,
      'Remove the page access. For page behaviour, listen to the `rasm:click` event on the container from the page that embeds the figure.', { line: dom.line });
  } else add('lint.dom', 'pass', 'Does not touch the page');

  const inner = firstHit(code, source, INTERNALS_CODE) || firstHit(text, source, INTERNALS_TEXT);
  if (inner) {
    add('lint.internals', 'fail', `Reaches behind the kit: ${inner.what}`,
      `${where(inner)}\nA figure uses the kit \`k\` in build(), the frame object \`f\` in update() and the methods of its parts. `
      + 'It must not reach the engine, the Figure object or the page through them: that is also how a figure could change what the verifier measures.',
      'Remove it. Everything a figure may read is on a part (pos, top, center, size, bounds()) or on `f` (t, s, hover, press, on, clicks, since, reduced).', { line: inner.line });
  } else add('lint.internals', 'pass', 'Stays within the kit');

  const lost = unknownNames(code, text);
  if (lost.length) {
    const l = lost[0];
    const at = { line: lineOf(source, l.index), src: lineText(source, l.index) };
    const all = lost.map((x) => (x.kind === 'hero' ? `hero id "${x.what}"` : `state "${x.what}"`)).join(', ');
    const title = { state: `update() reads a state that nothing sets: "${l.what}"`, hero: `update() asks about a hero that does not exist: "${l.what}"`, unread: `A handler changes a state that nothing reads: "${l.what}"` }[l.kind];
    const why = { state: `No \`states: { ${l.what}: ... }\` entry and no handler sets "${l.what}", so it reads 0 for ever, and whatever depends on it never moves.`,
      hero: `No part is named or marked .hero("${l.what}"), so f.hover / f.press / f.on / f.clicks / f.since for it never change, and whatever depends on it never moves.`,
      unread: `"${l.what}" is not declared in \`states\` and update() never reads it, so the event changes nothing on screen.` }[l.kind];
    add('lint.names', 'fail', title, `${where(at)}\n${why}${l.hint ? ` Did you mean "${l.hint}"?` : ''}${lost.length > 1 ? `\nAll of them: ${all}.` : ''}`,
      l.hint ? `Correct the spelling to "${l.hint}", or declare "${l.what}".` : l.kind === 'state' ? `Declare it in \`states\` and change it in a handler (\`on: { click(id, s) { s.toggle("${l.what}"); } }\`), or use the built-in f.hover(id), f.press(id), f.on(id), f.clicks(id).`
        : l.kind === 'hero' ? 'Use the id of a part marked with .hero().' : `Read it in update() as f.s.${l.what}, or remove the call.`, { line: at.line });
  } else add('lint.names', 'pass', 'Every state and hero id that update() reads exists');

  if (source.length > LINT_LIMITS.maxSourceBytes) {
    add('lint.size', 'warn', `Source is ${(source.length / 1024).toFixed(0)} KB`,
      `Over ${LINT_LIMITS.maxSourceBytes / 1000} KB usually means pasted coordinate data.`,
      'Generate repeated geometry with loops instead of long literal lists, or simplify the pasted outline.');
  }
  return out;
}
