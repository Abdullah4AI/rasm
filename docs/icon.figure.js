// The plugin icon (.claude-plugin/icon.png): a block with one lit key, drawn by Rasm itself. To draw it again:
//   node skills/rasm/scripts/rasm.mjs shot docs/icon.figure.js -o .claude-plugin/icon.png --size 1024x1024 --dpr 1
export default {
  id: 'rasm-icon', title: 'A block with one orange key', style: 'bits', theme: 'dark', accent: '#f5821f',
  intro: 'none', stage: false, hero: false, aspect: '1 / 1', fit: { pad: 0.2 },
  build(k) {
    const body = k.box(3.2, 3.2, 1.5, { r: 0.5, round: 0.14 }).name('body').weight(5).pattern(false);
    k.box(1.7, 1.7, 0.5, { r: 0.42, round: 0.12 }).on(body).name('key').accent().weight(3);
  },
};
