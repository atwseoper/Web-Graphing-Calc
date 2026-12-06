// Logic moved out of the views into pure modules (Phase 13c, D80): the analysis panel's
// fields (expr/panel.js), the fit card (fit/card.js), the graph's gestures
// (plot/gestures.js) and the digitiser's marker editing (data/digitise-edit.js); and the
// grid and its labels (plot/grid.js), drawn onto a context that records what it is told.
// What stays in the DOM is on the manual checklist, docs/TESTING.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyse } from '../src/js/expr/model.js';
import {
  isPlottable, isFunctionOfX, fieldValue, prettyMinus, coefText, derivativeField, valueAtField, integralText,
  integralField, polarAreaField, poiField, MAX_POI_CHIPS,
} from '../src/js/expr/panel.js';
import {
  estimateDigits, formatEstimate, formatSe, formatStat, paramTable, statItems, detailsContent, displayEquation,
  prettyEquation, resultsText,
} from '../src/js/fit/card.js';
import { runFit } from '../src/js/fit/run.js';
import { newDataSet } from '../src/js/data/table.js';
import { newFit } from '../src/js/state/defaults.js';
import {
  movedPast, startPinch, pinchViewport, afterPinch, isDoubleTap, wheelZoom, TAP_SLOP, DOUBLE_TAP_MS,
} from '../src/js/plot/gestures.js';
import { createViewport, toWorld, screenX, screenY } from '../src/js/plot/viewport.js';
import {
  createUndoHistory, nextReference, moveWithin, nudgeStep, hitMarker, pressMarker, gestureEnd, HIT_MOUSE, HIT_TOUCH,
} from '../src/js/data/digitise-edit.js';
import { gridSteps, drawCartesianGrid, drawCartesianLabels, drawPolarGrid, drawPolarLabels } from '../src/js/plot/grid.js';

// ---- the analysis panel -----------------------------------------------------------------

function rowOf(texts, angle = 'rad') {
  const a = analyse(texts.map((text, i) => ({ id: i + 1, text })), { angle });
  return { a, r: a.rows[texts.length - 1] };
}
const panelRow = (extra = {}) => ({ intFrom: '', intTo: '', atX: '', domainMin: '', domainMax: '', ...extra });

test('panel: which rows are drawn and analysed, and optional number fields', () => {
  const { a, r } = rowOf(['k = 2', 'y = k x^2']);
  assert.ok(isPlottable(r) && isFunctionOfX(r));
  assert.ok(!isPlottable(a.rows[0]) || a.rows[0].kind !== 'cartesian');
  assert.ok(!isFunctionOfX(rowOf(['r = θ']).r), 'polar rows have their own panel');
  assert.ok(!isPlottable(null) && !isFunctionOfX(undefined));
  assert.equal(fieldValue(a, ''), null);
  assert.equal(fieldValue(a, '   '), null);
  assert.equal(fieldValue(a, 'k + 1'), 3);
  assert.equal(fieldValue(a, '1/0'), null); // not finite
  assert.equal(fieldValue(a, 'nonsense('), null);
  assert.equal(prettyMinus('x - 2e-7'), 'x − 2e-7'); // not in exponents
  assert.deepEqual([coefText(1), coefText(-1), coefText(2.5)], ['', '−', '2.5']);
});

