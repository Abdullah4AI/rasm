// The printed report has one section per stage, in the order the stages run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatReport } from '../../skills/rasm/scripts/lib/verify.mjs';

test('report: checks of one stage are printed together, even when they were added at the end of the run', () => {
  const check = (id, stage, status = 'pass') => ({ id, stage, status, title: id });
  const report = {
    figure: 'x', result: 'pass', counts: { pass: 6, warn: 0, fail: 0, skip: 0 }, seconds: 1,
    checks: [check('lint.syntax', 'lint'), check('load.ready', 'load'), check('structure.parts', 'structure'),
      check('frames.blank', 'frames'), check('interaction.hover', 'interaction'), check('load.console', 'load')],
  };
  const text = formatReport(report);
  const sections = [...text.matchAll(/^\[(\w+)\]$/gm)].map((m) => m[1]);
  assert.deepEqual(sections, ['lint', 'load', 'structure', 'frames', 'interaction']);
  assert.ok(text.indexOf('load.console') < text.indexOf('structure.parts'), 'the late load check is printed in the load section');
  assert.ok(text.indexOf('load.ready') < text.indexOf('load.console'), 'within a stage the order of the run is kept');
});
