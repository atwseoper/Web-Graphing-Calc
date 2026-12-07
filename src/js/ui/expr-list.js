// The list of rows in the Graph tab: expressions, and (Phase 10a) notes and folders. This
// keeps the list itself: adding, deleting, moving and focusing rows, rendering them in
// order, and the row limit. Since Phase 14b each kind of row is built and rendered in its
// own module: ui/rows/expr-row.js (with ui/rows/analysis-panel.js and
// ui/rows/slider-player.js) for expressions, ui/note-folder-rows.js for notes and folders.
// They share the list's context, `list`, made here (fields listed below).
import { h, setText, setHidden } from './dom.js';
import { newRow, nextColor } from '../state/defaults.js';
import { pxPerUnitX, pxPerUnitY } from '../plot/viewport.js';
import { taylorText } from '../expr/taylor.js';
import { taylorOf, secantOf } from '../expr/calculus.js';
import { fieldValue } from '../expr/panel.js';
import { roundToPixel } from '../expr/row-fields.js';
import { cobwebSteps } from '../numerics/cobweb.js';
import {
  kindOf, insertRow as insertInto, deleteRow as deleteFrom, displayRows, nudgeRow, moveRow,
  toggleFolderHidden, folderRows, folderContentsText,
} from '../state/rows.js';
import {
  createNoteEls, renderNote, fitNote, createFolderEls, renderFolder,
} from './note-folder-rows.js';
import { createExprRowEls, renderExprRow, ERROR_DELAY } from './rows/expr-row.js';
import { createSliderPlayer } from './rows/slider-player.js';
import { createRowDrag } from './row-drag.js';
import { MAX_ROWS, rowLimitText } from '../state/limits.js';

