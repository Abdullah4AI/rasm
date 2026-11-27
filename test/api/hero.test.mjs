// The hero (references/api.md, references/interaction.md): "the part takes the accent look and answers the pointer".
// On a group that used to give the pointer but no accent; on a stroke or a ghost it could never be hit; a clone of
// a hero looked like the hero and answered nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nodeKit, box, thrown, withFigure, skip } from './helpers.mjs';
import { decodePng } from '../../skills/rasm/scripts/lib/png.mjs';

const state = (p) => [p.heroId, p.accented];

test('hero() on a group makes every part in it the hero, whichever comes first: the parts or the call', () => {
  const { k, fig } = nodeKit();
  const panel = k.box(4, 2.8, 0.12), screen = k.face(k.rrect(3.6, 2.4, 0.08)), rim = k.outline(k.rrect(3.8, 2.6, 0.1));
  const lid = k.group(panel, screen).name('lid').hero();
  assert.deepEqual([state(panel), state(screen)], [['lid', true], ['lid', true]], 'parts that were in the group');
  lid.add(rim);
  assert.deepEqual(state(rim), ['lid', true], 'a part added afterwards (a stroke may be part of a hero group)');
  assert.deepEqual(fig.heroes.get('lid'), [lid], 'the group is the one registered hero part, so its parts are not moved twice');

  const drawer = k.group().name('drawer').hero();
  const tray = k.group(k.box(1, 1, 0.2));
  drawer.add(tray);
  assert.deepEqual(state(tray.children[0]), ['drawer', true], 'through a group inside the group');
  const badge = k.box(0.2, 0.2, 0.05).accent(false);
  drawer.add(badge);
  assert.deepEqual(state(badge), ['drawer', false], 'accent(false) keeps a part plain; it still answers as the hero');
  const own = k.box(0.3, 0.3, 0.3).name('button').hero();
  drawer.add(own);
  assert.deepEqual(state(own), ['button', true], 'a part that is a hero of its own stays one');

  k.group().name('other').add(panel);
  assert.deepEqual(state(panel), [null, false], 'a part that leaves the hero group gives the look back');
  const lamp = k.box(0.2, 0.2, 0.2).accent();
  drawer.add(lamp);
  k.group().add(lamp);
  assert.deepEqual(state(lamp), [null, true], '... but keeps an accent it was given with .accent()');
});

test('a hero needs faces: a stroke or a ghost is refused, with the way out', () => {
  const { k } = nodeKit();
  assert.match(thrown(() => k.outline(k.circle(0.5)).name('knob').hero()), /^rasm: "knob" is a stroke \(lines only\), so it cannot be the hero: the pointer hits faces.*k\.face\(shape\).*group/);
  assert.match(thrown(() => k.stroke([[0, 0, 0], [1, 0, 0]]).hero('line')), /^rasm: a part is a stroke/);
  assert.match(thrown(() => k.cylinder(0.5, 0.6).name('dome').ghost().hero()), /^rasm: "dome" has no faces \(ghost\(\) or fillWith\('none'\)\), so it cannot be the hero/);
  assert.match(thrown(() => k.cylinder(0.5, 0.6).name('glass').hero().ghost()), /^rasm: "glass" is the hero, so ghost\(\) is refused: it would take away the faces/);
  assert.match(thrown(() => k.cylinder(0.5, 0.6).name('pane').hero().fillWith('none')), /^rasm: "pane" is the hero, so fillWith\('none'\) is refused/);
  assert.match(thrown(() => k.box(1, 1, 1).hero()), /^rasm: hero\(\) needs an id, or name the part first: \.name\("lid"\)\.hero\(\)\./);
  // the way out that the messages name: lines and glass in a group with a solid
  const bell = k.group(k.cylinder(0.2, 0.1), k.dome(1).ghost(), k.outline(k.circle(1.1))).name('bell').hero();
  assert.deepEqual(bell.children.map(state), [['bell', true], ['bell', true], ['bell', true]]);
});

