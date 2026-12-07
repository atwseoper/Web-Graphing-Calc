// The active data set's header, summary lines, display mode (points, histogram or box
// plot) and statistics (moved out of ui/data-panel.js in Phase 14b). The text is worked
// out in data/panel-text.js.
//
// dp: the Data tab's shared context (see ui/data-panel.js): store, latest, activeSet,
// updateSet, deleteSet, onFrame, logAxes, rerender.
import { h, setText, setHidden } from '../dom.js';
import { ICONS } from '../icons.js';
import { parseNumber, formatCell } from '../../data/number.js';
import { dataBounds } from '../../data/table.js';
import { setHistogram, QUARTILE_METHODS } from '../../data/summary.js';
import {
  setMetaText, setRefText, displayNoteText, statsOf, statsText, quartileNoteText, STAT_ROWS,
} from '../../data/panel-text.js';
import { copyText, flashLabel } from '../export.js';

export function createSetView(dp) {
  const { store, updateSet } = dp;
  const current = () => dp.latest && dp.activeSet(dp.latest);
  let confirmDelete = 0; // set id waiting for a second tap on delete
  let confirmTimer = 0;

  const swatch = h('button', { type: 'button', class: 'swatch set-swatch', 'aria-label': 'Show or hide this data set' });
  swatch.addEventListener('click', () => {
    const set = current();
    if (set) updateSet(set.id, (s) => ({ ...s, hidden: !s.hidden }));
  });
  const setName = h('input', { class: 'set-name', type: 'text', 'aria-label': 'Data set name', maxlength: 60, autocomplete: 'off' });
  setName.addEventListener('input', () => {
    const set = current();
    if (set) updateSet(set.id, (s) => ({ ...s, name: setName.value }));
  });
  setName.addEventListener('blur', () => {
    const set = current();
    if (set && !set.name.trim()) updateSet(set.id, (s) => ({ ...s, name: `Data ${s.id}` }));
  });
  const frameBtn = h('button', { type: 'button', class: 'row-btn', 'aria-label': 'Zoom to this data set', html: ICONS.fit });
  frameBtn.addEventListener('click', () => {
    const set = current();
    const b = set && dataBounds([{ ...set, hidden: false }], dp.logAxes());
    if (b) dp.onFrame(b);
  });
  const deleteBtn = h('button', { type: 'button', class: 'row-btn set-delete', 'aria-label': 'Delete this data set', html: ICONS.trash });
  deleteBtn.addEventListener('click', () => {
    const set = current();
    if (!set) return;
    if (confirmDelete !== set.id) {
      confirmDelete = set.id;
      clearTimeout(confirmTimer);
      confirmTimer = setTimeout(() => { confirmDelete = 0; dp.rerender(); }, 3000);
      dp.rerender();
      return;
    }
    confirmDelete = 0;
    dp.deleteSet(set.id);
  });
  const metaLine = h('p', { class: 'set-meta', 'aria-live': 'polite' });
  // How to use the columns in expressions (Phase 9a-2).
  const refLine = h('p', { class: 'set-ref' });

  // ---- display mode and statistics (Phase 7b) ------------------------------------------
  const seg = (label, options, onPick) => {
    const btns = {};
    const el = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': label },
      ...options.map(([v, text]) => {
        btns[v] = h('button', { type: 'button', role: 'radio', 'aria-checked': 'false', onClick: () => onPick(v) }, text);
        return btns[v];
      }));
    return { el, btns, set: (v) => { for (const [k, b] of Object.entries(btns)) b.setAttribute('aria-checked', String(k === v)); } };
  };
  const withSet = (fn) => (v) => {
    const set = current();
    if (set) updateSet(set.id, (st) => fn(st, v));
  };
  const displaySeg = seg('Show the data set as', [['scatter', 'Points'], ['histogram', 'Histogram'], ['box', 'Box plot']],
    withSet((st, v) => ({ ...st, display: v })));
  const columnSeg = seg('Column to show', [['x', 'x'], ['y', 'y']], withSet((st, v) => ({ ...st, histColumn: v })));
  const binInput = h('input', {
    class: 'mini-input bin-input', type: 'text', inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Bin width',
  });
  binInput.addEventListener('input', () => {
    const set = current();
    if (!set) return;
    const t = binInput.value.trim();
    const v = t ? parseNumber(t, set.decimal) : null;
    binInput.classList.toggle('is-invalid', !!t && !(v > 0));
    if (!t || v > 0) updateSet(set.id, (st) => ({ ...st, binWidth: t ? v : null }));
  });
  const binLabel = h('label', { class: 'an-label bin-label' }, 'Bin width', binInput);
  const displayNote = h('p', { class: 'an-note display-note' });
  const displayOpts = h('div', { class: 'display-opts' }, h('span', { class: 'an-label' }, 'Column'), columnSeg.el, binLabel);
  const displayBox = h('div', { class: 'display-box' }, displaySeg.el, displayOpts, displayNote);

  const statsBody = h('tbody');
  const statsHeadRow = h('tr');
  const statsTable = h('table', { class: 'stats-table' }, h('thead', {}, statsHeadRow), statsBody);
  const quartileSeg = seg('Quartile method', QUARTILE_METHODS.map((m) => [m, m === 'ti' ? 'TI-84' : 'Interpolated']),
    (v) => store.update((st) => ({ ...st, settings: { ...st.settings, quartiles: v } })));
  const quartileNote = h('p', { class: 'an-note' });
  const statsEmpty = h('p', { class: 'an-note' });
  const statsCopy = h('button', { type: 'button', class: 'text-btn' }, 'Copy statistics');
  statsCopy.addEventListener('click', async () => {
    const set = current();
    if (!set) return;
    flashLabel(statsCopy, (await copyText(statsText(set, dp.latest.settings.quartiles))) ? 'Copied' : 'Copy failed');
  });
  const statsCard = h('details', { class: 'stats-card' },
    h('summary', {}, 'Statistics'),
    statsTable, statsEmpty,
    h('div', { class: 'quartile-row' }, h('span', { class: 'an-label' }, 'Quartiles'), quartileSeg.el),
    quartileNote,
    h('div', { class: 'table-foot' }, statsCopy));
  const setHead = h('div', { class: 'set-head' }, swatch, setName, frameBtn, deleteBtn);

  // ---- rendering ---------------------------------------------------------------------------
  function render(state, set) {
    swatch.style.setProperty('--row-color', set.color);
    swatch.classList.toggle('is-off', set.hidden);
    swatch.setAttribute('aria-pressed', String(!set.hidden));
    if (document.activeElement !== setName) setName.value = set.name;
    const confirming = confirmDelete === set.id;
    deleteBtn.classList.toggle('is-confirming', confirming);
    deleteBtn.setAttribute('aria-label', confirming ? 'Tap again to delete this data set' : 'Delete this data set');
    deleteBtn.replaceChildren();
    if (confirming) deleteBtn.append('Delete?');
    else deleteBtn.innerHTML = ICONS.trash;

    setText(metaLine, setMetaText(set));
    setText(refLine, setRefText(set, state.data.sets.length));
    renderDisplay(set);
    renderStats(state, set);
  }

  function renderDisplay(set) {
    const mode = set.display || 'scatter';
    displaySeg.set(mode);
    columnSeg.set(set.histColumn === 'y' ? 'y' : 'x');
    setText(columnSeg.btns.x, set.xName || 'x');
    setText(columnSeg.btns.y, set.yName || 'y');
    setHidden(displayOpts, mode === 'scatter');
    setHidden(binLabel, mode !== 'histogram');
    const h0 = mode === 'histogram' ? setHistogram(set) : null;
    if (document.activeElement !== binInput) {
      binInput.value = set.binWidth > 0 ? formatCell(set.binWidth, set.decimal) : '';
      binInput.classList.remove('is-invalid');
    }
    binInput.placeholder = h0 && h0.auto ? `auto: ${formatCell(h0.width, set.decimal)}` : 'auto';
    const note = displayNoteText(set, h0);
    setText(displayNote, note);
    setHidden(displayNote, !note);
  }

  // Summary statistics of both columns, with the correlation r (Phase 7b).
  function renderStats(state, set) {
    const method = state.settings.quartiles;
    quartileSeg.set(method);
    setText(quartileNote, quartileNoteText(method));
    const st = statsOf(set, method);
    setHidden(statsTable, !st.cols.length);
    setText(statsEmpty, st.cols.length ? (st.off ? `Points left out of fits are left out here too (${st.off}).` : '') : 'No values yet.');
    setHidden(statsEmpty, !(st.off || !st.cols.length));
    statsHeadRow.replaceChildren(h('th', {}, ''), ...st.cols.map((c) => h('th', {}, c.name)));
    const fmtV = (v) => (Number.isFinite(v) ? formatCell(Number(v.toPrecision(10)), set.decimal) : '–');
    statsBody.replaceChildren(
      ...STAT_ROWS.map(([key, label]) => h('tr', {}, h('th', {}, label), ...st.cols.map((c) => h('td', {}, key === 'n' ? String(c.d.n) : fmtV(c.d[key]))))),
      ...(st.cols.length === 2 ? [h('tr', { class: 'stats-r' }, h('th', {}, 'r'), h('td', { colspan: '2' }, `${fmtV(st.r)}${Number.isFinite(st.r) ? ` (${st.pairs} pairs)` : ''}`))] : []),
    );
  }

  return {
    setHead, metaLine, refLine, displayBox, statsCard, render,
  };
}
