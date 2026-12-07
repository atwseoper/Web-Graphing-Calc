// Tests for what the Data tab and the photo digitiser say and how the digitiser's view
// moves, moved out of the views in Phase 14b: data/panel-text.js (import preview, a set's
// summary lines and statistics, the table's cells and errors) and data/digitise-view.js
// (calibration from markers and typed values, the view, the magnifier's place, the
// panels' words).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, defaultColumns, toPoints } from '../src/js/data/csv.js';
import { newDataSet } from '../src/js/data/table.js';
import { calibrate } from '../src/js/data/digitise.js';
import { analyse } from '../src/js/expr/model.js';
import {
  plural, fileLineText, detectedText, importProblems, importButtonText, previewOf, setMetaText, setRefText,
  displayNoteText, statsOf, statsText, quartileNoteText, readCell, invalidAfterDelete, cellErrorText, moreRowsText,
} from '../src/js/data/panel-text.js';
import {
  calibrationOf, toImage, toScreen, fitZoom, fittedView, clampZoom, zoomViewAt, loupePlacement, readoutText,
  selectedPointText, refStateText, calHintText, calStatusOf, doneButtonText, pointsHintText, pointCountText, numText, HINTS,
} from '../src/js/data/digitise-view.js';

const pts = (xy) => xy.map(([x, y, s = null, off = false]) => ({ x, y, s, off }));

// ---- import --------------------------------------------------------------------------------

test('import: what was detected, the preview and its warnings', () => {
  const t = parseCsv('# made by hand\ntime;temp\n0;20,5\n1;oops\n2;22,9\n3;24\n4;25,5\n5;27\n6;28\n7;30');
  assert.equal(detectedText(t), 'Semicolon-separated · decimal commas · header row · 8 rows. Skipped 1 comment line.');
  const cols = defaultColumns(t);
  assert.deepEqual(cols, { x: 0, y: 1, s: -1 });
  const pp = toPoints(t, cols);
  const pv = previewOf(t, cols, pp.points);
  assert.deepEqual(pv.head, ['', 'time', 'temp']);
  assert.equal(pv.rows.length, 6);
  assert.deepEqual(pv.rows[0], { line: 3, cells: [{ text: '0', bad: false }, { text: '20,5', bad: false }] });
  assert.deepEqual(pv.rows[1].cells[1], { text: 'oops', bad: true }, 'the text of a cell that isn’t a number');
  assert.equal(pv.more, 2);
  const probs = importProblems(t, cols, pp);
  assert.deepEqual(probs.messages, ["1 cell isn't a number and will be left blank, so you can fix it in the table:"]);
  assert.deepEqual(probs.list, ["Line 4, temp: 'oops'"]);
  assert.equal(importButtonText(8), 'Import 8 points');
  assert.equal(importButtonText(1), 'Import 1 point');
  assert.equal(importButtonText(0), 'Nothing to import');
  // One column: x is the row number.
  const one = parseCsv('5\n7\n9');
  const oneCols = defaultColumns(one);
  assert.equal(oneCols.x, -1);
  assert.match(importProblems(one, oneCols, toPoints(one, oneCols)).messages[0], /Only one column found/);
  assert.deepEqual(previewOf(one, oneCols, toPoints(one, oneCols).points).rows[0].cells[0], { text: '1', bad: false });
  assert.equal(fileLineText('a.csv', 900), 'a.csv · 900 bytes');
  assert.equal(fileLineText('a.csv', 2400), 'a.csv · 2.3 KB');
  assert.equal(fileLineText('a.csv', 30000), 'a.csv · 29 KB');
  assert.equal(plural(1200, 'row'), '1,200 rows');
});

// ---- a data set ----------------------------------------------------------------------------