test('a clone of a hero is a hero with the same id; a clone starts where the original is, in the same parent', () => {
  const { k, fig } = nodeKit();
  const knob = k.cylinder(0.3, 0.6).at(1, 0, 1).name('knob').hero();
  const two = knob.clone().move(-0.8, 0, 0), three = knob.clone().move(-1.6, 0, 0);
  assert.deepEqual([state(two), state(three)], [['knob', true], ['knob', true]]);
  assert.deepEqual(fig.heroes.get('knob'), [knob, two, three], 'the copies joined the family: one hover, one click, one f.on("knob")');
  assert.equal(two.id, null, 'a name stays unique: the copy has none');

  const plain = k.box(1, 1, 1).clone();
  assert.deepEqual(state(plain), [null, false], 'a copy of a plain part is plain');

  const lid = k.group().at(5, 0, 2).name('lid').hero();
  const stud = k.box(0.2, 0.2, 0.2).at(0.5, 0, 0);
  lid.add(stud);
  const copy = stud.clone();
  assert.equal(copy.parent, lid, 'the copy is in the same parent');
  assert.deepEqual(box(copy), box(stud), 'and at the same place');
  assert.deepEqual(state(copy), ['lid', true]);
  assert.deepEqual(fig.heroes.get('lid'), [lid], 'it is carried by the hero group, not registered twice');
  assert.deepEqual(box(copy.move(1, 0, 0)), [6.4, -0.1, 2, 6.6, 0.1, 2.2]);
});

const LAPTOP = `// the reviewer's second request, first attempt: the hero is the whole lid, so it was grouped
export default {
  id: 'laptop',
  title: 'A laptop whose lid opens when clicked',
  style: 'spot',
  accent: '#f5821f',
  intro: 'none',
  fit: { include: [[-2, 2.4, 3.0], [2, 2.4, 3.0]] },
  build(k) {
    const base = k.box(4, 2.8, 0.2, { r: 0.15, round: 0.04 }).name('base');
    const panel = k.box(4, 2.8, 0.12, { r: 0.15 }).on(base).name('panel');
    const screen = k.face(k.rrect(3.6, 2.4, 0.08)).on(base).move(0, 0, -0.002).name('screen');
    const lid = k.group(panel, screen).name('lid').hero();
    lid.pivot(0, 1.4, 0.2);
    const knob = k.cylinder(0.25, 0.3).at(-1.2, -2.2, 0).name('knob').hero();
    knob.clone().move(0.8, 0, 0);
    knob.clone().move(1.6, 0, 0);
    return { lid };
  },
  update(f) {
    f.refs.lid.turn(-(105 * f.on('lid') + 5 * f.hover('lid')), 0, 0);
  },
};
`;

test('in the browser: a group hero is drawn in the accent colour and answers the pointer; so do the clones of a hero', { skip }, async () => {
  await withFigure(LAPTOP, async (s, loaded) => {
    assert.ok(loaded.ok, loaded.error);
    await s.seek(1);
    const info = await s.inspect();
    assert.deepEqual(info.heroes.map((h) => [h.id, h.parts]), [['lid', 1], ['knob', 3]]);
    assert.deepEqual(info.parts.filter((p) => p.hero === 'lid').map((p) => [p.name, p.accent]), [['panel', true], ['screen', true]]);
    const img = decodePng(await s.shot());
    let orange = 0;
    for (let i = 0; i < img.data.length; i += 4) if (img.data[i] > 200 && img.data[i + 1] > 90 && img.data[i + 1] < 175 && img.data[i + 2] < 90) orange++;
    assert.ok(orange > 20000, `the lid is filled with the accent colour (${orange} px; without it only the three knobs are, about 3000)`);
    // the pointer: the middle of the lid's panel, and the middle of each knob
    const hits = await s.fig(`(() => { const mid = (p) => { const b = f.screenBox(p); return f.pick((b[0] + b[2]) / 2, (b[1] + b[3]) / 2); };
      return { panel: mid(f.named.get('panel')), knobs: f.heroes.get('knob').map(mid) }; })()`);
    assert.deepEqual(hits, { panel: 'lid', knobs: ['knob', 'knob', 'knob'] });
    assert.equal(info.error, null);
  });
});