export function createExprList({
  listEl, addBtn, addNoteBtn = null, addFolderBtn = null, limitEl = null, store, graph, secantPlayer = null, cobwebPlayer = null,
  confirm = null, onLimit = null,
}) {
  const els = new Map(); // row id -> element refs
  const lastEdit = new Map(); // row id -> timestamp
  let errorTimer = 0;
  let latest = null; // { state, analysis }

  // ---- state updates -----------------------------------------------------------------
  const updateRow = (id, patch) => store.update((s) => ({
    ...s, rows: s.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)),
  }));

  // A new row after row afterId (null: at the end), joining that row's folder (D72).
  // Returns its id, or null when the list is full (MAX_ROWS, Phase 12a): nothing is added
  // and onLimit says why.
  function insertRow(afterId, text = '', { focus = true, kind = 'expr' } = {}) {
    if (store.get().rows.length >= MAX_ROWS) {
      if (onLimit) onLimit();
      return null;
    }
    let id;
    store.update((s) => {
      id = s.nextId;
      const row = newRow(id, kind === 'expr' ? nextColor(s.rows) : '', text, kind);
      return { ...s, nextId: id + 1, rows: insertInto(s.rows, afterId, row) };
    });
    if (focus) focusRow(id);
    return id;
  }

  // Sliders for undefined names: a = 1, b = 1 … inserted after the row that needs them.
  function addSliders(afterId, names) {
    let after = afterId;
    for (const n of names) {
      after = insertRow(after, `${n} = 1`, { focus: false });
      if (after === null) return; // the list is full
    }
  }

  const rowById = (id) => store.get().rows.find((k) => k.id === id);

  function deleteRow(id, focusNeighbour = false, withRows = false) {
    const shown = displayRows(store.get().rows);
    const idx = shown.findIndex((r) => r.id === id);
    const neighbour = shown[idx - 1] || shown[idx + 1];
    store.update((s) => {
      const left = deleteFrom(s.rows, id, { withRows });
      if (left === s.rows) return s; // already gone
      if (left.length) return { ...s, rows: left };
      const fresh = newRow(s.nextId, nextColor([]));
      return { ...s, nextId: s.nextId + 1, rows: [fresh] };
    });
    if (focusNeighbour && neighbour) focusRow(neighbour.id, true);
  }

  // A folder's × (D74): a folder with rows in it asks whether to keep them (they move out
  // of the folder, as before) or delete them too. Either way it's one undo step.
  async function deleteFolder(id) {
    const rows = store.get().rows;
    const folder = rows.find((r) => r.id === id);
    if (!folder) return;
    const count = folderRows(rows, id).length;
    if (!count || !confirm) {
      deleteRow(id);
      return;
    }
    const name = folder.text.trim();
    const [it, they] = count === 1 ? ['it', 'it moves'] : ['them', 'they move'];
    const answer = await confirm({
      title: name ? `Delete folder “${name}”?` : 'Delete this folder?',
      text: `It has ${folderContentsText(rows, id, ' and ')}.`,
      note: `If you keep ${it}, ${they} out of the folder. You can undo either choice.`,
      actions: [
        { label: 'Cancel', value: 'cancel' },
        { label: `Keep ${it}`, value: 'keep', kind: 'primary' },
        { label: `Delete ${it} too`, value: 'delete', kind: 'danger' },
      ],
    });
    // The rows as they are now: deleteRow does nothing if the folder went while asking.
    if (answer === 'keep' || answer === 'delete') deleteRow(id, false, answer === 'delete');
  }

  function focusRow(id, atEnd = false) {
    const e = els.get(id);
    if (!e || e.li.hidden) return;
    e.input.focus();
    if (atEnd) {
      const n = e.input.value.length;
      e.input.setSelectionRange(n, n);
    }
    e.li.scrollIntoView({ block: 'nearest' });
  }

  // The add buttons (D72): Expression, Note and Folder, each added at the end of the list.
  // An empty row already at the end is used rather than adding another.
  const addAtEnd = (kind) => {
    const rows = store.get().rows;
    const last = rows[rows.length - 1];
    if (last && kindOf(last) === kind && !last.text.trim() && !last.folder && kind !== 'folder') focusRow(last.id);
    else insertRow(null, '', { kind });
  };
  addBtn.addEventListener('click', () => addAtEnd('expr'));
  if (addNoteBtn) addNoteBtn.addEventListener('click', () => addAtEnd('note'));
  if (addFolderBtn) addFolderBtn.addEventListener('click', () => addAtEnd('folder'));

  // Moving the focus to the row above or below (as shown), and moving a row (Alt+↑ / ↓).
  function nav(id, delta) {
    const shown = displayRows(store.get().rows);
    const next = shown[shown.findIndex((r) => r.id === id) + delta];
    if (!next) return false;
    focusRow(next.id, true);
    return true;
  }
  function nudge(id, delta) {
    const e = els.get(id);
    const caret = e && document.activeElement === e.input ? [e.input.selectionStart, e.input.selectionEnd] : null;
    store.update((s) => {
      const rows = nudgeRow(s.rows, id, delta);
      return rows === s.rows ? s : { ...s, rows };
    });
    // Reordering the list's elements can take the focus away: put it back.
    if (caret && document.activeElement !== e.input) {
      e.input.focus();
      e.input.setSelectionRange(caret[0], caret[1]);
    }
    if (e) e.li.scrollIntoView({ block: 'nearest' });
  }
  const removeEmpty = (id) => {
    if (store.get().rows.length <= 1) return false;
    deleteRow(id, true);
    return true;
  };
  const rowCtx = {
    updateRow,
    rowById,
    nav,
    nudge,
    removeEmpty,
    remove: (id) => deleteRow(id),
    removeFolder: (id) => deleteFolder(id),
    insertAfter: (id) => insertRow(id),
    toggleHidden: (id) => store.update((s) => {
      const rows = toggleFolderHidden(s.rows, id);
      return rows === s.rows ? s : { ...s, rows };
    }),
  };

  // Dragging rows by their left-hand column.
  createRowDrag({
    listEl,
    getRows: () => store.get().rows,
    onMove: (id, slot) => store.update((s) => {
      const rows = moveRow(s.rows, id, slot);
      return rows === s.rows ? s : { ...s, rows };
    }),
  });

  // Notes fit their height to their text, which can only be measured on screen (fitNote).
  // Fit them again when the list's width changes, which includes the Graph tab being shown
  // again (its width goes from 0 back to the panel's) and the phone being turned. The width
  // is watched on an empty element above the list, not on the list itself: the list's height
  // changes as notes are fitted, and changing a watched element's size from inside its
  // ResizeObserver makes the browser report a "ResizeObserver loop" error.
  const widthProbe = h('div', { class: 'list-width-probe', 'aria-hidden': 'true' });
  listEl.before(widthProbe);
  let listWidth = -1;
  new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width;
    if (width === listWidth) return;
    listWidth = width;
    if (width) for (const e of els.values()) if (e.kind === 'note') fitNote(e);
  }).observe(widthProbe);

  // ---- the context the row modules share -------------------------------------------------
  const list = {
    store, graph, secantPlayer, cobwebPlayer, els, lastEdit,
    taylorOpen: new Set(), // row ids whose Taylor coefficient table is open
    listOpen: new Set(), // row ids whose whole list is shown (Phase 9a)
    latest: null, // { state, analysis } last rendered
    armedRow: null, // row waiting for a tap on the graph (solution curves)
    updateRow, rowById, insertRow, deleteRow, nudge, nav, addSliders, scheduleErrorRefresh,
    rerender: () => refresh(),
    playCobweb, playSecant, addTaylorRow, roundForScreen,
  };
  list.sliders = createSliderPlayer({ els, rowById, updateRow });
  const stopPlaying = (id) => list.sliders.stop(id);
  if (graph) {
    graph.onArmChange((on) => {
      if (!on) list.armedRow = null;
      refresh();
    });
  }

  // From ROWS_WARN_FROM rows a note under the list says how many are left; at MAX_ROWS the
  // add buttons are disabled and the note says why (D68, Phase 12a).
  function renderLimit(count) {
    const text = rowLimitText(count);
    const full = count >= MAX_ROWS;
    for (const b of [addBtn, addNoteBtn, addFolderBtn]) {
      if (!b) continue;
      b.disabled = full;
      if (limitEl && full) b.setAttribute('aria-describedby', limitEl.id);
      else b.removeAttribute('aria-describedby');
    }
    if (!limitEl) return;
    setHidden(limitEl, !text);
    setText(limitEl, text);
    limitEl.classList.toggle('is-full', full);
  }

  function scheduleErrorRefresh(delay = ERROR_DELAY + 50) {
    clearTimeout(errorTimer);
    errorTimer = setTimeout(() => latest && render(latest.state, latest.analysis), delay);
  }

  // ---- render ---------------------------------------------------------------------------
  function render(state, analysis) {
    latest = { state, analysis };
    list.latest = latest;
    renderLimit(state.rows.length);
    const ids = new Set(state.rows.map((r) => r.id));
    for (const [id, e] of els) {
      if (!ids.has(id)) {
        e.li.remove();
        stopPlaying(id);
        if (secantPlayer) secantPlayer.stop(id);
        if (cobwebPlayer) cobwebPlayer.stop(id);
        els.delete(id);
        lastEdit.delete(id);
      }
    }
    const collapsed = new Set(state.rows.filter((r) => kindOf(r) === 'folder' && r.collapsed).map((r) => r.id));
    state.rows.forEach((row, i) => {
      const kind = kindOf(row);
      let e = els.get(row.id);
      if (e && e.kind !== kind) { // e.g. " typed in an empty row made it a note
        e.li.remove();
        stopPlaying(row.id);
        e = null;
      }
      if (!e) {
        e = kind === 'note' ? createNoteEls(row, rowCtx) : kind === 'folder' ? createFolderEls(row, rowCtx) : createExprRowEls(list, row);
        els.set(row.id, e);
      }
      if (listEl.children[i] !== e.li) listEl.insertBefore(e.li, listEl.children[i] || null);
      e.li.classList.toggle('in-folder', !!row.folder);
      setHidden(e.li, collapsed.has(row.folder));
      if (e.li.hidden) return; // rows in a closed folder aren't drawn in the list
      if (kind === 'note') renderNote(e, row);
      else if (kind === 'folder') renderFolder(e, row, state.rows);
      else renderExprRow(list, e, row, analysis.rows[i], i, analysis);
    });
  }

  function playCobweb(id) {
    if (!cobwebPlayer || !latest) return;
    const row = rowById(id);
    if (!row) return;
    const steps = cobwebSteps(fieldValue(latest.analysis, row.cobwebN));
    if (steps.error) return;
    cobwebPlayer.toggle(id, steps.steps);
  }

  function playSecant(id) {
    const i = latest && secantPlayer ? latest.state.rows.findIndex((k) => k.id === id) : -1;
    if (i < 0) return;
    const row = latest.state.rows[i];
    const sc = secantOf(row, latest.analysis.rows[i], latest.analysis);
    if (!sc || sc.error) return;
    secantPlayer.toggle(id, sc.h);
  }

  function addTaylorRow(id) {
    const i = latest ? latest.state.rows.findIndex((k) => k.id === id) : -1;
    const row = i >= 0 ? latest.state.rows[i] : null;
    const r = i >= 0 ? latest.analysis.rows[i] : null;
    const tp = r ? taylorOf(row, r, latest.analysis) : null;
    if (!tp || !tp.res || !tp.res.ok) return;
    insertRow(id, taylorText(tp.res.coeffs, tp.x0, { exact: tp.res.exact, x0Exact: tp.res.x0Exact }), { focus: false });
  }

  // A tapped coordinate, rounded to about a pixel.
  function roundForScreen(v, axis) {
    const vp = graph && graph.viewport ? graph.viewport() : null;
    const scale = vp ? (axis === 'x' ? pxPerUnitX(vp, v) : pxPerUnitY(vp, v)) : 40;
    return roundToPixel(v, scale);
  }

  // Re-render with the latest state, e.g. after the graph view moved (points in view).
  function refresh() {
    if (latest) render(latest.state, latest.analysis);
  }

  return { render, refresh, insertRow, focusRow, stopPlaying };
}
