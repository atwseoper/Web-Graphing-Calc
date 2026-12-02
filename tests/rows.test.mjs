import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newRow, defaultState, nextColor, PALETTE } from '../src/js/state/defaults.js';
import {
  normalizeRows, displayRows, moveRow, nudgeRow, dropTarget, slotOf, slotRows, insertRow, deleteRow,
  folderVisibility, toggleFolderHidden, sameForAnalysis, noteFromTyping, blockIds, MAX_NOTE, MAX_FOLDER_NAME,
  folderContentsText,
} from '../src/js/state/rows.js';
import { serialize, deserialize } from '../src/js/state/persist.js';
import { projectSummary, shiftProjectPositions, openProject, projectJson } from '../src/js/state/share.js';
import { analyse } from '../src/js/expr/model.js';
import { createHistory } from '../src/js/state/history.js';

const expr = (id, text = '', folder = 0) => ({ ...newRow(id, PALETTE[0], text), folder });
const note = (id, text = '', folder = 0) => ({ ...newRow(id, '', text, 'note'), folder });
const folder = (id, name = '', collapsed = false) => ({ ...newRow(id, '', name, 'folder'), collapsed });
const ids = (rows) => rows.map((r) => r.id);
const parents = (rows) => rows.map((r) => r.folder);

// 1 a, 2 F(open) [3, 4], 5 b, 6 G(collapsed) [7]
function sample() {
  return [expr(1, 'a = 1'), folder(2, 'F'), expr(3, 'y = x', 2), note(4, 'hi', 2), expr(5, 'y = 2x'), folder(6, 'G', true), expr(7, 'y = 3', 6)];
}

test('normalizeRows keeps a valid list as it is', () => {
  const rows = sample();
  assert.equal(normalizeRows(rows), rows);
});

