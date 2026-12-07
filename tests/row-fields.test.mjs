// Tests for what a Graph-tab row shows, moved out of ui/expr-list.js in Phase 14b: the
// status line, slider names, the row's extras, the cobweb field, the table of values,
// rounding a tap to a pixel and a playing slider's steps (expr/row-fields.js); and the
// visual calculus lines of the analysis panel (expr/panel.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyse } from '../src/js/expr/model.js';
import { newRow } from '../src/js/state/defaults.js';
import {
  statusLine, sliderNames, showsList, curveKindOf, hasDomain, isTableable, sequenceOptions, cobwebField, tableField,
  roundToPixel, sliderPlayStep, TABLE_ROWS, SLIDER_SWEEP_MS,
} from '../src/js/expr/row-fields.js';
import {
  riemannField, taylorField, taylorProblem, secantField, subscript,
} from '../src/js/expr/panel.js';
import { riemannOf, taylorOf, secantOf } from '../src/js/expr/calculus.js';

// Rows as the app makes them, with extra fields; the analysis of all of them.
function setup(specs) {
  const rows = specs.map((s, i) => ({ ...newRow(i + 1, '#2f6fed', typeof s === 'string' ? s : s.text), ...(typeof s === 'string' ? {} : s) }));
  const analysis = analyse(rows);
  return { rows, analysis, r: analysis.rows };
}

test('status line: errors (not while typing), values and sequences', () => {
  const { rows, r } = setup(['2 + 3', 'a = 2', 'b = a + 1', 'y = q x', 'u(n) = u(n - 1) + 1', 'u(3) = 0', 'y = x']);
  assert.deepEqual(statusLine(rows[0], r[0], false), { text: '= 5', cls: 'is-value' });
  assert.deepEqual(statusLine(rows[1], r[1], false), { text: '', cls: '' }, 'a plain number has its slider');
  assert.deepEqual(statusLine(rows[2], r[2], false), { text: '= 3', cls: 'is-value' });
  assert.equal(statusLine(rows[3], r[3], false).cls, 'is-error');
  assert.deepEqual(statusLine(rows[3], r[3], true), { text: '', cls: '' }, 'no error while typing');
  assert.deepEqual(statusLine(rows[4], r[4], false), { text: 'Sequence from n = 3', cls: '' });
  assert.deepEqual(statusLine(rows[5], r[5], false), { text: '', cls: '' });
  assert.deepEqual(statusLine(rows[6], r[6], false), { text: '', cls: '' });
  assert.deepEqual(sliderNames(r[3], false), ['q']);
  assert.deepEqual(sliderNames(r[3], true), []);
  assert.deepEqual(sliderNames(r[0], false), []);
});

test('row extras: lists, ranges, tables and sequence options', () => {
  const { rows, r } = setup(['L = [1, 2, 3]', 'M = [1...5]^2', 'r = θ', '(cos(t), sin(t))', 'y = [1, 2] x', 'r = [1, 2]',
    'x = y^2', 'f(x) = x^2', 'g(x, k) = x k', 'u(n) = 2u(n - 1)', 'u(0) = 1', 'x^2 + y^2 = 1']);
  assert.equal(showsList(rows[0], r[0]), false, 'typed as plain numbers');
  assert.equal(showsList(rows[1], r[1]), true);
  assert.deepEqual([2, 3, 4, 5].map((i) => hasDomain(r[i])), [true, true, false, true]);
  assert.equal(curveKindOf(r[5]), 'polar');
  assert.deepEqual([6, 7, 8, 9, 11].map((i) => isTableable(r[i])), [true, true, false, true, false]);
  assert.deepEqual(sequenceOptions(r[7]), { canToggle: true, canCobweb: false });
  assert.deepEqual(sequenceOptions(r[8]), { canToggle: false, canCobweb: false });
  assert.deepEqual(sequenceOptions(r[9]), { canToggle: false, canCobweb: true });
});

test('cobweb steps: empty, good and bad', () => {
  const { analysis } = setup(['k = 3']);
  const row = (cobwebN) => ({ cobwebN });
  assert.equal(cobwebField(analysis, row('')).error, '');
  assert.equal(cobwebField(analysis, row('12')).error, '');
  assert.equal(cobwebField(analysis, row('k')).steps.steps, 3);
  assert.match(cobwebField(analysis, row('q')).error, /Steps must be a whole number from 1 to 500/);
  assert.notEqual(cobwebField(analysis, row('0.5')).error, '');
});

