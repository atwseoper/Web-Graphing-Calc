// Data tab: data sets (chips), getting data in, and the active set with its display mode,
// statistics, fits and table. Since Phase 14b its parts are in their own modules:
//   ui/data/import-view.js   the start box (file, paste, type, photo) and import preview
//   ui/data/set-view.js      the set's header, summary, display mode and statistics
//   ui/data/table-view.js    the editable table of points and exporting it
// Fits are added to this panel by fit-panel.js, and photos open in the digitiser
// (digitiser.js). The parts share the panel's context, dp, made here (fields listed
// below); what the panel says is worked out in data/panel-text.js.
import { h, setText, setHidden } from './dom.js';
import { newDataSet, MAX_SETS } from '../data/table.js';
import { nextColor, usedColors } from '../state/defaults.js';
import { createDigitiser } from './digitiser.js';
import { createImportView } from './data/import-view.js';
import { createSetView } from './data/set-view.js';
import { createTableView } from './data/table-view.js';

export function createDataPanel({ root, store, getAnalysis, onFrame, fitPanel }) {
  const updateData = (fn) => store.update((s) => {
    const data = fn(s.data);
    return data === s.data ? s : { ...s, data };
  });
  const updateSet = (id, fn) => updateData((d) => ({ ...d, sets: d.sets.map((set) => (set.id === id ? fn(set) : set)) }));

  // The context the panel's parts share.
  const dp = {
    store, getAnalysis, onFrame, updateData, updateSet,
    latest: null, // the state last rendered
    imp: null, // import in progress
    choosing: false, // the "add data" chooser is open
    activeSet: (state) => state.data.sets.find((set) => set.id === state.data.active) || null,
    // Which axes are log (Phase 7a): framing a data set then counts only values above 0.
    logAxes: () => {
      const { settings } = store.get();
      return { positiveX: settings.xAxis === 'log', positiveY: settings.yAxis === 'log' };
    },
    rerender, addSet, deleteSet,
    focusFirstCell: () => tableView.focusFirstCell(),
  };
  dp.digitiser = createDigitiser({
    getAxes: () => {
      const { settings } = store.get();
      return { xLog: settings.xAxis === 'log', yLog: settings.yAxis === 'log' };
    },
    onDone: (pts, name) => importView.addDigitised(pts, name),
  });
  const importView = createImportView(dp);
  const setView = createSetView(dp);
  const tableView = createTableView(dp);

  // ---- set chips ------------------------------------------------------------------------
  const setBar = h('div', { class: 'set-bar', role: 'group', 'aria-label': 'Data sets' });
  const addChip = h('button', { type: 'button', class: 'chip add-chip', onClick: () => importView.openChooser() }, '+ Add data');

  const setBox = h('section', { class: 'set-box' },
    setView.setHead, setView.metaLine, setView.refLine, setView.displayBox, setView.statsCard, fitPanel ? fitPanel.el : '', tableView.tableBox);
  const wrap = h('div', { class: 'data' }, setBar, importView.startBox, importView.importBox, setBox);
  root.replaceChildren(wrap);

  // ---- actions -------------------------------------------------------------------------------
  function rerender() {
    if (dp.latest) render(dp.latest);
  }

  function addSet(name, points, extra) {
    const state = store.get();
    if (state.data.sets.length >= MAX_SETS) {
      importView.showStartError(`You can have up to ${MAX_SETS} data sets. Delete one to add another.`);
      return null;
    }
    let id = 0;
    updateData((d) => {
      id = d.nextId;
      const color = nextColor(usedColors(store.get()));
      const set = newDataSet(id, color, name, points, extra);
      return { ...d, sets: [...d.sets, set], nextId: id + 1, active: id };
    });
    return id;
  }

  function deleteSet(id) {
    tableView.forgetSet(id);
    updateData((d) => {
      const i = d.sets.findIndex((s) => s.id === id);
      const sets = d.sets.filter((s) => s.id !== id);
      const next = sets[Math.min(i, sets.length - 1)];
      return { ...d, sets, active: next ? next.id : null };
    });
  }

  // ---- rendering ---------------------------------------------------------------------------
  function renderChips(state) {
    const sets = state.data.sets;
    const key = sets.map((s) => `${s.id}|${s.color}|${s.hidden}`).join(',');
    if (setBar.dataset.key !== key) {
      setBar.dataset.key = key;
      setBar.replaceChildren(...sets.map((set) => {
        const b = h('button', {
          type: 'button', class: `chip set-chip${set.hidden ? ' is-hidden' : ''}`, 'aria-pressed': 'false',
          dataset: { id: String(set.id) }, onClick: () => {
            dp.imp = null;
            dp.choosing = false;
            updateData((d) => ({ ...d, active: set.id }));
          },
        }, h('span', { class: 'chip-dot', style: `--dot: ${set.color}` }), h('span', { class: 'chip-name' }));
        return b;
      }), addChip);
    }
    for (const b of setBar.querySelectorAll('.set-chip')) {
      const set = sets.find((s) => String(s.id) === b.dataset.id);
      if (!set) continue;
      setText(b.querySelector('.chip-name'), set.name || `Data ${set.id}`);
      b.setAttribute('aria-pressed', String(set.id === state.data.active && !dp.imp && !dp.choosing));
    }
    addChip.setAttribute('aria-pressed', String(!!dp.imp || dp.choosing));
    setHidden(addChip, sets.length === 0 && !dp.imp);
    setHidden(setBar, sets.length === 0);
  }

  function renderSet(state, set) {
    setView.render(state, set);
    tableView.render(set);
    if (fitPanel) fitPanel.render(state, set);
    tableView.renderTable(set);
  }

  function render(state) {
    dp.latest = state;
    const sets = state.data.sets;
    const set = dp.activeSet(state);
    const mode = dp.imp ? 'import' : dp.choosing || !set ? 'start' : 'set';
    renderChips(state);
    setHidden(importView.startBox, mode !== 'start');
    setHidden(importView.startCancel, sets.length === 0);
    setHidden(importView.importBox, mode !== 'import');
    setHidden(setBox, mode !== 'set');
    if (mode === 'import') importView.render();
    if (mode === 'set') renderSet(state, set);
    if (mode !== 'start') importView.startError.hidden = true;
  }

  return {
    render,
    openFile: (file) => importView.openFile(file),
    openImage: (file, name) => importView.openImage(file, name),
    isDigitising: () => dp.digitiser.isOpen(),
    startPaste: () => importView.startPaste(),
    pasteText: (text) => importView.pasteText(text),
  };
}