test('panel: the derivative, value, gradient and tangent at x', () => {
  const { a, r } = rowOf(['y = x^2 - 3x']);
  const d = r.derivative();
  assert.deepEqual(derivativeField(r, d), { text: 'dy/dx = 2x − 3', available: true });
  assert.deepEqual(derivativeField(r, null), { text: "dy/dx: can't be worked out here", available: false });
  assert.deepEqual(derivativeField({ kind: 'function', name: 'f' }, { f: () => 0 }), { text: 'f′(x): worked out numerically', available: true });
  assert.deepEqual(valueAtField(a, r, d, ''), { text: '', error: false });
  assert.deepEqual(valueAtField(a, r, d, '2'), { text: 'y = −2 · gradient 1 · tangent y = x − 4', error: false });
  assert.deepEqual(valueAtField(a, r, d, '1.5'), { text: 'y = −2.25 · gradient 0 · tangent y = −2.25', error: false });
  // A tangent through the origin has no constant, and a gradient of −1 is written −x.
  assert.equal(valueAtField(a, r, d, '0').text, 'y = 0 · gradient −3 · tangent y = −3x');
  const neg = rowOf(['y = 1 - x']);
  assert.equal(valueAtField(neg.a, neg.r, neg.r.derivative(), '0').text, 'y = 1 · gradient −1 · tangent y = −x + 1');
  // Errors: an undefined value, and a field that doesn't evaluate.
  const f = rowOf(['f(x) = sqrt(x)']);
  assert.deepEqual(valueAtField(f.a, f.r, f.r.derivative(), '-1'), { text: 'f(x) is undefined at x = −1', error: true });
  assert.equal(valueAtField(f.a, f.r, f.r.derivative(), '0').text, 'y = 0 · no gradient here');
  assert.equal(valueAtField(a, r, d, '2 +').error, true);
});

