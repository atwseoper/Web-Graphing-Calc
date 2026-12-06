// The list of rows in the Graph tab: expressions, and (Phase 10a) notes and folders.
import { h, setText, setHidden } from './dom.js';
import { ICONS } from './icons.js';
import { newRow, nextColor, MAX_ODE_POINTS } from '../state/defaults.js';
import { formatNumber } from '../expr/format.js';
import { defaultDomain } from '../expr/model.js';
import { niceStep, pxPerUnitX, pxPerUnitY } from '../plot/viewport.js';
import { sliderRange, snapToStep, valueText } from '../expr/slider.js';
import {
  riemannOf, taylorOf, secantOf, DEFAULT_RIEMANN_N, DEFAULT_TAYLOR_DEGREE, DEFAULT_SECANT_H,
} from '../expr/calculus.js';
import { taylorText, taylorSummary, taylorCoefficients } from '../expr/taylor.js';
import { integrate } from '../numerics/integrate.js';
import { discreteSum } from '../numerics/distributions.js';
import { isPlottable, isFunctionOfX, fieldValue } from './graph-view.js';
import { parse } from '../expr/parser.js';
import { prettyLayout, isRich } from '../expr/pretty.js';
import { renderMath } from './math-view.js';
import { listText, countText } from '../expr/lists.js';
import { cobwebSteps, DEFAULT_COBWEB_STEPS } from '../numerics/cobweb.js';
import {
  kindOf, isExpr, insertRow as insertInto, deleteRow as deleteFrom, displayRows, nudgeRow, moveRow,
  toggleFolderHidden, noteFromTyping, folderRows, folderContentsText,
} from '../state/rows.js';
import {
  createNoteEls, renderNote, fitNote, createFolderEls, renderFolder,
} from './note-folder-rows.js';
import { createRowDrag } from './row-drag.js';
import { createCharCount, renderCharCount } from './char-count.js';
import { MAX_FIELD, MAX_ROWS, rowLimitText } from '../state/limits.js';
import { newWorkAccount, withWork, workMessage } from '../expr/work.js';

const ERROR_DELAY = 900; // ms after the last keystroke before showing an error in the row being edited
const TABLE_ROWS = 10;
const MAX_POI_CHIPS = 12;
const POI_SHORT = { root: 'Root', max: 'Max', min: 'Min', 'y-intercept': 'y-int', intersection: '∩' };
const MINUS = '−';
const fmt = (v, sig = 8) => formatNumber(v, sig);
// A list typed as plain numbers, L = [1, 2, 3], doesn't repeat itself under the row.
const PLAIN_LIST = /^\s*(?:[A-Za-z](?:_\w+)?\s*=\s*)?\[\s*(?:[-−]?\s*(?:\d+\.?\d*|\.\d+)(?:\s*,\s*[-−]?\s*(?:\d+\.?\d*|\.\d+))*)?\s*\]\s*$/;
const SLIDER_SWEEP_MS = 4000; // a playing slider crosses its whole range in this time

// Every text box of a row stops at MAX_FIELD characters (D68, Phase 12a).
const INPUT_ATTRS = {
  autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'next',
  maxlength: String(MAX_FIELD),
};