test('a data set: summary line, how to use its columns, and the display note', () => {
  const set = newDataSet(3, '#000', 'Tea', pts([[0, 1], [1, 2, null, true], [2, null], [3, 4]]), { xName: 't', yName: 'T' });
  assert.equal(setMetaText(set), '2 points used · 1 left out · 1 incomplete');
  assert.equal(setMetaText({ ...set, display: 'histogram', histColumn: 'y', hidden: true }), '2 values of T · 1 left out · hidden');
  assert.equal(setRefText(set, 1), 'Use its columns in expressions as D₃.x and D₃.y (type D_3.x or d_3.x), or D.x and D.y while it is the only data set.');
  assert.equal(setRefText(set, 2), 'Use its columns in expressions as D₃.x and D₃.y (type D_3.x or d_3.x).');
  assert.equal(displayNoteText(set, null), '');
  assert.equal(displayNoteText({ ...set, display: 'box', fits: [{}] }, null), 'Fits are drawn with the points only.');
  assert.equal(displayNoteText({ ...set, display: 'histogram' }, null), 'Too many bins: make the bin width larger.');
  assert.equal(displayNoteText({ ...set, display: 'histogram', points: [] }, null), 'No values in this column yet.');
  assert.equal(displayNoteText({ ...set, display: 'histogram' }, { width: 1 }), '');
  assert.match(quartileNoteText('ti'), /TI-84/);
  assert.match(quartileNoteText('linear'), /QUARTILE\.INC/);
});

test('a data set: statistics, and as text for a spreadsheet', () => {
  const set = newDataSet(1, '#000', 'S', pts([[1, 2], [2, 4], [3, 6], [4, 8.5]]), { decimal: 'comma' });
  const st = statsOf(set, 'ti');
  assert.deepEqual(st.cols.map((c) => c.name), ['x', 'y']);
  assert.equal(st.cols[0].d.mean, 2.5);
  assert.equal(st.pairs, 4);
  assert.ok(st.r > 0.99);
  const lines = statsText(set, 'ti').trim().split('\n').map((l) => l.split('\t'));
  assert.deepEqual(lines[0], ['Data set', 'S']);
  assert.deepEqual(lines[1], ['Quartiles', 'TI-84 (halves)']);
  assert.deepEqual(lines[4], ['n', '4', '4']);
  assert.deepEqual(lines[5], ['Mean', '2,5', '5,125'], 'in the set’s decimal comma');
  assert.equal(lines[lines.length - 1][0], 'r');
  assert.deepEqual(statsOf(newDataSet(2, '#000', '', []), 'ti').cols, []);
});

// ---- the table -------------------------------------------------------------------------------

test('the table: reading cells, renumbering errors after a delete, and what they say', () => {
  const ev = analyse([{ id: 1, text: 'k = 4' }]).evaluate;
  assert.equal(readCell('', ev), null);
  assert.equal(readCell(' 2,5 ', ev), 2.5);
  assert.equal(readCell('1, 5', ev), 1.5, 'a comma and a space is still a decimal comma');
  assert.equal(readCell('k/2', ev), 2);
  assert.ok(Number.isNaN(readCell('q', ev)));
  const invalid = new Map([['1:0:x', 'a'], ['1:2:y', 'b'], ['1:5:s', 'c'], ['2:2:x', 'd']]);
  assert.deepEqual([...invalidAfterDelete(invalid, 1, 2)], [['1:0:x', 'a'], ['1:4:s', 'c'], ['2:2:x', 'd']]);
  const set = newDataSet(1, '#000', '', [], { xName: 't', yName: 'h' });
  assert.equal(cellErrorText(set, { row: 2, col: 'y', text: 'oops' }, 1), "Point 3, h: 'oops' isn't a number. It is left out until fixed.");
  assert.equal(cellErrorText(set, { row: 0, col: 's', text: '-1' }, 3), "Point 1, σh: '-1' must be greater than 0 (and 2 more cells). It is left out until fixed.");
  assert.equal(moreRowsText(120), 'Show 120 more rows (120 hidden)');
  assert.equal(moreRowsText(4000), 'Show 500 more rows (4,000 hidden)');
});

// ---- the digitiser ---------------------------------------------------------------------------