test('panel: integrals, sums of a discrete distribution and polar areas', () => {
  const { a, r } = rowOf(['y = 3x^2']);
  assert.deepEqual(integralField(a, panelRow(), r), { label: '∫ from', text: null, error: false });
  const eight = integralField(a, panelRow({ intFrom: '0', intTo: '2' }), r);
  assert.equal(eight.label, '∫ from');
  assert.match(eight.text, /^∫ = 8( \(± .+\))?$/);
  assert.equal(integralField(a, panelRow({ intFrom: '0', intTo: '2 +' }), r).error, true);
  const bad = integralField(a, panelRow({ intFrom: '-1', intTo: '1' }), rowOf(['y = 1/x']).r);
  assert.equal(bad.error, true);
  assert.match(bad.text, /doesn't converge/);
  assert.match(integralText({ ok: true, value: 2, error: 1e-11, message: 'hard here' }, '∫', '(note)').text, /^∫ = 2 \(± .+\) – hard here \(note\)$/);
  assert.deepEqual(integralText({ ok: false, message: 'no' }, '∫'), { text: 'no', error: true });
  // Stems of a discrete distribution sum over the whole numbers in the range.
  const p = rowOf(['y = binompdf(4, 0.5, x)']);
  assert.ok(p.r.discrete);
  const s = integralField(p.a, panelRow({ intFrom: '0.5', intTo: '2.5' }), p.r);
  assert.deepEqual(s, { label: 'Σ from', text: 'Σ = 0.625 (x = 1 to 2, 2 terms)', error: false });
  assert.equal(integralField(p.a, panelRow({ intFrom: '0.2', intTo: '0.8' }), p.r).text, 'Σ = 0 (no whole numbers in this range)');
  // Polar: ½∫r² dθ over the row's domain unless a range is typed; more than a turn says so.
  const c = rowOf(['r = 2']);
  const full = polarAreaField(c.a, panelRow(), c.r);
  assert.match(full.text, /^½∫r² dθ = 12\.56637061/);
  assert.equal(full.fromPlaceholder, '0');
  const twice = polarAreaField(c.a, panelRow({ intFrom: '0', intTo: '4π' }), c.r);
  assert.match(twice.text, /more than a full turn/);
  const deg = rowOf(['r = 2'], 'deg');
  assert.match(polarAreaField(deg.a, panelRow({ intFrom: '0', intTo: '90' }), deg.r).text, /^½∫r² dθ = 3\.14159265/);
});

test('panel: points of interest, sorted, capped and keyed', () => {
  assert.deepEqual(poiField(null), { head: 'Open the graph to list roots, extrema and intersections.', chips: [], key: '' });
  const none = poiField({ pois: [], xMin: -5, xMax: 5 });
  assert.equal(none.head, 'No roots, extrema or intersections for x from −5 to 5. Pan or zoom to look elsewhere.');
  const data = {
    xMin: -10,
    xMax: 10,
    pois: [{ kind: 'max', x: 2, y: 4 }, { kind: 'root', x: -1.5, y: 0 }, { kind: 'intersection', x: 0.25, y: -1 }, { kind: 'y-intercept', x: 0, y: 3 }],
  };
  const f = poiField(data);
  assert.deepEqual(f.chips.map((c) => c.text), ['Root −1.5', 'y-int (0, 3)', '∩ (0.25, −1)', 'Max (2, 4)']);
  assert.match(f.head, /^In view, x from −10 to 10\. Tap a point/);
  assert.equal(poiField(data).key, f.key, 'the same points give the same key');
  assert.notEqual(poiField({ ...data, xMax: 11 }).key, f.key);
  const many = { xMin: 0, xMax: 1, pois: Array.from({ length: 20 }, (_, i) => ({ kind: 'root', x: i, y: 0 })) };
  const capped = poiField(many);
  assert.equal(capped.chips.length, MAX_POI_CHIPS);
  assert.match(capped.head, /Showing 12 of 20\.$/);
});

// ---- the fit card -----------------------------------------------------------------------

const setOf = (xs, ys, extra = {}) => newDataSet(1, '#000000', 'Data', xs.map((x, i) => ({ x, y: ys[i], s: extra.s ? extra.s[i] : null, off: false })), extra);
const A0 = analyse([]);

test('fit card: values rounded to what their errors justify', () => {
  assert.equal(estimateDigits(1.00212, 0.00043), 6); // two figures of the error: 1.00212 ± 0.00043
  assert.equal(estimateDigits(123456, 0.5), 8);
  assert.equal(estimateDigits(0, 0.004), 2);
  assert.equal(estimateDigits(5, 0), 6); // no error estimate
  assert.equal(estimateDigits(5, NaN), 6);
  assert.equal(estimateDigits(1e-20, 1), 2); // never fewer than 2
  assert.equal(estimateDigits(1, 1e-30), 15); // never more than 15
  assert.equal(formatEstimate(1.0021168, 0.00043), '1.00212');
  assert.equal(formatSe(0.000429797), '0.00043');
  assert.equal(formatSe(NaN), '–');
  assert.equal(formatStat(0.999993745883712, 6), '0.999994');
  assert.equal(formatStat(Infinity), '–');
});

test('fit card: parameter table, statistics, details and results text', () => {
  const xs = [0, 1, 2, 3, 4, 5];
  const ys = [1.1, 2.9, 5.2, 7.1, 8.8, 11.2];
  const r = runFit(A0, setOf(xs, ys), newFit(1, '#000', 'line'));
  assert.ok(!r.error);
  const t = paramTable(r);
  assert.deepEqual(t.head, ['', 'Value', '± SE', '95% interval']);
  assert.equal(t.rows.length, 2);
  assert.ok(t.rows.every((row) => row.value && row.se && row.interval.includes(' … ')));
  assert.deepEqual(statItems(r).map(([k]) => k), ['n', 'R²', 'adj. R²', 'RMSE', 's']);
  const d = detailsContent(r);
  assert.equal(d.lines[2], '6 points, 2 parameters, 4 degrees of freedom');
  assert.match(d.lines[3], /^95% intervals are ±2\.776 SE \(Student t, 4 degrees of freedom\)\.$/);
  assert.equal(d.corr.cells[0][1].text, '', 'upper triangle left empty');
  assert.equal(d.corr.cells[1][1].text, '1');
  assert.equal(d.corr.cells[1][0].high, Math.abs(r.corr[1][0]) > 0.95);
  // An exact fit leaves no degrees of freedom: no errors, no correlations.
  const exact = runFit(A0, setOf([1, 2], [1, 3]), newFit(1, '#000', 'line'));
  assert.deepEqual(paramTable(exact).head, ['', 'Value', '', '']);
  assert.ok(paramTable(exact).rows.every((row) => row.se === '' && row.interval === ''));
  assert.equal(detailsContent(exact).corr, null);
  assert.deepEqual(statItems(exact).map(([k]) => k), ['n', 'R²', 'RMSE']);
  // Weighted fits report χ².
  const w = runFit(A0, setOf(xs, ys, { s: [0.2, 0.2, 0.3, 0.2, 0.2, 0.3] }), newFit(1, '#000', 'line', { weighted: true }));
  if (w.weighted) {
    assert.deepEqual(statItems(w).map(([k]) => k), ['n', 'χ²', 'χ²/dof', 'P(χ²)', 'R²', 'adj. R²', 'RMSE']);
    assert.match(detailsContent(w).lines[3], /^Weighted by 1\/σy²/);
  }
  // The displayed equation is rounded; the results text is tab-separated, one value per row.
  assert.match(displayEquation(r), /^y = /);
  assert.equal(prettyEquation('y = -2*x + 3e-5'), 'y = −2·x + 3×10^−5');
  const text = resultsText(r, setOf(xs, ys));
  const lines = text.trimEnd().split('\n');
  assert.deepEqual(lines[0].split('\t'), ['Data set', 'Data']);
  assert.equal(lines.find((l) => l.startsWith('Points')), 'Points\t6');
  assert.ok(lines.some((l) => l.startsWith('Residual standard deviation\t')));
  // A fit written about a round centre (11b) is displayed that way, rounded likewise.
  const years = [2000, 2001, 2002, 2003, 2004, 2005, 2006, 2007, 2008];
  const vals = [9.2, 8.1, 7.9, 9.0, 9.6, 11.2, 12.9, 13.1, 15.8];
  const c = runFit(A0, setOf(years, vals), newFit(1, '#000', 'poly', { degree: 6 }));
  assert.ok(c.centred, 'written centred');
  assert.match(displayEquation(c), /\(x − 2004\)|\(x - 2004\)/);
  // Should the rounding fail, the full equation is shown.
  assert.equal(displayEquation({ values: null, equation: 'y = 1' }), 'y = 1');
  // A data set with decimal commas gets them in the results too.
  const comma = resultsText(r, setOf(xs, ys, { decimal: 'comma' }));
  assert.match(comma, /RMSE\t\d+,\d+/);
});

// ---- the graph's gestures -----------------------------------------------------------------

test('gestures: taps, drags, pinches, double taps and the wheel', () => {
  // A press is a tap until it moves more than 8 px (2 px for a draggable point).
  assert.equal(movedPast('pan', { x: 0, y: 0 }, { x: TAP_SLOP, y: 0 }), false);
  assert.equal(movedPast('pan', { x: 0, y: 0 }, { x: 6, y: 6 }), true);
  assert.equal(movedPast('point', { x: 0, y: 0 }, { x: 2, y: 1 }), true);
  // Pinching keeps the world point under the fingers' midpoint under it.
  const vp = createViewport({ width: 400, height: 300, scale: 40 });
  const g = startPinch(vp, { x: 100, y: 100 }, { x: 200, y: 100 });
  assert.equal(g.dist0, 100);
  const startMid = toWorld(vp, 150, 100);
  const zoomed = pinchViewport(g, { x: 50, y: 120 }, { x: 250, y: 120 }); // twice as far apart, moved down 20
  assert.ok(Math.abs(zoomed.scaleX - 80) < 1e-12);
  const [wx, wy] = toWorld(zoomed, 150, 120);
  assert.ok(Math.abs(wx - startMid[0]) < 1e-12 && Math.abs(wy - startMid[1]) < 1e-12);
  assert.equal(startPinch(vp, { x: 5, y: 5 }, { x: 5, y: 5 }).dist0, 10, 'fingers together can\'t divide by 0');
  // Lifting a finger: one left pans on (already moved, so lifting it isn't a tap).
  assert.deepEqual(afterPinch(vp, [{ x: 1, y: 2 }], 99), { type: 'pan', vp0: vp, start: { x: 1, y: 2 }, time: 99, moved: true });
  assert.equal(afterPinch(vp, [], 99), null);
  assert.equal(afterPinch(vp, [{ x: 1, y: 2 }, { x: 3, y: 4 }], 99), undefined);
  // Double taps: soon enough and close enough.
  const last = { time: 1000, x: 50, y: 50 };
  assert.ok(isDoubleTap(last, 1000 + DOUBLE_TAP_MS - 1, { x: 60, y: 60 }));
  assert.ok(!isDoubleTap(last, 1000 + DOUBLE_TAP_MS, { x: 50, y: 50 }));
  assert.ok(!isDoubleTap(last, 1100, { x: 90, y: 50 }));
  assert.ok(!isDoubleTap(null, 0, { x: 0, y: 0 }));
  // The wheel: pixels, lines and pages; a trackpad pinch (ctrlKey) zooms faster.
  assert.ok(Math.abs(wheelZoom({ deltaY: 100 }) - Math.exp(-0.15)) < 1e-15);
  assert.ok(Math.abs(wheelZoom({ deltaY: 3, deltaMode: 1 }) - Math.exp(-3 * 16 * 0.0015)) < 1e-15);
  assert.ok(Math.abs(wheelZoom({ deltaY: 1, deltaMode: 2 }) - Math.exp(-400 * 0.0015)) < 1e-15);
  assert.ok(Math.abs(wheelZoom({ deltaY: -10, ctrlKey: true }) - Math.exp(0.1)) < 1e-15);
  assert.ok(wheelZoom({ deltaY: -100 }) > 1, 'scrolling up zooms in');
});

// ---- the digitiser's markers --------------------------------------------------------------

test('digitiser: undo and redo of marker edits', () => {
  const h = createUndoHistory(3);
  assert.ok(!h.canUndo && !h.canRedo);
  assert.equal(h.undo('now'), null);
  h.push('a');
  h.push('b');
  assert.equal(h.undo('c'), 'b');
  assert.ok(h.canRedo);
  assert.equal(h.redo('b'), 'c');
  assert.equal(h.undo('c'), 'b');
  h.push('b2'); // a new change clears redo
  assert.ok(!h.canRedo);
  h.push('x');
  h.push('y'); // the oldest beyond the limit goes
  assert.equal(h.undo('z'), 'y');
  assert.equal(h.undo('y'), 'x');
  assert.equal(h.undo('x'), 'b2');
  assert.equal(h.undo('b2'), null);
  const d = createUndoHistory();
  d.push('before');
  d.drop(); // a change that didn't happen (the 2,000-point limit)
  assert.ok(!d.canUndo);
});

test('digitiser: placing references, hitting, moving and nudging markers', () => {
  const order = ['x1', 'x2', 'y1', 'y2'];
  assert.equal(nextReference(order, { x1: {} }, 'x1'), 'x2');
  assert.equal(nextReference(order, { x1: {}, x2: {}, y2: {} }, 'x2'), 'y1');
  assert.equal(nextReference(order, { x2: {}, y1: {}, y2: {} }, 'y2'), 'x1', 'wraps round to an unplaced one');
  assert.equal(nextReference(order, { x1: {}, x2: {}, y1: {}, y2: {} }, 'y1'), null);
  // Moving stays on the image.
  assert.deepEqual(moveWithin({ px: 10, py: 10 }, -20, 5, 100, 50), { px: 0, py: 15 });
  assert.deepEqual(moveWithin({ px: 90, py: 45 }, 20, 20, 100, 50), { px: 100, py: 50 });
  assert.equal(nudgeStep(false, 2), 0.5);
  assert.equal(nudgeStep(true, 2), 5);
  // Hitting: the nearest marker within the pointer's radius.
  const toScreen = (px, py) => ({ x: px * 2, y: py * 2 });
  const candidates = [
    { marker: { kind: 'point', i: 0 }, pos: { px: 10, py: 10 } },
    { marker: { kind: 'point', i: 1 }, pos: { px: 15, py: 10 } },
    { marker: { kind: 'ref', key: 'x1' }, pos: null },
  ];
  assert.deepEqual(hitMarker(candidates, 27, 20, false, toScreen), { kind: 'point', i: 1 });
  assert.equal(hitMarker(candidates, 20, 20 + HIT_MOUSE + 1, false, toScreen), null);
  assert.deepEqual(hitMarker(candidates, 20, 20 + HIT_MOUSE + 1, true, toScreen), { kind: 'point', i: 0 });
  assert.ok(HIT_TOUCH > HIT_MOUSE);
  // A press on a marker: points are selected; a reference becomes active only when the
  // active one is placed (otherwise the tap places the active one there).
  assert.deepEqual(pressMarker({ kind: 'point', i: 3 }, false), { selected: 3 });
  assert.deepEqual(pressMarker({ kind: 'ref', key: 'y1' }, true), { active: 'y1' });
  assert.deepEqual(pressMarker({ kind: 'ref', key: 'y1' }, false), {});
  // The end of a gesture.
  const drag = (moved, target) => ({ type: 'drag', moved, target });
  assert.equal(gestureEnd(drag(true, { kind: 'point', i: 0 }), true, 'x1'), 'commit');
  assert.equal(gestureEnd(drag(false, { kind: 'ref', key: 'y1' }), false, 'x1'), 'place-start');
  assert.equal(gestureEnd(drag(false, { kind: 'ref', key: 'x1' }), false, 'x1'), null);
  assert.equal(gestureEnd(drag(false, { kind: 'point', i: 0 }), false, 'x1'), null);
  assert.equal(gestureEnd({ type: 'pending' }, false, 'x1'), 'place-start');
  assert.equal(gestureEnd({ type: 'pending' }, true, 'x1'), null);
  assert.equal(gestureEnd({ type: 'aim' }, false, 'x1'), 'place-last');
  assert.equal(gestureEnd({ type: 'pan' }, false, 'x1'), null);
});

// ---- the grid --------------------------------------------------------------------------------

// A 2D context that records lines, ellipses and text.
function recorder() {
  const calls = { moveTo: [], lineTo: [], text: [], ellipse: 0, strokes: 0 };
  const ctx = {
    save() {}, restore() {}, beginPath() {}, stroke() { calls.strokes++; },
    moveTo(x, y) { calls.moveTo.push([x, y]); }, lineTo(x, y) { calls.lineTo.push([x, y]); },
    ellipse() { calls.ellipse++; },
    measureText: (t) => ({ width: 7 * t.length }),
    strokeText() {}, fillText(t, x, y) { calls.text.push({ t, x, y, align: this.textAlign }); },
  };
  return { ctx, calls };
}
const COLORS = { bg: '#fff', axis: '#000', gridMajor: '#888', gridMinor: '#ccc', label: '#333' };

test('grid: steps, lines and labels of the Cartesian grid', () => {
  const vp = createViewport({ width: 400, height: 300, scale: 40 }); // x −5…5, y −3.75…3.75
  const s = gridSteps(vp);
  assert.deepEqual([s.majorX, s.majorY], [2, 2]);
  assert.ok(s.minorX < s.majorX && s.minorY < s.majorY);
  const { ctx, calls } = recorder();
  drawCartesianGrid(ctx, vp, COLORS);
  // Major vertical lines at x = −4 … 4 in steps of 2, on whole pixels plus a half.
  for (const x of [-4, -2, 0, 2, 4]) assert.ok(calls.moveTo.some(([sx, sy]) => sx === Math.round(screenX(vp, x)) + 0.5 && sy === 0), `x = ${x}`);
  // The axes go through the origin.
  assert.ok(calls.moveTo.some(([sx, sy]) => sx === 200 && sy === 0));
  assert.ok(calls.moveTo.some(([sx, sy]) => sx === 0 && sy === 150));
  const labels = recorder();
  drawCartesianLabels(labels.ctx, vp, COLORS);
  const texts = labels.calls.text.map((t) => t.t);
  for (const t of ['−4', '−2', '2', '4', '0']) assert.ok(texts.includes(t), `label ${t}`);
  assert.equal(texts.filter((t) => t === '0').length, 1, 'one 0, at the origin');
  // With the origin off screen to the right, y labels are pinned to the right edge.
  const right = recorder();
  drawCartesianLabels(right.ctx, createViewport({ width: 400, height: 300, cx: -10, scale: 40 }), COLORS);
  assert.ok(right.calls.text.some((t) => t.align === 'right' && t.x === 396));
  assert.ok(!right.calls.text.some((t) => t.t === '0' && t.align === 'right' && t.x < 396), 'no origin label');
});

test('grid: log axes have no zero line and keep labels clear of each other', () => {
  const vp = createViewport({ width: 400, height: 300, cx: 1, cy: 0.5, scaleX: 100, scaleY: 100, logX: true, logY: true });
  const { ctx, calls } = recorder();
  drawCartesianGrid(ctx, vp, COLORS);
  assert.ok(calls.moveTo.every(([sx, sy]) => Number.isFinite(sx) && Number.isFinite(sy)));
  const l = recorder();
  drawCartesianLabels(l.ctx, vp, COLORS);
  assert.ok(!l.calls.text.some((t) => t.t === '0'), 'no origin on log axes');
  // x labels run along the bottom edge; no y label sits in that row.
  const bottom = Math.max(...l.calls.text.filter((t) => t.align === 'center').map((t) => t.y));
  assert.ok(l.calls.text.filter((t) => t.align === 'left').every((t) => t.y < bottom - 8));
  // Labels the edge would cut are left out.
  assert.ok(l.calls.text.filter((t) => t.align === 'center').every((t) => t.x - 3.5 * t.t.length >= 1 && t.x + 3.5 * t.t.length <= 399));
});

test('grid: the polar grid, and its angle labels in both modes', () => {
  const vp = createViewport({ width: 400, height: 400, scale: 40 }); // r up to about 7
  const { ctx, calls } = recorder();
  drawPolarGrid(ctx, vp, COLORS);
  assert.ok(calls.ellipse >= 7, `${calls.ellipse} circles`);
  // Radial lines every 15°, leaving out the axes: 20 minor and 8 major from the origin.
  assert.equal(calls.moveTo.filter(([x, y]) => x === 200 && y === 200).length >= 20 + 8, true);
  const rad = recorder();
  drawPolarLabels(rad.ctx, vp, COLORS, 'rad');
  const radTexts = rad.calls.text.map((t) => t.t);
  for (const t of ['0', 'π/6', 'π/2', 'π', '3π/2', '11π/6']) assert.ok(radTexts.includes(t), t);
  assert.ok(radTexts.includes('2') && radTexts.includes('4'), 'radius labels');
  const deg = recorder();
  drawPolarLabels(deg.ctx, vp, COLORS, 'deg');
  assert.ok(['0°', '90°', '330°'].every((t) => deg.calls.text.some((x) => x.t === t)));
  // With the origin near an edge there is no room for the ring: just the 0 at the origin.
  const edge = recorder();
  drawPolarLabels(edge.ctx, createViewport({ width: 400, height: 400, cx: 4.5, cy: 4.5, scale: 40 }), COLORS);
  assert.ok(!edge.calls.text.some((t) => t.t === 'π/2'));
  assert.ok(edge.calls.text.some((t) => t.t === '0' && t.align === 'right'));
  assert.ok(Number.isFinite(screenY(vp, 1)));
});