export function createExprList({
  listEl, addBtn, addNoteBtn = null, addFolderBtn = null, limitEl = null, store, graph, secantPlayer = null, cobwebPlayer = null,
  confirm = null, onLimit = null,
}) {
  const els = new Map(); // row id -> element refs
  const taylorOpen = new Set(); // row ids whose Taylor coefficient table is open
  const listOpen = new Set(); // row ids whose whole list is shown (Phase 9a)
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

  // ---- row elements -------------------------------------------------------------------
  function createRowEls(row) {
    const id = row.id;
    const input = h('input', {
      class: 'expr-input', type: 'text', ...INPUT_ATTRS, 'data-keypad': '',
      'aria-label': 'Expression', placeholder: 'Type an expression, e.g. y = x²',
    });
    const count = createCharCount(); // from 1,800 of the 2,000 characters a row can hold
    input.addEventListener('input', () => {
      // " at the start of an empty row makes it a note (Q20, D72).
      const r = rowById(id);
      const noteText = r ? noteFromTyping(r.text, input.value) : null;
      if (noteText !== null) {
        updateRow(id, { kind: 'note', text: noteText, color: '' });
        const ne = els.get(id);
        if (ne && ne.kind === 'note') {
          ne.input.focus();
          ne.input.setSelectionRange(noteText.length, noteText.length);
        }
        return;
      }
      lastEdit.set(id, Date.now());
      renderCharCount(count, input.value.length, MAX_FIELD);
      updateRow(id, { text: input.value });
      scheduleErrorRefresh();
    });
    input.addEventListener('keydown', (e) => {
      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        nudge(id, e.key === 'ArrowUp' ? -1 : 1);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        insertRow(id);
      } else if (e.key === 'Backspace' && input.value === '' && store.get().rows.length > 1) {
        e.preventDefault();
        deleteRow(id, true);
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        if (nav(id, e.key === 'ArrowUp' ? -1 : 1)) e.preventDefault();
      }
    });
    input.addEventListener('blur', () => scheduleErrorRefresh(0));
    // Keypad events (see keypad.js)
    input.addEventListener('keypad-enter', () => insertRow(id));
    input.addEventListener('keypad-backspace-empty', () => {
      if (store.get().rows.length > 1) deleteRow(id, true);
    });

    const swatch = h('button', {
      class: 'swatch', type: 'button',
      onClick: () => {
        const r = store.get().rows.find((k) => k.id === id);
        if (r) updateRow(id, { hidden: !r.hidden });
      },
    });
    const num = h('span', { class: 'row-num', 'aria-hidden': 'true' });
    const status = h('div', { class: 'expr-status', 'aria-live': 'polite' });
    // Warnings (lists of different lengths, a position outside a list, curves left out).
    const warn = h('div', { class: 'expr-status is-warning', hidden: true });
    // A list's elements (Phase 9a): the first and last few, and all of them on request.
    const listSummary = h('div', { class: 'list-summary' });
    const listCount = h('span', { class: 'an-label' });
    const listMore = h('button', {
      type: 'button', class: 'chip list-more', 'aria-expanded': 'false',
      onClick: () => {
        if (listOpen.has(id)) listOpen.delete(id);
        else listOpen.add(id);
        if (latest) render(latest.state, latest.analysis);
      },
    });
    const listAll = h('div', { class: 'list-all', hidden: true, tabindex: '0' });
    // Sequences (Phase 9b): "Plot as sequence", and a cobweb diagram with steps and ▷.
    const seqBtn = h('button', {
      type: 'button', class: 'chip calc-chip', 'aria-pressed': 'false',
      onClick: () => {
        const r = rowById(id);
        if (r) updateRow(id, { sequence: !r.sequence });
      },
    }, 'Plot as sequence');
    const cobwebBtn = h('button', {
      type: 'button', class: 'chip calc-chip', 'aria-pressed': 'false',
      onClick: () => {
        const r = rowById(id);
        if (!r) return;
        if (cobwebPlayer) cobwebPlayer.stop(id);
        updateRow(id, { cobweb: !r.cobweb });
      },
    }, 'Cobweb diagram');
    const cobwebN = h('input', { class: 'mini-input', type: 'text', ...INPUT_ATTRS, 'data-keypad': '', 'aria-label': 'Cobweb steps' });
    cobwebN.addEventListener('input', () => {
      if (cobwebPlayer) cobwebPlayer.stop(id);
      updateRow(id, { cobwebN: cobwebN.value });
    });
    const cobwebPlay = h('button', {
      class: 'row-btn play-btn', type: 'button', html: ICONS.play, 'aria-label': 'Play: draw the cobweb a step at a time', 'aria-pressed': 'false',
      onClick: () => playCobweb(id),
    });
    const cobwebOpts = h('span', { class: 'an-row calc-opts' }, h('span', { class: 'an-label' }, 'steps'), cobwebN, cobwebPlay);
    const cobwebErr = h('div', { class: 'expr-status is-error', hidden: true });
    const seqBox = h('div', { class: 'expr-seq', hidden: true }, h('div', { class: 'an-row' }, seqBtn, cobwebBtn, cobwebOpts), cobwebErr);
    const listBox = h('div', { class: 'expr-list-value', hidden: true }, listSummary, h('div', { class: 'an-row list-more-row' }, listCount, listMore), listAll);
    const pretty = h('div', { class: 'expr-pretty math', 'aria-hidden': 'true', hidden: true });
    input.addEventListener('focus', () => {
      const i = store.get().rows.findIndex((k) => k.id === id);
      if (latest && isFunctionOfX(latest.analysis.rows[i]) && graph) graph.select(id);
    });

    // "Add slider" chips for undefined names.
    const missing = h('div', { class: 'missing', hidden: true });
    missing.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-names]');
      if (b) addSliders(id, b.dataset.names.split(','));
    });

    // Slider for a = <number>.
    const range = h('input', { class: 'slider', type: 'range', 'aria-label': 'Value' });
    const sMin = h('input', { class: 'mini-input slider-bound', type: 'text', ...INPUT_ATTRS, 'data-keypad': '', 'aria-label': 'Slider minimum' });
    const sMax = h('input', { class: 'mini-input slider-bound', type: 'text', ...INPUT_ATTRS, 'data-keypad': '', 'aria-label': 'Slider maximum' });
    sMin.addEventListener('input', () => updateRow(id, { sliderMin: sMin.value }));
    sMax.addEventListener('input', () => updateRow(id, { sliderMax: sMax.value }));
    range.addEventListener('input', () => {
      const e2 = els.get(id);
      if (!e2 || !e2.sliderName) return;
      const step = Number(range.step) || 0.1;
      const v = snapToStep(Number(range.value), Number(range.min), step);
      updateRow(id, { text: `${e2.sliderName} = ${valueText(v)}` });
    });
    range.addEventListener('pointerdown', () => stopPlaying(id));
    const playBtn = h('button', {
      class: 'row-btn play-btn', type: 'button', html: ICONS.play, 'aria-label': 'Play: move the slider back and forth', 'aria-pressed': 'false',
      onClick: () => togglePlaying(id),
    });
    const sStep = h('input', { class: 'mini-input slider-step', type: 'text', ...INPUT_ATTRS, 'data-keypad': '', 'aria-label': 'Slider step' });
    sStep.addEventListener('input', () => updateRow(id, { sliderStep: sStep.value }));
    const stepRow = h('label', { class: 'slider-step-row' }, h('span', { class: 'an-label' }, 'Step'), sStep);
    const slider = h('div', { class: 'expr-slider', hidden: true },
      h('div', { class: 'slider-main' }, playBtn, sMin, range, sMax), stepRow);

    // Analysis panel.
    const derivText = h('span', { class: 'an-deriv' });
    const derivBtn = h('button', {
      type: 'button', class: 'chip', 'aria-pressed': 'false',
      onClick: () => {
        const r = rowById(id);
        if (r) updateRow(id, { showDeriv: !r.showDeriv });
      },
    }, 'Show');
    const derivRow = h('div', { class: 'an-row' }, derivText, derivBtn);
    const atInput = h('input', { class: 'mini-input', type: 'text', ...INPUT_ATTRS, 'data-keypad': '', 'aria-label': 'x value' });
    atInput.addEventListener('input', () => updateRow(id, { atX: atInput.value }));
    const atOut = h('div', { class: 'an-out' });
    const atRow = h('div', { class: 'an-block' }, h('label', { class: 'an-row' }, h('span', { class: 'an-label' }, 'At x ='), atInput), atOut);
    const intFrom = h('input', { class: 'mini-input', type: 'text', ...INPUT_ATTRS, 'data-keypad': '', 'aria-label': 'Integral from' });
    const intTo = h('input', { class: 'mini-input', type: 'text', ...INPUT_ATTRS, 'data-keypad': '', 'aria-label': 'Integral to' });
    intFrom.addEventListener('input', () => updateRow(id, { intFrom: intFrom.value }));
    intTo.addEventListener('input', () => updateRow(id, { intTo: intTo.value }));
    const intLabel = h('span', { class: 'an-label' });
    const intVar = h('span', { class: 'an-label' });
    const intOut = h('div', { class: 'an-out' });
    const intRow = h('div', { class: 'an-block' }, h('div', { class: 'an-row' }, intLabel, intFrom, intVar, intTo), intOut);
    const poiHead = h('div', { class: 'an-note' });
    const poiList = h('div', { class: 'poi-list' });
    poiList.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-x]');
      if (b && graph) graph.showPoint(id, Number(b.dataset.x), Number(b.dataset.y), b.dataset.kind);
    });
    const poiBlock = h('div', { class: 'an-block' }, poiList, poiHead);
    // Visual calculus (Phase 6b).
    const miniInput = (label, field) => {
      const el = h('input', { class: 'mini-input', type: 'text', ...INPUT_ATTRS, 'data-keypad': '', 'aria-label': label });
      el.addEventListener('input', () => {
        if (field === 'secantH' && secantPlayer) secantPlayer.stop(id);
        updateRow(id, { [field]: el.value });
      });
      return el;
    };
    const toggleChip = (label, field, onToggle) => h('button', {
      type: 'button', class: 'chip calc-chip', 'aria-pressed': 'false',
      onClick: () => {
        const r = rowById(id);
        if (!r) return;
        if (onToggle) onToggle(r);
        updateRow(id, { [field]: !r[field] });
      },
    }, label);
    const riemannSel = h('select', { class: 'data-select riemann-method', 'aria-label': 'Riemann sum' },
      ...[['', 'Off'], ['left', 'Left'], ['right', 'Right'], ['mid', 'Midpoint'], ['trap', 'Trapezium']]
        .map(([v, t]) => h('option', { value: v }, t)));
    riemannSel.addEventListener('change', () => updateRow(id, { riemann: riemannSel.value }));
    const riemannN = miniInput('Number of rectangles', 'riemannN');
    const riemannNLabel = h('span', { class: 'an-label' }, 'n =');
    const riemannOut = h('div', { class: 'an-out', hidden: true });
    const riemannBlock = h('div', { class: 'an-block' },
      h('div', { class: 'an-row' }, h('span', { class: 'an-label' }, 'Riemann sum'), riemannSel, riemannNLabel, riemannN), riemannOut);
    const taylorBtn = toggleChip('Taylor polynomial', 'taylor');
    const taylorN = miniInput('Degree', 'taylorN');
    const taylorAt = miniInput('Taylor polynomial about x', 'taylorAt');
    const taylorOpts = h('span', { class: 'an-row calc-opts' },
      h('span', { class: 'an-label' }, 'degree'), taylorN, h('span', { class: 'an-label' }, 'about x ='), taylorAt);
    const taylorOut = h('div', { class: 'an-out', hidden: true });
    const taylorAdd = h('button', { type: 'button', class: 'chip', hidden: true, onClick: () => addTaylorRow(id) }, 'Add to graph');
    // All the coefficients, when the summary leaves some out (Phase 6c). Not saved.
    const taylorMore = h('button', {
      type: 'button', class: 'chip taylor-more', hidden: true, 'aria-expanded': 'false',
      onClick: () => {
        if (taylorOpen.has(id)) taylorOpen.delete(id);
        else taylorOpen.add(id);
        if (latest) render(latest.state, latest.analysis);
      },
    });
    const taylorTable = h('div', { class: 'taylor-table-wrap', hidden: true });
    const taylorActions = h('div', { class: 'an-row' }, taylorAdd, taylorMore);
    const taylorBlock = h('div', { class: 'an-block' },
      h('div', { class: 'an-row' }, taylorBtn, taylorOpts), taylorOut, taylorActions, taylorTable);
    const secantBtn = toggleChip('Secant → tangent', 'secant', () => secantPlayer && secantPlayer.stop(id));
    const secantH = miniInput('Secant h', 'secantH');
    const secantPlay = h('button', {
      class: 'row-btn play-btn', type: 'button', html: ICONS.play, 'aria-label': 'Play: shrink h towards 0', 'aria-pressed': 'false',
      onClick: () => playSecant(id),
    });
    const secantOpts = h('span', { class: 'an-row calc-opts' }, h('span', { class: 'an-label' }, 'h ='), secantH, secantPlay);
    const secantOut = h('div', { class: 'an-out', hidden: true });
    const secantBlock = h('div', { class: 'an-block' }, h('div', { class: 'an-row' }, secantBtn, secantOpts), secantOut);
    const calcBlocks = h('div', { class: 'an-calc' }, riemannBlock, taylorBlock, secantBlock);
    const analysisPanel = h('div', { class: 'expr-analysis', hidden: true }, derivRow, atRow, intRow, calcBlocks, poiBlock);
    const analysisBtn = h('button', {
      class: 'row-btn', type: 'button', html: ICONS.analyse, 'aria-label': 'Analyse: derivative, values, integral', 'aria-pressed': 'false',
      onClick: () => {
        const r = rowById(id);
        if (r) updateRow(id, { showAnalysis: !r.showAnalysis });
      },
    });

    const domMinInput = h('input', { class: 'mini-input', type: 'text', ...INPUT_ATTRS, 'data-keypad': '', 'aria-label': 'Start of range' });
    const domMaxInput = h('input', { class: 'mini-input', type: 'text', ...INPUT_ATTRS, 'data-keypad': '', 'aria-label': 'End of range' });
    domMinInput.addEventListener('input', () => updateRow(id, { domainMin: domMinInput.value }));
    domMaxInput.addEventListener('input', () => updateRow(id, { domainMax: domMaxInput.value }));
    const domVar1 = h('span', { class: 'dom-var' });
    const domError = h('div', { class: 'expr-status is-error', hidden: true });
    const sweepBtn = h('button', {
      class: 'row-btn play-btn', type: 'button', html: ICONS.play, 'aria-pressed': 'false',
      onClick: () => graph && graph.toggleSweep(id),
    });
    const domain = h('div', { class: 'expr-domain', hidden: true },
      h('div', { class: 'domain-row' }, domMinInput, h('span', { class: 'le' }, '≤'), domVar1, h('span', { class: 'le' }, '≤'), domMaxInput, sweepBtn),
      domError,
    );

    // Solution curves of a slope field (D43): starting points, added by tapping the graph.
    const odeList = h('div', { class: 'ode-list' });
    odeList.addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-k]');
      if (!b) return;
      const r = rowById(id);
      if (r) updateRow(id, { odePoints: r.odePoints.filter((_, k) => k !== Number(b.dataset.k)) });
    });
    const odeAdd = h('button', {
      type: 'button', class: 'chip', 'aria-pressed': 'false',
      onClick: () => {
        if (!graph) return;
        if (armedRow === id) {
          graph.armTap(null);
          return;
        }
        armedRow = id;
        graph.armTap((x, y) => {
          const r = rowById(id);
          if (!r) return;
          updateRow(id, { odePoints: [...r.odePoints, [roundForScreen(x, 'x'), roundForScreen(y, 'y')]].slice(-MAX_ODE_POINTS) });
        });
      },
    }, '+ Solution curve');
    const odeHint = h('span', { class: 'an-label', hidden: true }, 'Tap the graph where it should start');
    const ode = h('div', { class: 'expr-ode', hidden: true }, odeList, h('div', { class: 'an-row' }, odeAdd, odeHint));

    const tStart = h('input', { class: 'mini-input', type: 'text', ...INPUT_ATTRS, 'data-keypad': '', 'aria-label': 'Table start', placeholder: '0' });
    const tStep = h('input', { class: 'mini-input', type: 'text', ...INPUT_ATTRS, 'data-keypad': '', 'aria-label': 'Table step', placeholder: '1' });
    tStart.addEventListener('input', () => updateRow(id, { tableStart: tStart.value }));
    tStep.addEventListener('input', () => updateRow(id, { tableStep: tStep.value }));
    const tHeadA = h('th');
    const tHeadB = h('th');
    const tBody = h('tbody');
    const tableErr = h('div', { class: 'expr-status is-error', hidden: true });
    const table = h('div', { class: 'expr-table', hidden: true },
      h('div', { class: 'table-controls' },
        h('label', {}, 'Start ', tStart),
        h('label', {}, 'Step ', tStep),
      ),
      tableErr,
      h('table', {}, h('thead', {}, h('tr', {}, tHeadA, tHeadB)), tBody),
    );

    const tableBtn = h('button', {
      class: 'row-btn', type: 'button', html: ICONS.table, 'aria-label': 'Table of values', 'aria-pressed': 'false',
      onClick: () => {
        const r = store.get().rows.find((k) => k.id === id);
        if (r) updateRow(id, { showTable: !r.showTable });
      },
    });
    const delBtn = h('button', {
      class: 'row-btn', type: 'button', html: ICONS.close, 'aria-label': 'Delete expression',
      onClick: () => deleteRow(id),
    });

    const li = h('li', { class: 'expr-row', dataset: { id: String(id) } },
      h('div', { class: 'row-left', 'data-drag': '', title: 'Tap to show or hide · hold and drag to move' }, swatch, num),
      h('div', { class: 'expr-main' }, input, count, pretty, status, listBox, warn, missing, slider, seqBox, domain, ode, table),
      h('div', { class: 'row-actions' }, analysisBtn, tableBtn, delBtn),
      analysisPanel,
    );
    return {
      kind: 'expr', li, input, count, swatch, num, status, warn, listBox, listSummary, listCount, listMore, listAll, listKey: '',
      seqBox, seqBtn, cobwebBtn, cobwebN, cobwebPlay, cobwebOpts, cobwebErr, domain, domMinInput, domMaxInput, domVar1, domError,
      table, tStart, tStep, tHeadA, tHeadB, tBody, tableErr, tableBtn,
      missing, missingKey: '', slider, range, sMin, sMax, sStep, playBtn, sliderName: null, pretty, prettyKey: null,
      sweepBtn, ode, odeList, odeAdd, odeHint, odeKey: '',
      analysisBtn, analysisPanel, derivRow, derivText, derivBtn, atRow, atInput, atOut,
      intRow, intLabel, intVar, intFrom, intTo, intOut, poiBlock, poiHead, poiList, poiKey: '',
      calcBlocks, riemannSel, riemannN, riemannNLabel, riemannOut,
      taylorBtn, taylorN, taylorAt, taylorOpts, taylorOut, taylorAdd, taylorMore, taylorTable, taylorTableKey: '',
      secantBtn, secantH, secantPlay, secantOpts, secantOut,
    };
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
        e = kind === 'note' ? createNoteEls(row, rowCtx) : kind === 'folder' ? createFolderEls(row, rowCtx) : createRowEls(row);
        els.set(row.id, e);
      }
      if (listEl.children[i] !== e.li) listEl.insertBefore(e.li, listEl.children[i] || null);
      e.li.classList.toggle('in-folder', !!row.folder);
      setHidden(e.li, collapsed.has(row.folder));
      if (e.li.hidden) return; // rows in a closed folder aren't drawn in the list
      if (kind === 'note') renderNote(e, row);
      else if (kind === 'folder') renderFolder(e, row, state.rows);
      else renderRow(e, row, analysis.rows[i], i, analysis);
    });
  }

  function syncInput(input, value) {
    if (input.value !== value) input.value = value;
  }

  function renderRow(e, row, r, index, analysis) {
    syncInput(e.input, row.text);
    renderCharCount(e.count, row.text.length, MAX_FIELD);
    const plottable = isPlottable(r);
    e.li.style.setProperty('--row-color', row.color);
    e.li.classList.toggle('is-plottable', plottable);
    e.li.classList.toggle('is-hidden', plottable && row.hidden);
    setHidden(e.swatch, !plottable);
    setHidden(e.num, plottable);
    setText(e.num, String(index + 1));
    e.swatch.setAttribute('aria-label', row.hidden ? 'Show graph' : 'Hide graph');
    e.swatch.setAttribute('aria-pressed', String(!row.hidden));

    // Status line: error, value, or nothing.
    const editing = document.activeElement === e.input && Date.now() - (lastEdit.get(row.id) || 0) < ERROR_DELAY;
    let text = '';
    let cls = '';
    if (r.kind === 'error' && !editing) {
      text = r.error.message;
      cls = 'is-error';
    } else if (r.kind === 'value') {
      text = `= ${formatNumber(r.value)}`;
      cls = 'is-value';
    } else if ((r.kind === 'variable' || r.kind === 'start') && !/^\s*[^=]+=\s*[-−]?\s*[\d.]+\s*$/.test(row.text)) {
      text = `= ${formatNumber(r.value)}`;
      cls = 'is-value';
    } else if (r.kind === 'sequence') {
      text = `Sequence from ${r.param} = ${r.lowest}`;
    }
    renderPretty(e, row, r, cls === 'is-error' || r.kind === 'error');
    setText(e.status, text);
    e.status.className = `expr-status ${cls}`;
    setHidden(e.status, !text);
    e.li.classList.toggle('has-error', cls === 'is-error');
    renderList(e, row, r);

    // Offer sliders for undefined names.
    const names = r.kind === 'error' && !editing && r.error.missing ? r.error.missing : [];
    setHidden(e.missing, !names.length);
    const key = names.join(',');
    if (key !== e.missingKey) {
      e.missingKey = key;
      const chips = names.slice(0, 6).map((n) => h('button', { type: 'button', class: 'chip', dataset: { names: n } }, n));
      if (names.length > 1) chips.push(h('button', { type: 'button', class: 'chip chip-all', dataset: { names: key } }, 'all'));
      e.missing.replaceChildren(h('span', { class: 'an-label' }, names.length > 1 ? 'Add sliders:' : 'Add slider:'), ...chips);
    }

    renderSlider(e, row, r, analysis);
    renderSequence(e, row, r, analysis);

    // Domain for polar / parametric rows (and families of them, Phase 9a).
    const curveKind = r.kind === 'family' ? r.of : r.kind;
    const hasDomain = curveKind === 'polar' || curveKind === 'parametric';
    setHidden(e.domain, !hasDomain);
    if (hasDomain) {
      const def = defaultDomain(analysis.angle);
      e.domMinInput.placeholder = def.minText;
      e.domMaxInput.placeholder = def.maxText;
      syncInput(e.domMinInput, row.domainMin);
      syncInput(e.domMaxInput, row.domainMax);
      setText(e.domVar1, curveKind === 'polar' ? 'θ' : 't');
      renderSweepBtn(e, row.id, curveKind);
      setHidden(e.sweepBtn, r.kind === 'family');
      const de = r.domainError;
      setHidden(e.domError, !de);
      if (de) setText(e.domError, de.message);
    }

    // Solution curves for slope fields.
    setHidden(e.ode, r.kind !== 'slope');
    if (r.kind === 'slope') renderOde(e, row);

    // Table of values.
    const tableable = r.kind === 'cartesian' || r.kind === 'cartesian-x' || (r.kind === 'function' && !!r.f) || r.kind === 'sequence';
    setHidden(e.tableBtn, !tableable);
    e.tableBtn.setAttribute('aria-pressed', String(!!row.showTable));
    const showTable = tableable && row.showTable;
    setHidden(e.table, !showTable);
    // The table and the analysis panel are one round of Σ/Π work (Phase 12a).
    const work = newWorkAccount();
    if (showTable) withWork(work, () => renderTable(e, row, r, analysis));

    // Analysis panel.
    const analysable = isFunctionOfX(r) || r.kind === 'polar';
    setHidden(e.analysisBtn, !analysable);
    e.analysisBtn.setAttribute('aria-pressed', String(!!row.showAnalysis));
    const showAnalysis = analysable && row.showAnalysis;
    setHidden(e.analysisPanel, !showAnalysis);
    if (showAnalysis) withWork(work, () => renderAnalysis(e, row, r, analysis));

    // Warnings: from the analysis (lists, Σ/Π work for values), from drawing the row, and
    // from the table and panel just worked out.
    const warnings = [];
    if (r.kind !== 'error' && r.warning) warnings.push(r.warning);
    if (r.kind !== 'error' && graph && graph.workWarning) warnings.push(graph.workWarning(row.id));
    if (work.exceeded) warnings.push(workMessage(work, 'panel'));
    const warning = [...new Set(warnings.filter(Boolean))].join('. ');
    setText(e.warn, warning);
    setHidden(e.warn, !warning);
  }

  // Sequences (Phase 9b): the "Plot as sequence" toggle on y = f(x) and one-variable
  // function rows (always on for recursive sequences, so not shown there), and the cobweb
  // diagram of a first-order recurrence.
  function renderSequence(e, row, r, analysis) {
    const canToggle = r.kind === 'cartesian' || (r.kind === 'function' && r.params && r.params.length === 1);
    const canCobweb = r.kind === 'sequence' && !!r.cobweb;
    setHidden(e.seqBox, !canToggle && !canCobweb);
    if (!canToggle && !canCobweb) return;
    setHidden(e.seqBtn, !canToggle);
    e.seqBtn.setAttribute('aria-pressed', String(!!row.sequence));
    setHidden(e.cobwebBtn, !canCobweb);
    e.cobwebBtn.setAttribute('aria-pressed', String(!!row.cobweb));
    const on = canCobweb && row.cobweb;
    setHidden(e.cobwebOpts, !on);
    syncInput(e.cobwebN, row.cobwebN);
    e.cobwebN.placeholder = String(DEFAULT_COBWEB_STEPS);
    const steps = on ? cobwebSteps(fieldValue(analysis, row.cobwebN)) : {};
    const bad = on && (steps.error || (row.cobwebN.trim() && fieldValue(analysis, row.cobwebN) === null));
    setText(e.cobwebErr, bad ? steps.error || `Steps must be a whole number from 1 to 500` : '');
    setHidden(e.cobwebErr, !bad);
    const playing = !!(cobwebPlayer && cobwebPlayer.isPlaying(row.id));
    if (e.cobwebPlay.dataset.state !== String(playing)) {
      e.cobwebPlay.dataset.state = String(playing);
      e.cobwebPlay.innerHTML = playing ? ICONS.pause : ICONS.play;
      e.cobwebPlay.setAttribute('aria-pressed', String(playing));
      e.cobwebPlay.setAttribute('aria-label', playing ? 'Stop' : 'Play: draw the cobweb a step at a time');
    }
    setHidden(e.cobwebPlay, !cobwebPlayer);
  }

  function playCobweb(id) {
    if (!cobwebPlayer || !latest) return;
    const row = rowById(id);
    if (!row) return;
    const steps = cobwebSteps(fieldValue(latest.analysis, row.cobwebN));
    if (steps.error) return;
    cobwebPlayer.toggle(id, steps.steps);
  }

  // A list's elements under the row (D61): the first 3 and last 2 when there are more than
  // 6, with "Show all" for every one of them in a scrolling box.
  function renderList(e, row, r) {
    const show = r.kind === 'list' && !PLAIN_LIST.test(row.text);
    setHidden(e.listBox, !show);
    if (!show) return;
    const { values } = r;
    const long = values.length > 6;
    const open = long && listOpen.has(row.id);
    setText(e.listSummary, `= ${listText(values)}`);
    setText(e.listCount, long ? countText(values.length) : '');
    setHidden(e.listMore.parentNode, !long);
    setText(e.listMore, open ? 'Hide' : 'Show all');
    e.listMore.setAttribute('aria-expanded', String(open));
    setHidden(e.listAll, !open);
    if (open) {
      const key = values.join(',');
      if (key !== e.listKey) {
        e.listKey = key;
        setText(e.listAll, values.map((v) => fmt(v, 10)).join(', '));
      }
    }
  }

  // Maths preview under the row (D38): only when it shows something the typed text
  // doesn't (a fraction, power, root, Σ, subscript or |…|).
  function renderPretty(e, row, r, hasError) {
    const on = latest && latest.state.settings.pretty !== 'off';
    const src = row.text.trim();
    let key = null;
    if (on && src && !hasError && r.kind !== 'empty') key = src;
    if (key !== e.prettyKey) {
      e.prettyKey = key;
      let box = null;
      if (key) {
        try {
          box = prettyLayout(parse(src, { graph: true }));
        } catch {
          box = null;
        }
      }
      if (box && isRich(box)) e.pretty.replaceChildren(renderMath(box));
      else e.pretty.replaceChildren();
    }
    setHidden(e.pretty, !e.pretty.firstChild);
  }

  function renderOde(e, row) {
    const key = JSON.stringify(row.odePoints);
    if (key !== e.odeKey) {
      e.odeKey = key;
      e.odeList.replaceChildren(...row.odePoints.map(([x, y], k) => h('button', {
        type: 'button', class: 'chip ode-chip', dataset: { k: String(k) }, 'aria-label': `Remove the solution curve through (${fmt(x, 6)}, ${fmt(y, 6)})`,
      }, `(${fmt(x, 6)}, ${fmt(y, 6)})`, h('span', { class: 'chip-x', 'aria-hidden': 'true' }, '×'))));
    }
    const armed = armedRow === row.id && !!graph && graph.isArmed();
    e.odeAdd.setAttribute('aria-pressed', String(armed));
    setText(e.odeAdd, armed ? 'Cancel' : '+ Solution curve');
    setHidden(e.odeHint, !armed);
    e.odeAdd.disabled = !armed && row.odePoints.length >= MAX_ODE_POINTS;
  }

  // A tapped coordinate, rounded to about a pixel.
  function roundForScreen(v, axis) {
    const vp = graph && graph.viewport ? graph.viewport() : null;
    const scale = vp ? (axis === 'x' ? pxPerUnitX(vp, v) : pxPerUnitY(vp, v)) : 40;
    const step = niceStep(2 / scale);
    const decimals = Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
    return Number((Math.round(v / step) * step).toFixed(Math.min(decimals, 12)));
  }

  function renderSweepBtn(e, id, kind) {
    const on = !!graph && graph.isSweeping(id);
    const v = kind === 'polar' ? 'θ' : 't';
    const state = `${on}:${v}`;
    if (e.sweepBtn.dataset.state === state) return;
    e.sweepBtn.dataset.state = state;
    e.sweepBtn.innerHTML = on ? ICONS.pause : ICONS.play;
    e.sweepBtn.setAttribute('aria-pressed', String(on));
    e.sweepBtn.setAttribute('aria-label', on ? 'Stop drawing' : `Draw the curve as ${v} increases`);
  }

  // ---- slider play button (D39) -------------------------------------------------------------
  const players = new Map(); // row id -> { raf, pos, dir, last }
  let armedRow = null; // row waiting for a tap on the graph (solution curves)
  if (graph) {
    graph.onArmChange((on) => {
      if (!on) armedRow = null;
      refresh();
    });
  }

  function stopPlaying(id) {
    const p = players.get(id);
    if (!p) return;
    cancelAnimationFrame(p.raf);
    players.delete(id);
    const e = els.get(id);
    if (e) renderPlayBtn(e, id);
  }

  function togglePlaying(id) {
    if (players.has(id)) {
      stopPlaying(id);
      return;
    }
    const e = els.get(id);
    if (!e || !e.sliderName) return;
    const p = { raf: 0, pos: Number(e.range.value), dir: 1, last: 0 };
    players.set(id, p);
    renderPlayBtn(e, id);
    const frame = (now) => {
      if (players.get(id) !== p) return;
      const el = els.get(id);
      if (!el || !el.sliderName || el.slider.hidden) {
        stopPlaying(id);
        return;
      }
      const lo = Number(el.range.min);
      const hi = Number(el.range.max);
      const step = Number(el.range.step) || (hi - lo) / 200;
      const dt = p.last ? Math.min(100, now - p.last) : 0;
      p.last = now;
      if (!(p.pos >= lo && p.pos <= hi)) p.pos = Math.min(hi, Math.max(lo, p.pos));
      p.pos += (p.dir * (hi - lo) * dt) / SLIDER_SWEEP_MS;
      if (p.pos >= hi) { p.pos = hi; p.dir = -1; }
      if (p.pos <= lo) { p.pos = lo; p.dir = 1; }
      const v = Math.min(hi, Math.max(lo, snapToStep(p.pos, lo, step)));
      const text = `${el.sliderName} = ${valueText(v)}`;
      const row = rowById(id);
      if (row && row.text !== text) updateRow(id, { text });
      p.raf = requestAnimationFrame(frame);
    };
    p.raf = requestAnimationFrame(frame);
  }

  function renderPlayBtn(e, id) {
    const on = players.has(id);
    if (e.playBtn.dataset.state === String(on)) return;
    e.playBtn.dataset.state = String(on);
    e.playBtn.innerHTML = on ? ICONS.pause : ICONS.play;
    e.playBtn.setAttribute('aria-pressed', String(on));
    e.playBtn.setAttribute('aria-label', on ? 'Pause' : 'Play: move the slider back and forth');
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') for (const id of [...players.keys()]) stopPlaying(id);
  });

  function renderSlider(e, row, r, analysis) {
    const show = r.kind === 'variable' && r.slider && Number.isFinite(r.value);
    setHidden(e.slider, !show);
    if (!show) {
      e.sliderName = null;
      if (players.has(row.id)) stopPlaying(row.id);
      return;
    }
    e.sliderName = r.name;
    const v = r.value;
    const {
      lo, hi, step, autoStep, userStepOk, defLo, defHi,
    } = sliderRange(v, {
      min: fieldValue(analysis, row.sliderMin),
      max: fieldValue(analysis, row.sliderMax),
      step: fieldValue(analysis, row.sliderStep),
    });
    e.sStep.placeholder = formatNumber(autoStep, 6);
    syncInput(e.sStep, row.sliderStep);
    e.sStep.classList.toggle('is-invalid', !!row.sliderStep.trim() && !userStepOk);
    renderPlayBtn(e, row.id);
    e.sMin.placeholder = formatNumber(Math.min(defLo, hi - 1), 6);
    e.sMax.placeholder = formatNumber(Math.max(defHi, lo + 1), 6);
    syncInput(e.sMin, row.sliderMin);
    syncInput(e.sMax, row.sliderMax);
    const attrs = { min: String(lo), max: String(hi), step: String(step) };
    for (const [k, val] of Object.entries(attrs)) if (e.range[k] !== val) e.range[k] = val;
    if (document.activeElement !== e.range || Number(e.range.value) !== v) {
      const want = String(v);
      if (e.range.value !== want) e.range.value = want;
    }
    e.range.setAttribute('aria-valuetext', `${r.name} = ${formatNumber(v)}`);
  }

  // Derivative, value and tangent at x, integral, and points of interest in view.
  function renderAnalysis(e, row, r, analysis) {
    const polar = r.kind === 'polar';
    setHidden(e.derivRow, polar);
    setHidden(e.atRow, polar);
    setHidden(e.poiBlock, polar);
    setHidden(e.calcBlocks, polar);
    syncInput(e.intFrom, row.intFrom);
    syncInput(e.intTo, row.intTo);

    if (polar) {
      const def = defaultDomain(analysis.angle);
      setText(e.intLabel, 'Area from θ =');
      setText(e.intVar, 'to');
      e.intFrom.placeholder = row.domainMin || def.minText;
      e.intTo.placeholder = row.domainMax || def.maxText;
      const a = fieldValue(analysis, row.intFrom) ?? r.domain.min;
      const b = fieldValue(analysis, row.intTo) ?? r.domain.max;
      const k = analysis.angle === 'deg' ? Math.PI / 180 : 1;
      const res = integrate((t) => {
        const rad = r.f(t);
        return 0.5 * rad * rad * k;
      }, a, b);
      renderIntegral(e.intOut, res, '½∫r² dθ', b - a > (analysis.angle === 'deg' ? 360 : 2 * Math.PI) + 1e-9
        ? 'The range is more than a full turn, so overlapping parts are counted more than once.' : '');
      return;
    }

    // Derivative
    const d = r.derivative ? r.derivative() : null;
    const name = r.kind === 'function' ? `${r.name}′(x)` : 'dy/dx';
    let dText;
    if (!d) dText = `${name}: can't be worked out here`;
    else if (d.text) dText = `${name} = ${pretty(d.text)}`;
    else dText = `${name}: worked out numerically`;
    setText(e.derivText, dText);
    e.derivBtn.setAttribute('aria-pressed', String(!!row.showDeriv));
    setText(e.derivBtn, row.showDeriv ? 'Shown' : 'Show');
    e.derivBtn.disabled = !d;

    // Value, slope and tangent at x
    e.atInput.placeholder = 'e.g. 1';
    syncInput(e.atInput, row.atX);
    const a = fieldValue(analysis, row.atX);
    let at = '';
    let atErr = false;
    if (row.atX.trim()) {
      const ev = analysis.evaluate(row.atX);
      if (ev.error) {
        at = ev.error.message;
        atErr = true;
      } else if (a !== null) {
        const y = r.f(a);
        if (!Number.isFinite(y)) {
          at = `${r.kind === 'function' ? r.name + '(x)' : 'y'} is undefined at x = ${fmt(a)}`;
          atErr = true;
        } else {
          const m = d ? d.f(a) : NaN;
          const lines = [`y = ${fmt(y)}`];
          if (Number.isFinite(m)) {
            lines.push(`gradient ${fmt(m)}`);
            let c = y - m * a;
            if (Math.abs(c) < 1e-12 * Math.max(1, Math.abs(y), Math.abs(m * a))) c = 0;
            let tangent = m === 0 ? fmt(y) : `${fmtCoef(m)}x`;
            if (m !== 0 && c !== 0) tangent += ` ${c < 0 ? MINUS : '+'} ${fmt(Math.abs(c))}`;
            lines.push(`tangent y = ${tangent}`);
          } else {
            lines.push('no gradient here');
          }
          at = lines.join(' · ');
        }
      }
    }
    setText(e.atOut, at);
    e.atOut.classList.toggle('is-error', atErr);
    setHidden(e.atOut, !at);

    // Integral (for stems of a discrete distribution, a sum over the whole numbers)
    setText(e.intLabel, r.discrete ? 'Σ from' : '∫ from');
    setText(e.intVar, 'to');
    e.intFrom.placeholder = 'a';
    e.intTo.placeholder = 'b';
    const ia = fieldValue(analysis, row.intFrom);
    const ib = fieldValue(analysis, row.intTo);
    const badBound = [row.intFrom, row.intTo].map((t) => (t.trim() ? analysis.evaluate(t) : null)).find((v) => v && v.error);
    if (badBound) {
      setText(e.intOut, badBound.error.message);
      e.intOut.classList.add('is-error');
      setHidden(e.intOut, false);
    } else if (ia !== null && ib !== null && r.discrete) {
      const res = discreteSum(r.f, ia, ib);
      const note = res.ok ? `(x = ${res.from} to ${res.to}, ${res.terms} term${res.terms === 1 ? '' : 's'})` : '';
      renderIntegral(e.intOut, { ...res, error: 0 }, 'Σ', res.terms ? note : '(no whole numbers in this range)');
    } else if (ia !== null && ib !== null) {
      renderIntegral(e.intOut, integrate(r.f, ia, ib), '∫', '');
    } else {
      setHidden(e.intOut, true);
    }

    renderCalculus(e, row, r, analysis);

    // Points of interest in the visible range
    const data = graph ? graph.pointsFor(row.id) : null;
    if (!data) {
      setText(e.poiHead, 'Open the graph to list roots, extrema and intersections.');
      e.poiList.replaceChildren();
      e.poiKey = '';
      return;
    }
    const pois = [...data.pois].sort((p, q) => p.x - q.x);
    const key = `${data.xMin}|${data.xMax}|${pois.map((p) => `${p.kind}${p.x}`).join()}`;
    if (key === e.poiKey) return;
    e.poiKey = key;
    const chips = pois.slice(0, MAX_POI_CHIPS).map((p) => {
      const text = p.kind === 'root' ? `Root ${fmt(p.x, 6)}` : `${POI_SHORT[p.kind]} (${fmt(p.x, 6)}, ${fmt(p.y, 6)})`;
      return h('button', { type: 'button', class: 'chip poi-chip', dataset: { x: String(p.x), y: String(p.y), kind: p.kind } }, text);
    });
    e.poiList.replaceChildren(...chips);
    const more = pois.length > MAX_POI_CHIPS ? ` Showing ${MAX_POI_CHIPS} of ${pois.length}.` : '';
    setText(e.poiHead, pois.length
      ? `In view, x from ${fmt(data.xMin, 4)} to ${fmt(data.xMax, 4)}. Tap a point to mark it. Points closer together than the screen can show may be missed.${more}`
      : `No roots, extrema or intersections for x from ${fmt(data.xMin, 4)} to ${fmt(data.xMax, 4)}. Pan or zoom to look elsewhere.`);
  }

  // ---- visual calculus (Phase 6b) ----------------------------------------------------------
  const METHOD_NAMES = { left: 'Left', right: 'Right', mid: 'Midpoint', trap: 'Trapezium' };
  const SUBSCRIPT = '₀₁₂₃₄₅₆₇₈₉';
  const sub = (k) => String(k).replace(/\d/g, (d) => SUBSCRIPT[d]);

  function setOut(el, text, isError = false) {
    setText(el, text);
    el.classList.toggle('is-error', isError);
    setHidden(el, !text);
  }

  function renderCalculus(e, row, r, analysis) {
    // Riemann sum
    if (e.riemannSel.value !== row.riemann) e.riemannSel.value = row.riemann;
    syncInput(e.riemannN, row.riemannN);
    e.riemannN.placeholder = String(DEFAULT_RIEMANN_N);
    setHidden(e.riemannN, !row.riemann);
    setHidden(e.riemannNLabel, !row.riemann);
    const rs = riemannOf(row, r, analysis);
    if (!rs) setOut(e.riemannOut, '');
    else if (rs.error) setOut(e.riemannOut, rs.error, true);
    else if (rs.need) setOut(e.riemannOut, 'Set the integral range above (∫ from … to …) to see the sum.', true);
    else if (!rs.res.ok) setOut(e.riemannOut, rs.res.message, true);
    else {
      const parts = [`${METHOD_NAMES[rs.method]} sum = ${fmt(rs.res.value, 10)}`];
      if (rs.exact.ok) {
        parts.push(`∫ = ${fmt(rs.exact.value, 10)}`);
        const diff = rs.res.value - rs.exact.value;
        parts.push(`difference ${diff < 0 ? MINUS : '+'}${fmt(Math.abs(diff), 4)}`);
      }
      setOut(e.riemannOut, pretty(parts.join(' · ')));
    }

    // Taylor polynomial
    e.taylorBtn.setAttribute('aria-pressed', String(!!row.taylor));
    setHidden(e.taylorOpts, !row.taylor);
    syncInput(e.taylorN, row.taylorN);
    syncInput(e.taylorAt, row.taylorAt);
    e.taylorN.placeholder = String(DEFAULT_TAYLOR_DEGREE);
    const atx = fieldValue(analysis, row.atX);
    e.taylorAt.placeholder = atx !== null ? fmt(atx, 6) : '0';
    const tp = taylorOf(row, r, analysis);
    let canAdd = false;
    if (!tp) setOut(e.taylorOut, '');
    else if (tp.error) setOut(e.taylorOut, tp.error, true);
    else if (!tp.res.ok) setOut(e.taylorOut, taylorProblem(tp, r), true);
    else {
      const opts = { exact: tp.res.exact, x0Exact: tp.res.x0Exact };
      const summary = taylorSummary(tp.res.coeffs, tp.x0, opts);
      setOut(e.taylorOut, `P${sub(tp.n)}(x) = ${summary.text}`);
      canAdd = true;
      // The table: every coefficient, when the summary leaves terms out.
      const more = summary.shown < summary.total;
      const open = more && taylorOpen.has(row.id);
      setHidden(e.taylorMore, !more);
      setText(e.taylorMore, open ? 'Hide coefficients' : `Show all ${tp.n + 1} coefficients`);
      e.taylorMore.setAttribute('aria-expanded', String(open));
      setHidden(e.taylorTable, !open);
      if (open) renderTaylorTable(e, tp, opts);
    }
    if (!canAdd) {
      setHidden(e.taylorMore, true);
      setHidden(e.taylorTable, true);
    }
    setHidden(e.taylorAdd, !canAdd);
    e.taylorAdd.disabled = !canAdd;

    // Secant → tangent
    e.secantBtn.setAttribute('aria-pressed', String(!!row.secant));
    setHidden(e.secantOpts, !row.secant);
    syncInput(e.secantH, row.secantH);
    e.secantH.placeholder = String(DEFAULT_SECANT_H);
    const playing = !!(secantPlayer && secantPlayer.isPlaying(row.id));
    if (e.secantPlay.dataset.state !== String(playing)) {
      e.secantPlay.dataset.state = String(playing);
      e.secantPlay.innerHTML = playing ? ICONS.pause : ICONS.play;
      e.secantPlay.setAttribute('aria-pressed', String(playing));
      e.secantPlay.setAttribute('aria-label', playing ? 'Stop' : 'Play: shrink h towards 0');
    }
    setHidden(e.secantPlay, !secantPlayer);
    const sc = secantOf(row, r, analysis, secantPlayer ? secantPlayer.value(row.id) : null);
    if (!sc) setOut(e.secantOut, '');
    else if (sc.error) setOut(e.secantOut, sc.error, true);
    else if (!sc.ok) setOut(e.secantOut, `The function is undefined at x = ${fmt(sc.x0)} or x + h = ${fmt(sc.x0 + sc.h)}`, true);
    else {
      const name = r.kind === 'function' ? `${r.name}′` : 'f′';
      const where = sc.fromAtX ? '' : ' (x = 0: set At x above to move it)';
      const parts = [`h = ${fmt(sc.h, 4)}`, `secant gradient ${fmt(sc.m, 8)}`];
      if (Number.isFinite(sc.slope)) parts.push(`${name}(${fmt(sc.x0, 6)}) = ${fmt(sc.slope, 8)}`);
      setOut(e.secantOut, pretty(parts.join(' · ')) + where);
    }
  }

  // P(x) = Σ c_k (x − x0)^k with a row per k: exact fractions, or decimals where the
  // coefficient isn't certainly rational.
  function renderTaylorTable(e, tp, opts) {
    const coefs = taylorCoefficients(tp.res.coeffs, opts);
    const base = tp.x0 === 0 ? 'xᵏ' : `(x − x₀)ᵏ, x₀ = ${opts.x0Exact ? opts.x0Exact.toString() : fmt(tp.x0, 10)}`;
    const key = `${base}|${coefs.map((c) => c.show).join(',')}`;
    if (e.taylorTableKey === key) return;
    e.taylorTableKey = key;
    e.taylorTable.replaceChildren(
      h('p', { class: 'taylor-table-note' }, `P(x) = Σ cₖ ${base}`, tp.res.exact ? ' · exact' : ''),
      h('table', { class: 'taylor-table' },
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'k'), h('th', { scope: 'col' }, 'cₖ'))),
        h('tbody', {}, ...coefs.map((c) => h('tr', { class: c.show === '0' ? 'is-zero' : '' },
          h('td', {}, String(c.k)), h('td', {}, c.show))))),
    );
  }

  function taylorProblem(tp, r) {
    const fname = r.kind === 'function' ? `${r.name}(x)` : 'This function';
    const { res } = tp;
    if (res.reason === 'numeric') {
      return res.name
        ? `No Taylor polynomial: ${res.name === '!' ? 'the factorial !' : res.name} has no exact derivative here.`
        : 'No Taylor polynomial: part of this has no exact derivative.';
    }
    if (res.reason === 'undefined') {
      return res.order > 0
        ? `No Taylor polynomial about x = ${fmt(tp.x0)}: ${fname} isn't smooth there (a derivative is undefined).`
        : `No Taylor polynomial about x = ${fmt(tp.x0)}: ${fname} is undefined there.`;
    }
    return 'No Taylor polynomial: this is too complicated to expand.';
  }

  function addTaylorRow(id) {
    const i = latest ? latest.state.rows.findIndex((k) => k.id === id) : -1;
    const row = i >= 0 ? latest.state.rows[i] : null;
    const r = i >= 0 ? latest.analysis.rows[i] : null;
    const tp = r ? taylorOf(row, r, latest.analysis) : null;
    if (!tp || !tp.res || !tp.res.ok) return;
    insertRow(id, taylorText(tp.res.coeffs, tp.x0, { exact: tp.res.exact, x0Exact: tp.res.x0Exact }), { focus: false });
  }

  function playSecant(id) {
    const i = latest && secantPlayer ? latest.state.rows.findIndex((k) => k.id === id) : -1;
    if (i < 0) return;
    const row = latest.state.rows[i];
    const sc = secantOf(row, latest.analysis.rows[i], latest.analysis);
    if (!sc || sc.error) return;
    secantPlayer.toggle(id, sc.h);
  }

  function renderIntegral(el, res, symbol, note) {
    el.classList.toggle('is-error', !res.ok);
    let text;
    if (!res.ok) text = res.message;
    else {
      const err = res.error > 0 ? ` (± ${formatNumber(res.error, 2)})` : '';
      text = `${symbol} = ${fmt(res.value, 10)}${err}`;
      if (res.message) text += ` – ${res.message}`;
      if (note) text += ` ${note}`;
    }
    setText(el, text);
    setHidden(el, false);
  }

  // Display form of printed maths: proper minus signs and dots.
  function pretty(text) {
    return text.replace(/(?<!\de)-/g, MINUS);
  }

  function fmtCoef(m) {
    if (m === 1) return '';
    if (m === -1) return MINUS;
    return fmt(m);
  }

  function renderTable(e, row, r, analysis) {
    syncInput(e.tStart, row.tableStart);
    syncInput(e.tStep, row.tableStep);
    const seq = r.kind === 'sequence';
    const param = seq ? r.param : r.kind === 'function' && r.params ? r.params[0] : 'x';
    const inVar = r.kind === 'cartesian-x' ? 'y' : param;
    const outVar = r.kind === 'cartesian-x' ? 'x' : r.kind === 'function' || seq ? `${r.name}(${param})` : 'y';
    setText(e.tHeadA, inVar);
    setText(e.tHeadB, outVar);
    e.tStart.placeholder = seq ? String(r.lowest) : '0';
    const start = row.tableStart.trim() ? analysis.evaluate(row.tableStart) : { value: seq ? r.lowest : 0 };
    const step = row.tableStep.trim() ? analysis.evaluate(row.tableStep) : { value: 1 };
    const err = start.error ? `Start: ${start.error.message}` : step.error ? `Step: ${step.error.message}` : '';
    setHidden(e.tableErr, !err);
    setText(e.tableErr, err);
    e.tBody.textContent = '';
    if (err) return;
    for (let k = 0; k < TABLE_ROWS; k++) {
      const v = start.value + k * step.value;
      e.tBody.append(h('tr', {}, h('td', {}, formatNumber(v)), h('td', {}, formatNumber(r.f(v)))));
    }
  }

  // Re-render with the latest state, e.g. after the graph view moved (points in view).
  function refresh() {
    if (latest) render(latest.state, latest.analysis);
  }

  return { render, refresh, insertRow, focusRow, stopPlaying };
}
