// Tests for the graph's pure geometry, moved out of ui/graph-view.js in Phase 14b:
// fills on log axes, stems, family shades and fit bands (plot/marks.js); hit tests,
// traces and their labels (plot/trace.js); points of interest (plot/pois.js); and zoom to
// fit and framing (plot/frame.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createViewport, toScreen, worldBounds, screenY } from '../src/js/plot/viewport.js';
import {
  FILL_EDGE, fillY, baselineY, stemPoints, MAX_STEMS, familyShade, bandEdges, finiteRuns,
} from '../src/js/plot/marks.js';
import {
  nearestWithin, hitHandle, hitPoi, nearestPoint, hitCurve, traceAt, tracePosition,
} from '../src/js/plot/trace.js';
import { poisInView, poiKey, poiLabel, mergePois } from '../src/js/plot/pois.js';
import { fitViewport, withRange, boundsViewport } from '../src/js/plot/frame.js';
import { analyse } from '../src/js/expr/model.js';

// 400 × 300 px, origin in the middle, 20 px per unit: x from −10 to 10, y from −7.5 to 7.5.
const VP = createViewport({ width: 400, height: 300, scale: 20 });
const LOGY = createViewport({ width: 400, height: 300, scaleX: 20, scaleY: 50, cy: 1, logY: true });
const close = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const rows = (texts) => texts.map((text, i) => ({ id: i + 1, text, hidden: false }));

// ---- marks --------------------------------------------------------------------------------

test('marks: fills reach just past the bottom edge on a log y axis', () => {
  assert.equal(fillY(VP, 0), 150);
  assert.equal(fillY(VP, -2), 190);
  assert.equal(baselineY(VP), 150);
  assert.equal(fillY(LOGY, 0), 300 + FILL_EDGE);
  assert.equal(fillY(LOGY, -3), 300 + FILL_EDGE);
  assert.equal(fillY(LOGY, 10), screenY(LOGY, 10));
  assert.equal(baselineY(LOGY), 300 + FILL_EDGE);
});

