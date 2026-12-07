// The editable table of a data set's points (moved out of ui/data-panel.js in Phase 14b):
// typing values or expressions into cells, Enter to move down (adding a point at the end),
// leaving points out of fits, deleting them, the σy column, the decimal mark, showing more
// rows, and exporting. A cell that isn't a number keeps its text and says so after a pause.
// The text is worked out in data/panel-text.js.
//
// dp: the Data tab's shared context (see ui/data-panel.js): getAnalysis, latest,
// activeSet, updateSet, rerender.
import { h, setText, setHidden } from '../dom.js';
import { MAX_POINTS } from '../../data/csv.js';
import { formatCell } from '../../data/number.js';
import { blankPoint, toCsv } from '../../data/table.js';
import {
  readCell, invalidAfterDelete, cellErrorText, moreRowsText, PAGE_ROWS,
} from '../../data/panel-text.js';
import {
  downloadText, copyText, flashLabel, fileNameFor,
} from '../export.js';

const ERROR_DELAY = 900;
const CELL_ATTRS = {
  type: 'text', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'data-keypad': '',
};

export function createTableView(dp) {
  const { updateSet } = dp;
  const current = () => dp.latest && dp.activeSet(dp.latest);
  const shown = new Map(); // set id -> rows shown in the table
  const invalid = new Map(); // `${setId}:${row}:${col}` -> text that isn't a number
  let tableKey = '';
  let errorTimer = 0;

  const typedAt = new WeakMap(); // cell input -> time of the last keystroke
  const thead = h('thead');
  const tbody = h('tbody');
  const table = h('table', { class: 'data-table' }, thead, tbody);
  table.addEventListener('input', (e) => typedAt.set(e.target, Date.now()), true);
  table.addEventListener('input', onCellInput);
  table.addEventListener('keydown', onCellKey);
  table.addEventListener('keypad-enter', (e) => moveDown(e.target));
  table.addEventListener('focusout', (e) => {
    if (e.target.matches('.cell-input')) setTimeout(() => dp.rerender(), 0);
  });
  table.addEventListener('click', onTableClick);
  const moreBtn = h('button', { type: 'button', class: 'text-btn', onClick: () => showMore() });
  const addPointBtn = h('button', { type: 'button', class: 'text-btn', onClick: () => addPoint() }, '+ Add point');
  const sigmaBtn = h('button', { type: 'button', class: 'chip', 'aria-pressed': 'false', onClick: () => toggleSigma() }, 'σy error column');
  const decBtns = {};
  const decimalSeg = h('div', { class: 'segmented mini-seg', role: 'radiogroup', 'aria-label': 'Decimal separator in the table' },
    ...[['point', '1.5'], ['comma', '1,5']].map(([v, label]) => {
      decBtns[v] = h('button', {
        type: 'button', role: 'radio', 'aria-checked': 'false',
        onClick: () => {
          const set = current();
          if (set) updateSet(set.id, (s) => ({ ...s, decimal: v }));
        },
      }, label);
      return decBtns[v];
    }));
  const tableStatus = h('p', { class: 'expr-status is-error cell-error', hidden: true, 'aria-live': 'polite' });
  // Export: a CSV file, or tab-separated cells for pasting into a spreadsheet.
  const downloadBtn = h('button', { type: 'button', class: 'text-btn', onClick: () => {
    const set = current();
    if (set) downloadText(fileNameFor(set.name), `﻿${toCsv(set)}`);
  } }, 'Download CSV');
  const copyBtn = h('button', { type: 'button', class: 'text-btn' }, 'Copy table');
  copyBtn.addEventListener('click', async () => {
    const set = current();
    if (!set) return;
    flashLabel(copyBtn, (await copyText(toCsv(set, { sep: '\t' }))) ? 'Copied' : 'Copy failed');
  });
  const tableFoot = h('div', { class: 'table-foot' }, addPointBtn, moreBtn, h('span', { class: 'bar-spacer' }), sigmaBtn, decimalSeg);
  const exportRow = h('div', { class: 'table-foot export-row' }, h('span', { class: 'an-label' }, 'Export:'), downloadBtn, copyBtn);
  const tableBox = h('section', { class: 'data-table-box', 'aria-label': 'Data table' },
    h('div', { class: 'table-scroll' }, table), tableStatus, tableFoot, exportRow);

  // ---- editing -------------------------------------------------------------------------------
  function cellOf(el) {
    const tr = el.closest('tr[data-row]');
    return tr ? { row: Number(tr.dataset.row), col: el.dataset.col } : null;
  }

  function onCellInput(e) {
    const el = e.target;
    if (!el.matches('.cell-input')) return;
    const set = current();
    const at = cellOf(el);
    if (!set || !at) return;
    const key = `${set.id}:${at.row}:${at.col}`;
    let v = readCell(el.value, (t) => dp.getAnalysis().evaluate(t));
    if (at.col === 's' && v !== null && !Number.isNaN(v) && !(v > 0)) v = NaN;
    el.classList.remove('is-invalid');
    clearTimeout(errorTimer);
    if (Number.isNaN(v)) {
      invalid.set(key, el.value);
      errorTimer = setTimeout(() => dp.rerender(), ERROR_DELAY);
      v = null;
    } else {
      invalid.delete(key);
    }
    updateSet(set.id, (s) => {
      const points = s.points.slice();
      points[at.row] = { ...points[at.row], [at.col]: v };
      return { ...s, points };
    });
  }

  function onCellKey(e) {
    if (e.key === 'Enter' && e.target.matches('.cell-input')) {
      e.preventDefault();
      moveDown(e.target);
    }
  }

  // Enter: the same column in the next row (adding a row at the end).
  function moveDown(el) {
    const set = current();
    const at = cellOf(el);
    if (!set || !at) return;
    const focusNext = () => {
      const next = tbody.querySelector(`tr[data-row="${at.row + 1}"] .cell-input[data-col="${at.col}"]`);
      if (next) next.focus();
    };
    if (at.row + 1 >= set.points.length) {
      addPoint(at.col);
      return;
    }
    if (at.row + 1 >= (shown.get(set.id) || PAGE_ROWS)) {
      shown.set(set.id, at.row + 1 + PAGE_ROWS);
      dp.rerender();
    }
    focusNext();
  }

  function addPoint(col = 'x') {
    const set = current();
    if (!set) return;
    if (set.points.length >= MAX_POINTS) return;
    const row = set.points.length;
    if (row >= (shown.get(set.id) || PAGE_ROWS)) shown.set(set.id, row + 1);
    updateSet(set.id, (s) => ({ ...s, points: [...s.points, blankPoint()] }));
    requestAnimationFrame(() => {
      const el = tbody.querySelector(`tr[data-row="${row}"] .cell-input[data-col="${col}"]`);
      if (el) el.focus();
    });
  }

  function onTableClick(e) {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const set = current();
    const at = cellOf(btn);
    if (!set || !at) return;
    if (btn.dataset.act === 'toggle') {
      updateSet(set.id, (s) => {
        const points = s.points.slice();
        points[at.row] = { ...points[at.row], off: !points[at.row].off };
        return { ...s, points };
      });
    } else if (btn.dataset.act === 'delete') {
      // Invalid-cell notes below this row move up by one.
      const moved = invalidAfterDelete(invalid, set.id, at.row);
      invalid.clear();
      for (const [k, v] of moved) invalid.set(k, v);
      updateSet(set.id, (s) => ({ ...s, points: s.points.filter((_, i) => i !== at.row) }));
    }
  }

  function showMore() {
    const set = current();
    if (!set) return;
    shown.set(set.id, (shown.get(set.id) || PAGE_ROWS) + 5 * PAGE_ROWS);
    dp.rerender();
  }

  function toggleSigma() {
    const set = current();
    if (set) updateSet(set.id, (s) => ({ ...s, hasSigma: !s.hasSigma }));
  }

  // A data set was deleted: forget what the table remembers about it.
  function forgetSet(id) {
    shown.delete(id);
    for (const k of [...invalid.keys()]) if (k.startsWith(`${id}:`)) invalid.delete(k);
  }

  function focusFirstCell() {
    const first = tbody.querySelector('.cell-input');
    if (first) first.focus();
  }

  // ---- rendering ---------------------------------------------------------------------------
  function render(set) {
    sigmaBtn.setAttribute('aria-pressed', String(set.hasSigma));
    for (const [v, b] of Object.entries(decBtns)) b.setAttribute('aria-checked', String(set.decimal === v));
  }

  function renderTable(set) {
    const limit = Math.min(set.points.length, shown.get(set.id) || PAGE_ROWS);
    const key = `${set.id}|${set.points.length}|${limit}|${set.hasSigma}`;
    const focused = table.contains(document.activeElement) ? document.activeElement : null;
    if (key !== tableKey) {
      tableKey = key;
      const cols = [['x', set.xName], ['y', set.yName]];
      if (set.hasSigma) cols.push(['s', 'σ']);
      thead.replaceChildren(h('tr', {},
        h('th', { class: 'col-use' }, h('span', { class: 'sr-only' }, 'Use')),
        ...cols.map(([c]) => h('th', { dataset: { col: c } })),
        h('th', { class: 'col-del' }, h('span', { class: 'sr-only' }, 'Delete'))));
      const rows = [];
      for (let i = 0; i < limit; i++) {
        rows.push(h('tr', { dataset: { row: String(i) } },
          h('td', { class: 'col-use' }, h('button', { type: 'button', class: 'use-btn', dataset: { act: 'toggle' }, 'aria-label': `Use point ${i + 1} in fits` })),
          ...cols.map(([c]) => h('td', {}, h('input', { class: 'cell-input', ...CELL_ATTRS, dataset: { col: c }, 'aria-label': `${c === 's' ? 'σy' : c} of point ${i + 1}` }))),
          h('td', { class: 'col-del' }, h('button', { type: 'button', class: 'row-btn', dataset: { act: 'delete' }, 'aria-label': `Delete point ${i + 1}` }, '×'))));
      }
      tbody.replaceChildren(...rows);
      if (focused && focused.matches('.cell-input')) {
        // Keep focus on the same cell after the rows were rebuilt.
        const at = focused.dataset.col;
        const row = focused.closest('tr') && focused.closest('tr').dataset.row;
        const again = row && tbody.querySelector(`tr[data-row="${row}"] .cell-input[data-col="${at}"]`);
        if (again && again !== focused) {
          again.value = focused.value;
          again.focus();
        }
      }
    }
    for (const th of thead.querySelectorAll('th[data-col]')) {
      const c = th.dataset.col;
      setText(th, c === 'x' ? set.xName : c === 'y' ? set.yName : `± σ`);
      th.title = c === 's' ? `Uncertainty (standard error) of ${set.yName}` : '';
    }

    // The cell being typed in doesn't show an error until there's a pause (D12).
    const now = document.activeElement;
    let typingKey = '';
    if (now && now.matches && now.matches('.cell-input') && Date.now() - (typedAt.get(now) || 0) < ERROR_DELAY) {
      const at = cellOf(now);
      if (at) typingKey = `${set.id}:${at.row}:${at.col}`;
    }
    let bad = 0;
    let firstBad = null;
    for (const [k, text] of invalid) {
      const [sid, r, c] = k.split(':');
      if (Number(sid) !== set.id) continue;
      if (Number(r) >= set.points.length) {
        invalid.delete(k);
        continue;
      }
      if (k === typingKey) continue;
      bad++;
      if (!firstBad) firstBad = { row: Number(r), col: c, text };
    }
    for (const tr of tbody.children) {
      const i = Number(tr.dataset.row);
      const p = set.points[i];
      if (!p) continue;
      tr.classList.toggle('is-off', p.off);
      tr.querySelector('.use-btn').setAttribute('aria-pressed', String(!p.off));
      for (const input of tr.querySelectorAll('.cell-input')) {
        const c = input.dataset.col;
        const k = `${set.id}:${i}:${c}`;
        const pending = invalid.get(k);
        input.classList.toggle('is-invalid', pending !== undefined && k !== typingKey);
        if (input === now) continue; // never rewrite what is being typed
        const text = pending !== undefined ? pending : formatCell(p[c], set.decimal);
        if (input.value !== text) input.value = text;
      }
    }
    if (firstBad) setText(tableStatus, cellErrorText(set, firstBad, bad));
    setHidden(tableStatus, !firstBad);
    const more = set.points.length - limit;
    setHidden(moreBtn, more <= 0);
    if (more > 0) setText(moreBtn, moreRowsText(more));
    addPointBtn.disabled = set.points.length >= MAX_POINTS;
  }

  return {
    tableBox, render, renderTable, forgetSet, focusFirstCell,
  };
}
