// A kit that works in Node: the same createKit() a figure gets, on a stand-in figure with no canvas.
// Parts build their real geometry and line data; nothing is drawn.

import { Part, createKit } from '../../skills/rasm/engine/src/kit.js';
import { sharedLineUniforms } from '../../skills/rasm/engine/src/lines.js';
import { sharedFillUniforms } from '../../skills/rasm/engine/src/fills.js';

export function nodeKit() {
  const fig = { allParts: [], named: new Map(), heroes: new Map(), root: null, lineUniforms: sharedLineUniforms(), fillUniforms: sharedFillUniforms() };
  fig.root = new Part(fig, null);
  return { k: createKit(fig), fig };
}