test('table of values: headings, start, step and errors', () => {
  const { rows, r, analysis } = setup([
    { text: 'y = x^2', tableStart: '1', tableStep: '0.5' }, 'x = 2y', 'f(x) = 3x', 'u(n) = u(n - 1) + 2', 'u(4) = 1',
    { text: 'y = x', tableStart: 'q' }, { text: 'y = x', tableStep: '1/' },
  ]);
  const t0 = tableField(rows[0], r[0], analysis);
  assert.deepEqual([t0.inVar, t0.outVar, t0.startPlaceholder, t0.error], ['x', 'y', '0', '']);
  assert.equal(t0.rows.length, TABLE_ROWS);
  assert.deepEqual(t0.rows.slice(0, 3), [['1', '1'], ['1.5', '2.25'], ['2', '4']]);
  const t1 = tableField(rows[1], r[1], analysis);
  assert.deepEqual([t1.inVar, t1.outVar, t1.rows[1][1]], ['y', 'x', '2']);
  const t2 = tableField(rows[2], r[2], analysis);
  assert.deepEqual([t2.inVar, t2.outVar, t2.rows[1][1]], ['x', 'f(x)', '3']);
  const t3 = tableField(rows[3], r[3], analysis, 3);
  assert.deepEqual([t3.inVar, t3.outVar, t3.startPlaceholder, t3.rows], ['n', 'u(n)', '4', [['4', '1'], ['5', '3'], ['6', '5']]]);
  assert.match(tableField(rows[5], r[5], analysis).error, /^Start: /);
  assert.equal(tableField(rows[5], r[5], analysis).rows.length, 0);
  assert.match(tableField(rows[6], r[6], analysis).error, /^Step: /);
});

test('a tap rounded to about a pixel, and a playing slider bouncing at its ends', () => {
  assert.equal(roundToPixel(1.23456, 40), 1.25, 'a step of 0.05 at 40 px per unit');
  assert.equal(roundToPixel(1234.567, 0.5), 1235, 'a step of 5 at half a pixel per unit');
  assert.equal(roundToPixel(-0.333333, 1000), -0.334, 'a step of 0.002');
  const p = { pos: 0, dir: 1, last: 0 };
  assert.equal(sliderPlayStep(p, 1000, 0, 10, 1), 0, 'the first frame only notes the time');
  assert.equal(sliderPlayStep(p, 1100, 0, 10, 1), 0, `${(10 * 100) / SLIDER_SWEEP_MS} on, snapped to the step`);
  for (let t = 1200; t <= 6000; t += 100) sliderPlayStep(p, t, 0, 10, 1);
  assert.equal(p.dir, -1, 'turned at the top');
  const q = { pos: 50, dir: 1, last: 5 };
  assert.equal(sliderPlayStep(q, 10_000, 0, 10, 0.5), 10, 'a long pause counts as 100 ms, from inside the range');
});

test('visual calculus lines: Riemann, Taylor and secant', () => {
  const { rows, r, analysis } = setup([
    { text: 'y = x^2', riemann: 'mid', riemannN: '4', intFrom: '0', intTo: '2', taylor: true, taylorN: '2', secant: true, secantH: '0.5', atX: '1' },
    { text: 'y = x^2', riemann: 'left' },
    { text: 'y = abs(x)', taylor: true, taylorAt: '0' },
    { text: 'f(x) = e^x', taylor: true, taylorN: '9' },
    { text: 'y = 1/x', secant: true, atX: '0' },
  ]);
  const rs = riemannField(riemannOf(rows[0], r[0], analysis));
  assert.equal(rs.error, false);
  assert.match(rs.text, /^Midpoint sum = 2\.625 · ∫ = 2\.666666667 · difference −0\.04167$/);
  assert.match(riemannField(riemannOf(rows[1], r[1], analysis)).text, /Set the integral range above/);
  assert.deepEqual(riemannField(null), { text: '', error: false });

  const tf = taylorField(taylorOf(rows[0], r[0], analysis), r[0]);
  assert.equal(tf.ok, true);
  assert.equal(tf.text, 'P₂(x) = 1 + 2(x − 1) + (x − 1)²');
  assert.equal(tf.more, false);
  const kink = taylorOf(rows[2], r[2], analysis);
  assert.equal(taylorField(kink, r[2]).ok, false);
  assert.match(taylorProblem(kink, r[2]), /isn't smooth there|no exact derivative/);
  const long = taylorField(taylorOf(rows[3], r[3], analysis), r[3]);
  assert.equal(long.more, true, 'degree 9 leaves terms out of the summary');
  assert.equal(long.opts.exact.length, 10);
  assert.deepEqual(taylorField(null, r[0]), { text: '', error: false, ok: false });

  const sc = secantField(secantOf(rows[0], r[0], analysis), r[0]);
  assert.equal(sc.text, 'h = 0.5 · secant gradient 2.5 · f′(1) = 2');
  const pole = secantField(secantOf(rows[4], r[4], analysis), r[4]);
  assert.equal(pole.error, true);
  assert.match(pole.text, /undefined at x = 0/);
  assert.equal(subscript(12), '₁₂');
});