test('digitiser: calibration from the markers and typed values', () => {
  const typed = { 'axes:x1:value': 0, 'axes:x2:value': 10, 'axes:y1:value': 0, 'axes:y2:value': 6, 'length:p:length': 5, 'length:o:x': 1 };
  const val = (m, k, f) => (`${m}:${k}:${f}` in typed ? typed[`${m}:${k}:${f}`] : null);
  const pos = { x1: { px: 50, py: 350 }, x2: { px: 550, py: 350 }, y1: { px: 50, py: 350 }, y2: { px: 50, py: 50 } };
  const c = calibrationOf('axes', pos, val, false, true);
  assert.deepEqual(c.refs.x2, { px: 550, py: 350, value: 10 });
  assert.equal(c.yLog, true);
  const cal = calibrate(calibrationOf('axes', pos, val, false, false));
  assert.equal(cal.ok, true);
  assert.equal(readoutText(cal, { px: 300, py: 200 }), '5, 3');
  assert.equal(selectedPointText(cal, { px: 300, py: 200 }), 'Point: x = 5, y = 3');
  assert.equal(readoutText({ ok: false }, { px: 1, py: 1 }), '');
  const len = calibrationOf('length', { o: { px: 0, py: 0 }, p: null }, val, false, false);
  assert.deepEqual(len.refs, { o: { px: 0, py: 0, x: 1, y: null }, p: null, length: 5 });
  const four = calibrationOf('four', { p1: null, p2: { px: 1, py: 2 }, p3: null, p4: null }, val, false, false);
  assert.deepEqual(four.refs.p2, { px: 1, py: 2, x: null, y: null });
});

test('digitiser: the view, zoom limits and the magnifier', () => {
  const v = fittedView(400, 300, 600, 400);
  assert.equal(v.k, fitZoom(400, 300, 600, 400));
  assert.ok(Math.abs(v.k - 0.94 * 400 / 600) < 1e-12);
  const s = toScreen(v, 300, 200);
  assert.ok(Math.abs(s.x - 200) < 1e-9 && Math.abs(s.y - 150) < 1e-9, 'the photo is centred');
  assert.deepEqual(toImage(v, s.x, s.y), { px: 300, py: 200 });
  const z = zoomViewAt(v, 100, 80, 2, v.k);
  const before = toImage(v, 100, 80);
  const after = toImage(z, 100, 80);
  assert.ok(Math.abs(before.px - after.px) < 1e-9 && Math.abs(before.py - after.py) < 1e-9, 'the point under the pointer stays');
  assert.equal(clampZoom(0.01, 1), 0.5);
  assert.equal(clampZoom(1000, 1), 64);
  assert.equal(clampZoom(1000, 0.1), 24, 'small photos can still be zoomed to 24×');
  assert.deepEqual(loupePlacement(200, 300, true, 400, 128), { left: 136, top: 116 });
  assert.deepEqual(loupePlacement(200, 300, false, 400, 128), { left: 208, top: 148 });
  assert.deepEqual(loupePlacement(390, 50, true, 400, 128), { left: 268, top: 106 }, 'below the finger near the top, inside the stage');
});

test('digitiser: what the panels say', () => {
  assert.equal(refStateText(true, true), 'Placed · tap to move');
  assert.equal(refStateText(true, false), 'Placed');
  assert.equal(refStateText(false, true), 'Tap the photo');
  assert.equal(refStateText(false, false), 'Not placed');
  assert.equal(calHintText(false, 'x2'), HINTS.x2);
  assert.equal(calHintText(false, 'p3'), HINTS.p1);
  assert.match(calHintText(true, 'x1'), /^Drag a marker/);
  assert.deepEqual(calStatusOf({ ok: false, error: 'Place x₂' }), { text: '', cls: 'dg-status is-error' });
  assert.deepEqual(calStatusOf({ ok: false, error: 'x₁ and x₂ are the same' }), { text: 'x₁ and x₂ are the same', cls: 'dg-status is-error' });
  assert.equal(calStatusOf({ ok: true, warning: 'Axes not square' }).cls, 'dg-status is-warn');
  assert.match(calStatusOf({ ok: true }).text, /^Calibrated/);
  assert.equal(doneButtonText(true, 5), 'Next');
  assert.equal(doneButtonText(false, 3), 'Add 3 points');
  assert.equal(doneButtonText(false, 1), 'Add point');
  assert.match(pointsHintText(0), /^Tap the photo/);
  assert.match(pointsHintText(2), /^Tap to add a point/);
  assert.equal(pointCountText(1), '1 point');
  assert.equal(pointCountText(2), '2 points');
  assert.equal(numText(-2.5), '−2.5');
  assert.equal(numText(NaN), '–');
});