test('normalizeRows moves folder rows after their folder and drops bad folder references', () => {
  const rows = [expr(3, '', 2), expr(1), folder(2), expr(4, '', 99), { ...folder(5), folder: 2 }, expr(6, '', 1)];
  const out = normalizeRows(rows);
  assert.deepEqual(ids(out), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(parents(out), [0, 0, 2, 0, 0, 0]);
});

test('displayRows leaves out the rows of collapsed folders', () => {
  assert.deepEqual(ids(displayRows(sample())), [1, 2, 3, 4, 5, 6]);
});

test('blockIds: a folder moves with its rows', () => {
  assert.deepEqual(blockIds(sample(), 2), [2, 3, 4]);
  assert.deepEqual(blockIds(sample(), 6), [6, 7]);
  assert.deepEqual(blockIds(sample(), 3), [3]);
});

test('slots count the visible rows other than the moving block', () => {
  const rows = sample();
  assert.deepEqual(ids(slotRows(rows, 2)), [1, 5, 6]);
  assert.equal(slotOf(rows, 1), 0);
  assert.equal(slotOf(rows, 3), 2);
  assert.equal(slotOf(rows, 5), 4);
  assert.equal(slotOf(rows, 6), 5);
});

test('moving a row to the top, the end, and into and out of folders', () => {
  const rows = sample();
  let out = moveRow(rows, 5, 0);
  assert.deepEqual(ids(out), [5, 1, 2, 3, 4, 6, 7]);
  assert.equal(out[0].folder, 0);
  // Under an open folder's name: first in the folder.
  out = moveRow(rows, 1, 1);
  assert.deepEqual(ids(out), [2, 1, 3, 4, 5, 6, 7]);
  assert.equal(out[1].folder, 2);
  // Just after the last row of an open folder: joins it.
  out = moveRow(rows, 1, 3);
  assert.deepEqual(ids(out), [2, 3, 4, 1, 5, 6, 7]);
  assert.equal(out[3].folder, 2);
  // …but the row already there, dropped where it was, stays outside.
  assert.equal(moveRow(rows, 5, 4), rows);
  // Under a collapsed folder: after it and its rows, outside it.
  out = moveRow(rows, 1, 5);
  assert.deepEqual(ids(out), [2, 3, 4, 5, 6, 7, 1]);
  assert.equal(out[6].folder, 0);
  // A folder's row to the top: leaves the folder.
  out = moveRow(rows, 4, 0);
  assert.deepEqual(ids(out), [4, 1, 2, 3, 5, 6, 7]);
  assert.equal(out[0].folder, 0);
});

test('a folder moves with its rows and never goes into another folder', () => {
  const rows = sample();
  let out = moveRow(rows, 6, 0);
  assert.deepEqual(ids(out), [6, 7, 1, 2, 3, 4, 5]);
  assert.deepEqual(parents(out), [0, 6, 0, 0, 2, 2, 0]);
  // Dropped among F's rows: goes after F's rows.
  out = moveRow(rows, 6, 3);
  assert.deepEqual(ids(out), [1, 2, 3, 4, 6, 7, 5]);
  assert.deepEqual(parents(out), [0, 0, 2, 2, 0, 6, 0]);
  out = moveRow(rows, 2, 3); // to the end
  assert.deepEqual(ids(out), [1, 5, 6, 7, 2, 3, 4]);
});

test('moving a row to where it already is returns the same array', () => {
  const rows = sample();
  for (const id of [1, 2, 3, 4, 5, 6]) assert.equal(moveRow(rows, id, slotOf(rows, id)), rows, `row ${id}`);
  assert.equal(moveRow(rows, 99, 0), rows);
});

test('dropTarget says which folder a drop joins, for the indicator', () => {
  const rows = sample();
  assert.deepEqual(dropTarget(rows, 5, 2), { after: 2, folder: 2 });
  assert.deepEqual(dropTarget(rows, 5, 0), { after: null, folder: 0 });
  assert.deepEqual(dropTarget(rows, 2, 3), { after: 7, folder: 0 });
});

test('nudgeRow moves one place in the list as shown', () => {
  const rows = sample();
  let out = nudgeRow(rows, 1, 1);
  assert.deepEqual(ids(out), [2, 1, 3, 4, 5, 6, 7]);
  assert.equal(out[1].folder, 2);
  out = nudgeRow(out, 1, -1);
  assert.deepEqual(ids(out), ids(rows));
  assert.equal(out[0].folder, 0);
  assert.equal(nudgeRow(rows, 1, -1), rows);
  assert.equal(nudgeRow(rows, 6, 1), rows);
  // Down past a whole folder, as one step.
  out = nudgeRow(rows, 5, 1);
  assert.deepEqual(ids(out), [1, 2, 3, 4, 6, 7, 5]);
});

test('insertRow joins the folder of the row before it', () => {
  const rows = sample();
  let out = insertRow(rows, 3, expr(10));
  assert.deepEqual(ids(out), [1, 2, 3, 10, 4, 5, 6, 7]);
  assert.equal(out[3].folder, 2);
  out = insertRow(rows, 6, expr(10)); // after a collapsed folder's name: first in it, and it opens
  assert.deepEqual(ids(out), [1, 2, 3, 4, 5, 6, 10, 7]);
  assert.equal(out[6].folder, 6);
  assert.equal(out[5].collapsed, false);
  out = insertRow(rows, null, folder(10));
  assert.deepEqual(ids(out), [1, 2, 3, 4, 5, 6, 7, 10]);
  out = insertRow(rows, 3, folder(10)); // a folder can't go in a folder
  assert.deepEqual(ids(out), [1, 2, 3, 4, 10, 5, 6, 7]);
  assert.equal(out[4].folder, 0);
});

test('deleting a folder keeps its rows, outside any folder', () => {
  const out = deleteRow(sample(), 2);
  assert.deepEqual(ids(out), [1, 3, 4, 5, 6, 7]);
  assert.deepEqual(parents(out), [0, 0, 0, 0, 0, 6]);
  assert.deepEqual(ids(deleteRow(sample(), 3)), [1, 2, 4, 5, 6, 7]);
});

test('deleting a folder with its rows (D74) takes only that folder and its rows', () => {
  const rows = sample();
  const out = deleteRow(rows, 2, { withRows: true });
  assert.deepEqual(ids(out), [1, 5, 6, 7]);
  assert.deepEqual(parents(out), [0, 0, 0, 6]);
  assert.deepEqual(ids(deleteRow(rows, 6, { withRows: true })), [1, 2, 3, 4, 5]); // collapsed: its rows go too
  assert.deepEqual(ids(deleteRow(rows, 3, { withRows: true })), [1, 2, 4, 5, 6, 7]); // not a folder: just the row
  assert.equal(deleteRow(rows, 99, { withRows: true }), rows); // gone already (e.g. undone while asking)
  assert.deepEqual(ids(rows), [1, 2, 3, 4, 5, 6, 7]); // the input is left as it was
});

test("a folder's contents as text, for its summary and the delete dialog", () => {
  const rows = [...sample(), folder(8, 'Empty'), folder(9, 'N'), note(10, 'a', 9), note(11, 'b', 9)];
  assert.equal(folderContentsText(rows, 2), '1 row, 1 note');
  assert.equal(folderContentsText(rows, 2, ' and '), '1 row and 1 note');
  assert.equal(folderContentsText(rows, 6, ' and '), '1 row');
  assert.equal(folderContentsText(rows, 9, ' and '), '2 notes');
  assert.equal(folderContentsText(rows, 8), '');
  const many = [folder(1, 'F'), expr(2, 'a', 1), expr(3, 'b', 1), expr(4, 'c', 1), note(5, 'n', 1)];
  assert.equal(folderContentsText(many, 1, ' and '), '3 rows and 1 note');
});

test('deleting a folder with its rows is one undo step', () => {
  const h = createHistory();
  const s0 = { ...defaultState(), rows: sample() };
  const s1 = { ...s0, rows: deleteRow(s0.rows, 2, { withRows: true }) };
  h.record(s0, s1, 0);
  assert.equal(h.undo(s1).rows, s0.rows);
});

test("a folder's eye hides everything in it, or shows everything", () => {
  let rows = sample();
  assert.equal(folderVisibility(rows, 2), 'shown');
  rows = toggleFolderHidden(rows, 2);
  assert.equal(rows[2].hidden, true);
  assert.equal(rows[3].hidden, false, 'notes are left alone');
  assert.equal(folderVisibility(rows, 2), 'hidden');
  rows = rows.map((r) => (r.id === 3 ? r : r));
  rows = toggleFolderHidden(rows, 2);
  assert.equal(rows[2].hidden, false);
  const some = [folder(1), expr(2, 'y = x', 1), { ...expr(3, 'y = 1', 1), hidden: true }];
  assert.equal(folderVisibility(some, 1), 'some');
  assert.deepEqual(toggleFolderHidden(some, 1).map((r) => r.hidden), [false, true, true]);
  assert.equal(folderVisibility([folder(1), note(2, 'x', 1)], 1), 'none');
});

test('sameForAnalysis ignores changes to notes and folders only', () => {
  const rows = sample();
  const typed = rows.map((r) => (r.id === 4 ? { ...r, text: 'hello' } : r));
  const collapsed = rows.map((r) => (r.id === 2 ? { ...r, collapsed: true } : r));
  const edited = rows.map((r) => (r.id === 3 ? { ...r, text: 'y = x^2' } : r));
  assert.equal(sameForAnalysis(rows, typed), true);
  assert.equal(sameForAnalysis(rows, collapsed), true);
  assert.equal(sameForAnalysis(rows, edited), false);
  assert.equal(sameForAnalysis(rows, moveRow(rows, 5, 0)), false);
});

test('typing " at the start of an empty row makes a note', () => {
  assert.equal(noteFromTyping('', '"'), '');
  assert.equal(noteFromTyping('', '"Step 1'), 'Step 1');
  assert.equal(noteFromTyping('y', 'y"'), null);
  assert.equal(noteFromTyping('', 'y'), null);
  assert.equal(noteFromTyping('', `"${'x'.repeat(600)}`).length, MAX_NOTE);
});

test('notes and folders are saved and opened with their own fields', () => {
  const s = defaultState();
  s.rows = sample();
  s.nextId = 8;
  const json = serialize(s);
  const saved = JSON.parse(json).rows;
  assert.deepEqual(saved[1], {
    id: 2, kind: 'folder', text: 'F', collapsed: false,
  });
  assert.deepEqual(saved[3], {
    id: 4, kind: 'note', text: 'hi', folder: 2,
  });
  assert.equal(saved[0].kind, undefined, 'expression rows stay as before');
  assert.equal(saved[0].folder, undefined);
  assert.equal(saved[2].folder, 2);
  assert.deepEqual(deserialize(json), s);
});

test('opening caps note and folder text and repairs folder structure', () => {
  const s = defaultState();
  const json = JSON.stringify({
    version: 1,
    nextId: 9,
    rows: [
      { id: 1, kind: 'note', text: 'n'.repeat(900) },
      { id: 2, kind: 'folder', text: 'f'.repeat(90), collapsed: 'yes' },
      { id: 3, text: 'y = x', folder: 2 },
      { id: 4, kind: 'banana', text: 'y = 2' },
      { id: 5, text: 'y = 3', folder: 1 },
    ],
    settings: s.settings,
  });
  const back = deserialize(json);
  assert.equal(back.rows[0].text.length, MAX_NOTE);
  assert.equal(back.rows[1].text.length, MAX_FOLDER_NAME);
  assert.equal(back.rows[1].collapsed, false);
  assert.equal(back.rows[2].folder, 2);
  assert.equal(back.rows[3].kind, 'expr');
  assert.equal(back.rows[4].folder, 0, 'a note is not a folder');
});

test('rows saved before Phase 10 open as expressions outside folders', () => {
  const back = deserialize(JSON.stringify({ version: 1, nextId: 3, rows: [{ id: 1, text: 'y = x', color: '#2f6fed' }] }));
  assert.equal(back.rows[0].kind, 'expr');
  assert.equal(back.rows[0].folder, 0);
});

test('notes and folders are never evaluated', () => {
  const rows = [note(1, 'y = 1/0 is undefined'), folder(2, 'a = 5'), expr(3, 'y = a', 2)];
  const a = analyse(rows, {});
  assert.equal(a.rows[0].kind, 'empty');
  assert.equal(a.rows[1].kind, 'empty');
  assert.equal(a.rows[2].kind, 'error', "a folder's name doesn't define anything");
});

test('notes and folders have no colour and do not use up palette colours', () => {
  const rows = [note(1, 'x'), folder(2), expr(3)];
  assert.equal(nextColor(rows), PALETTE[1]);
});

test('the shared-link summary counts notes and folders without quoting them', () => {
  const s = defaultState();
  s.rows = sample();
  const summary = projectSummary(s);
  assert.equal(summary, '3 graphs, 1 other row, 1 note and 2 folders');
  assert.doesNotMatch(summary, /hi|\bF\b|\bG\b/);
});

test('list positions in notes are not converted', () => {
  const s = defaultState();
  s.rows = [note(1, 'L[1] is the first'), expr(2, 'y = L[1]')];
  const { state, count } = shiftProjectPositions(s, -1);
  assert.equal(state.rows[0].text, 'L[1] is the first');
  assert.equal(state.rows[1].text, 'y = L[0]');
  assert.equal(count, 1);
});

test('a project file with notes and folders opens with them', () => {
  const s = defaultState();
  s.rows = sample();
  s.nextId = 8;
  const r = openProject(defaultState(), projectJson(s));
  assert.deepEqual(r.state.rows, s.rows);
});

test('moving a row and hiding a folder are each one undo step', () => {
  const h = createHistory();
  const s0 = { ...defaultState(), rows: sample() };
  const s1 = { ...s0, rows: moveRow(s0.rows, 5, 0) };
  const s2 = { ...s1, rows: toggleFolderHidden(s1.rows, 2) };
  h.record(s0, s1, 0);
  h.record(s1, s2, 10);
  assert.equal(h.undo(s2).rows, s1.rows);
  assert.equal(h.undo(s1).rows, s0.rows);
});