test('marks: stems at whole numbers in view, from a sequence’s first term, at most 4,000', () => {
  const stems = stemPoints((k) => k * k, VP);
  assert.deepEqual(stems.map((s) => s.t[0]), [-10, -9, -8, -7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 'every whole number across the view');
  assert.deepEqual(stems[11], { x: [220], y: [130], t: [1] });
  assert.deepEqual(stemPoints((k) => 1, VP, 8).map((s) => s.t[0]), [8, 9, 10]);
  assert.deepEqual(stemPoints((k) => (k % 2 ? NaN : 0), VP, 0).map((s) => s.t[0]), [0, 2, 4, 6, 8, 10]);
  const wide = createViewport({ width: 400, height: 300, scaleX: 400 / 1e6, scaleY: 20 });
  const many = stemPoints(() => 0, wide);
  assert.ok(many.length <= MAX_STEMS && many.length > MAX_STEMS * 0.99, `${many.length}`);
  const logX = createViewport({ width: 400, height: 300, scaleX: 100, cx: 1, logX: true });
  assert.equal(stemPoints(() => 1, logX)[0].t[0], 1, 'a log x axis starts at 1');
  assert.deepEqual(stemPoints(() => 1, VP, 11), []);
});

test('marks: a family runs from darker to lighter shades of the row’s colour', () => {
  assert.equal(familyShade('#2f6fed', 0, 1), '#2f6fed');
  assert.equal(familyShade('red', 0, 3), 'red');
  const light = (s) => Number(/, ([\d.]+)%\)$/.exec(s)[1]);
  const shades = [0, 1, 2, 3].map((k) => familyShade('#2f6fed', k, 4));
  assert.match(shades[0], /^hsl\(219\.\d, /);
  for (let k = 1; k < 4; k++) assert.ok(light(shades[k]) > light(shades[k - 1]));
  assert.equal(familyShade('#808080', 1, 3), 'hsl(0.0, 0.0%, 50.2%)');
});

test('marks: confidence and prediction bands, and their unbroken runs', () => {
  const r = { f: (x) => x, meanVar: () => 0.25, q: 2, s: 1, weighted: false };
  const vp = createViewport({ width: 360, height: 300, scale: 20 });
  const b = bandEdges(vp, 'both', r);
  assert.equal(b.xs.length, 121, 'a point every 3 px');
  assert.equal(b.pred, true);
  // At the middle (x = 0): y ± 2·0.5 for confidence, ± 2·√1.25 for prediction.
  const mid = b.xs.indexOf(180);
  assert.equal(b.cLo[mid], 170);
  assert.equal(b.cHi[mid], 130);
  assert.ok(close(b.pLo[mid], 150 + 40 * Math.sqrt(1.25)));
  assert.equal(bandEdges(VP, 'conf', r).xs.length, 134, 'at least 60 points');
  assert.equal(bandEdges(VP, 'conf', r).pred, false);
  assert.equal(bandEdges(VP, 'both', { ...r, weighted: true }).pred, false);
  const holes = bandEdges(VP, 'conf', { ...r, meanVar: (x) => (x < 0 ? -1 : 0.25) });
  assert.ok(Number.isNaN(holes.cLo[0]));
  assert.deepEqual(finiteRuns([0, 1, 2, 3, 4], [1, NaN, 3, 4, NaN]), [{ x: [0], y: [1] }, { x: [2, 3], y: [3, 4] }]);
  assert.deepEqual(finiteRuns([0, 1], [NaN, NaN]), []);
});

// ---- trace and hit tests --------------------------------------------------------------------

test('trace: the nearest handle, point of interest or curve within reach', () => {
  const items = [{ sx: 10, sy: 10, id: 'a' }, { sx: 30, sy: 10, id: 'b' }];
  assert.equal(nearestWithin(items, 24, 10, 10).id, 'b');
  assert.equal(nearestWithin(items, 100, 100, 10), null);
  assert.equal(hitHandle(items, 10, 25, 'touch').id, 'a', 'touch targets are larger');
  assert.equal(hitHandle(items, 10, 25, 'mouse'), null);
  assert.equal(hitPoi(items, 10, 25, 'touch').id, 'a');
  assert.equal(hitPoi(items, 10, 25, 'mouse'), null);
  const scatter = { kind: 'scatter', points: { x: [0, 50], y: [0, 50], i: [3, 7] } };
  assert.deepEqual(nearestPoint(scatter, 45, 50), { i: 7, dist: 5 });
  const line = { kind: 'cartesian', lines: [{ x: [0, 100], y: [100, 100], t: [0, 1] }] };
  const hit = hitCurve([line, scatter], 40, 92, 'mouse');
  assert.equal(hit.curve, line);
  assert.equal(hitCurve([line], 40, 80, 'mouse'), null);
  assert.equal(hitCurve([line], 40, 80, 'touch').curve, line);
  assert.equal(hitCurve([scatter], 50, 64, 'mouse').curve, scatter, 'points have 6 px more');
});

test('trace: where a tap puts the trace on each kind of curve', () => {
  const [sx, sy] = toScreen(VP, 2, 3);
  const cart = { rowId: 1, kind: 'cartesian', lines: [], result: { kind: 'cartesian' } };
  assert.deepEqual(traceAt(VP, cart, sx, sy), { rowId: 1, kind: 'cartesian', x: 2 });
  assert.deepEqual(traceAt(VP, { ...cart, kind: 'cartesian-x' }, sx, sy), { rowId: 1, kind: 'cartesian-x', y: 3 });
  assert.deepEqual(traceAt(VP, { ...cart, kind: 'point' }, sx, sy), { rowId: 1, kind: 'point' });
  const stems = { rowId: 2, kind: 'cartesian', result: { discrete: true }, lines: stemPoints((k) => k, VP) };
  const [s2x, s2y] = toScreen(VP, 2, 2);
  assert.equal(traceAt(VP, stems, s2x + 4, s2y - 3).x, 2, 'stems: the nearest stem’s whole number');
  assert.equal(traceAt(VP, { ...stems, result: { asSequence: true }, lines: [] }, sx, sy), null);
  const polar = { rowId: 3, kind: 'polar', lines: [{ x: [0, 100], y: [0, 0], t: [0, 1] }] };
  assert.deepEqual(traceAt(VP, polar, 50, 3), { rowId: 3, kind: 'polar', t: 0.5 });
  const scatter = { rowId: 'set:1', kind: 'scatter', points: { x: [sx], y: [sy], i: [4] } };
  assert.deepEqual(traceAt(VP, scatter, sx, sy), { rowId: 'set:1', kind: 'scatter', i: 4 });
  // An implicit curve snaps onto F = 0 (the circle of radius 5).
  const F = (x, y) => x * x + y * y - 25;
  const near = toScreen(VP, 3.02, 4.01);
  const imp = { rowId: 4, kind: 'implicit', result: { F }, lines: [{ x: [near[0], near[0] + 1], y: [near[1], near[1]], t: [0, 1] }] };
  const t = traceAt(VP, imp, near[0], near[1]);
  assert.ok(Math.abs(F(t.x, t.y)) < 1e-6, `${t.x}, ${t.y}`);
});

test('trace: labels for each kind of result', () => {
  const pos = (r, tr, angle = 'rad') => tracePosition(VP, r, tr, angle);
  assert.equal(pos({ kind: 'cartesian', f: (x) => x * x }, { x: 1.5 }).label, '(1.5, 2.25)');
  assert.equal(pos({ kind: 'cartesian', f: () => NaN }, { x: 1 }), null);
  assert.equal(pos({ kind: 'sequence', name: 'u', f: (n) => n / 2 }, { x: 3 }).label, 'u(3) = 1.5');
  assert.equal(pos({ kind: 'cartesian-x', f: (y) => 2 * y }, { y: 1 }).label, '(2, 1)');
  assert.equal(pos({ kind: 'parametric', fx: Math.cos, fy: Math.sin }, { t: 0 }).label, '(1, 0)');
  assert.match(pos({ kind: 'polar', f: () => 2 }, { t: 90 }, 'deg').label, /^r = 2, θ = 90°$/);
  assert.equal(pos({ kind: 'point', x: 1, y: -2 }, {}).label, '(1, −2)');
  assert.equal(pos({ kind: 'implicit' }, { x: 0.5, y: 0.25 }).label, '(0.5, 0.25)');
  const bins = { kind: 'bins', column: 'y', bins: [{ lo: 0, hi: 2, count: 5 }] };
  assert.deepEqual(pos(bins, { i: 0 }), { x: 1, y: 5, label: '0 ≤ y < 2: 5' });
  assert.equal(pos(bins, { i: 4 }), null);
  const box = { kind: 'box', marks: [['Median', 3.5]], mid: 150 };
  assert.deepEqual(pos(box, { i: 0 }), { x: 3.5, y: 0, label: 'Median: 3.5' });
  assert.equal(pos({ kind: 'points', xs: [1], ys: [2] }, { i: 0 }).label, '(1, 2)');
  const set = { points: [{ x: 1, y: 2, s: 0.5, off: true }], hasSigma: true };
  assert.equal(pos({ kind: 'scatter', set }, { i: 0 }).label, '(1, 2 ± 0.5) · left out');
  assert.equal(pos({ kind: 'family' }, {}), null);
});

// ---- points of interest -----------------------------------------------------------------------

test('points of interest: found in view, merged when they coincide, and labelled', () => {
  const a = analyse(rows(['y = x^2 - 4', 'y = 2']));
  const [r, other] = a.rows;
  const found = poisInView(VP, r, [{ id: 2, f: other.f, df: () => 0 }]);
  const kinds = found.map((p) => p.kind).sort();
  assert.deepEqual(kinds, ['intersection', 'intersection', 'min', 'root', 'root', 'y-intercept']);
  const merged = mergePois(VP, found);
  const atMin = merged.find((p) => p.x === 0);
  assert.deepEqual(atMin.kinds.sort(), ['min', 'y-intercept'], 'the minimum is the y-intercept too');
  assert.equal(poiLabel(atMin.kinds.sort(), 0, -4), 'Minimum · y-intercept (0, −4)');
  assert.equal(merged.length, 5);
  assert.deepEqual(mergePois(VP, [{ kind: 'root', x: 40, y: 0 }]), [], 'off screen');
  assert.equal(poiKey(VP, [{ id: 2 }, { id: 5 }]), '-10|10|2,5');
  // On a log x axis there is no y-intercept, and x comes back in world units.
  const logX = createViewport({ width: 400, height: 300, scaleX: 100, scaleY: 20, cx: 1, logX: true });
  const logFound = poisInView(logX, analyse(rows(['y = x - 30'])).rows[0], []);
  assert.deepEqual(logFound.map((p) => p.kind), ['root']);
  assert.ok(close(logFound[0].x, 30, 1e-9));
});

// ---- framing ----------------------------------------------------------------------------------

test('frame: ranges on linear and log axes, and rectangles with a margin', () => {
  const v = withRange(VP, 'x', 0, 40, 0);
  assert.deepEqual([v.cx, v.scaleX, v.scaleY], [20, 10, 20]);
  const logged = withRange(createViewport({ width: 400, height: 300, logX: true }), 'x', 1, 1000, 0);
  assert.ok(close(logged.cx, 1.5) && close(logged.scaleX, 400 / 3));
  const b = boundsViewport(VP, { xMin: 0, xMax: 10, yMin: 0, yMax: 5 });
  const wb = worldBounds(b);
  assert.ok(close(wb.xMin, -1) && close(wb.xMax, 11) && close(wb.yMin, -0.5) && close(wb.yMax, 5.5));
  const single = worldBounds(boundsViewport(VP, { xMin: 3, xMax: 3, yMin: 2, yMax: 2 }));
  assert.ok(single.xMin < 3 && single.xMax > 3 && single.yMin < 2 && single.yMax > 2);
});

test('frame: zoom to fit, for curves, closed curves, sequences and data', () => {
  const fit = (texts, extra = {}) => {
    const state = { rows: rows(texts), data: extra.data || { sets: [] } };
    return fitViewport(extra.vp || VP, state, analyse(state.rows, {}, state.data));
  };
  // y = x² over −10…10 fills the height, and keeps the x range.
  const parabola = worldBounds(fit(['y = x^2']));
  assert.ok(close(parabola.xMin, -10) && close(parabola.xMax, 10));
  assert.ok(parabola.yMin < 0 && parabola.yMin > -10 && parabola.yMax > 95 && parabola.yMax < 110);
  // A circle stays round and fits both ways.
  const circle = fit(['(5cos(t), 5sin(t))']);
  assert.equal(circle.scaleX, circle.scaleY);
  const cb = worldBounds(circle);
  assert.ok(cb.yMin < -5 && cb.yMin > -6.5 && cb.yMax > 5);
  // Inequalities and slope fields fill the plane: nothing to fit.
  assert.equal(fit(['y < x', "y' = x"]), null);
  assert.equal(fit([]), null);
  // A sequence fits its terms in view, or, with none in view, its first ones.
  const seq = worldBounds(fit(['u(n) = u(n - 1) + 100', 'u(0) = 1000']));
  assert.ok(seq.yMin < 1000 && seq.yMin > 850 && seq.yMax > 2000 && seq.yMax < 2150, JSON.stringify(seq));
  const later = worldBounds(fit(['v(n) = v(n - 1) + 1', 'v(50) = 7']));
  assert.ok(later.xMin < 50 && later.xMax > 70 && later.yMin < 7 && later.yMax > 27, JSON.stringify(later));
  // Data sets count in full.
  const data = { sets: [{ id: 1, hidden: false, points: [{ x: 100, y: 5 }, { x: 200, y: 50 }], fits: [] }] };
  const db = worldBounds(fit([], { data }));
  assert.ok(db.xMin < 100 && db.xMin > 80 && db.xMax > 200 && db.yMax > 50);
});
