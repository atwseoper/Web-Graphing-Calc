// Entry point: wires state, analysis and the UI together.
import { createStore } from './state/store.js';
import { loadWithCuts, saveChecked } from './state/persist.js';
import { analyse } from './expr/model.js';
import { createGraphView } from './ui/graph-view.js';
import { createExprList } from './ui/expr-list.js';
import { createKeypad } from './ui/keypad.js';
import { createSheet } from './ui/sheet.js';
import { createCalcPanel } from './ui/calc-panel.js';
import { createSolvePanel } from './ui/solve-panel.js';
import { createDataPanel } from './ui/data-panel.js';
import { createFitPanel } from './ui/fit-panel.js';
import { createFitCache } from './fit/cache.js';
import { runFit } from './fit/run.js';
import { createWorkerClient } from './ui/worker-client.js';
import { WORKING_MS } from './ui/working.js';
import { createHelp } from './ui/help.js';
import { symbolShortcut } from './expr/shortcuts.js';
import { newRow, nextColor } from './state/defaults.js';
import { createSettings } from './ui/settings.js';
import { ICONS } from './ui/icons.js';
import { debounce } from './ui/dom.js';
import { createHistory, applySnapshot } from './state/history.js';
import { isExpr, normalizeRows, sameForAnalysis } from './state/rows.js';
import { decodeShare, openProject, shareValueFromHash, projectSummary } from './state/share.js';
import { createShareMenu } from './ui/share-menu.js';
import { showToast } from './ui/toast.js';
import { createStorageStatus } from './ui/storage-status.js';
import { createConfirm } from './ui/confirm.js';
import { setUpInstall } from './ui/install.js';
import { setUpOffline } from './ui/offline.js';
import { createPointDrag } from './ui/point-drag.js';
import { createSecantPlayer } from './ui/secant-play.js';
import { createCobwebPlayer } from './ui/cobweb-play.js';
import { openExample, frameView } from './state/examples.js';
import { MAX_ROWS, anyCut, cutText } from './state/limits.js';

const $ = (id) => document.getElementById(id);

// ---- state ----------------------------------------------------------------------------
const storage = (() => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
})();
// Work saved before Phase 12 can be over the size limits: what was cut is said once the
// page is up (below), never silently (D68).
const loaded = loadWithCuts(storage || { getItem: () => null });
const store = createStore(loaded.state);
// The data is read when it's needed, so the Calc and Solve tabs always see the current
// data sets; rows that use columns are worked out again when the data changes (below).
const currentData = () => store.get().data;
let analysis = analyse(store.get().rows, store.get().settings, currentData);
// Rows that use a data set's columns (D_1.x, Phase 9a-2) are worked out again as the data changes.
const COLUMN_REF = /[Dd](?:_\w+)?\.[xy]/;
const usesColumns = (state) => state.rows.some((r) => isExpr(r) && COLUMN_REF.test(r.text))
  || state.data.sets.some((set) => set.fits.some((f) => f.model === 'custom' && COLUMN_REF.test(f.custom)));
const getAnalysis = () => analysis;
// Non-linear fits and the Solve tab run in a Web Worker (Phase 14c, D89), so typing never
// waits for them; their previous results stay on screen meanwhile.
const worker = createWorkerClient();
let fitTimer = 0;
const refreshFits = () => {
  clearTimeout(fitTimer);
  dataPanel.render(store.get());
  graph.requestDraw();
};
const fitCache = createFitCache(runFit, {
  worker,
  getState: () => store.get(),
  onChange: refreshFits,
  // Fade the fits still being worked on once they have taken a moment (ui/working.js).
  onStart: () => {
    clearTimeout(fitTimer);
    fitTimer = setTimeout(refreshFits, WORKING_MS + 20);
  },
});
// Fits drawn on the graph: those of visible data sets, with a result.
// Fits are drawn over a data set's points, not over its histogram or box plot (Phase 7b).
const getFits = () => fitCache.all(store.get(), analysis)
  .filter(({ set, fit, result }) => !set.hidden && !fit.hidden && result && result.f && (set.display || 'scatter') === 'scatter');

// Auto-save, 400 ms after the last change. A save that fails (storage full or refused) or
// that is near the limit is said, with “Save project file” (Phase 12b, D77); shareMenu is
// made below, before any save can happen.
let storageStatus = null;
const persist = debounce(() => {
  const state = store.get();
  const result = saveChecked(storage, state);
  if (storageStatus) storageStatus.update(result, state);
}, 400);
window.addEventListener('pagehide', () => persist.flush());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') persist.flush();
});

// ---- icons in static markup -------------------------------------------------------------
for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = ICONS[el.dataset.icon];

// ---- components ----------------------------------------------------------------------------
// Dragging points (Phase 6a): a whole drag is one undo step. undoHistory is created
// below; these run only once a drag starts.
const pointDrag = createPointDrag({
  store, getAnalysis,
  history: { beginGroup: () => undoHistory.beginGroup(), endGroup: () => undoHistory.endGroup() },
});
const secantPlayer = createSecantPlayer(); // secant → tangent play button (Phase 6b)
const cobwebPlayer = createCobwebPlayer(); // cobweb diagram play button (Phase 9b)
// Implicit curves, inequalities' regions and families are sampled in a second worker
// (Phase 16, D91), so a long fit or solve never holds up the graph. Its jobs are never
// abandoned: a picture a moment old is better than none (ui/worker-client.js).
const drawWorker = createWorkerClient({ abandon: false });
const graph = createGraphView({
  canvas: $('graph-canvas'), store, getAnalysis, getFits, pointDrag, secantPlayer, cobwebPlayer, drawWorker,
});
$('btn-zoom-in').addEventListener('click', () => graph.zoomBy(1.5));
$('btn-zoom-out').addEventListener('click', () => graph.zoomBy(1 / 1.5));
$('btn-home').addEventListener('click', () => graph.home());
$('btn-fit').addEventListener('click', () => graph.fit());

// Deleting a folder that has rows asks whether to keep them (D74).
const folderConfirm = createConfirm({ backdrop: $('folder-confirm') });
const rowLimitToast = () => showToast(`${MAX_ROWS} rows is the limit, so nothing more can be added. Delete some rows to add others.`, { ms: 8000 });
const exprList = createExprList({
  listEl: $('expr-list'),
  addBtn: $('btn-add-row'),
  addNoteBtn: $('btn-add-note'),
  addFolderBtn: $('btn-add-folder'),
  limitEl: $('row-limit'),
  onLimit: rowLimitToast,
  store,
  graph,
  secantPlayer,
  cobwebPlayer,
  confirm: folderConfirm.ask,
});
secantPlayer.onChange(() => {
  graph.requestDraw();
  exprList.refresh();
});
cobwebPlayer.onChange(() => {
  graph.requestDraw();
  exprList.refresh();
});
// Dragging a point stops its sliders playing, as dragging a slider does (D39).
pointDrag.onStart((rowIds) => rowIds.forEach((id) => exprList.stopPlaying(id)));

// "Show on graph" from the Solve tab: add the rows (unless they are already there), switch
// to the graph, frame the solutions and select the first curve so its points show.
function showOnGraph(result) {
  let firstId = null;
  let full = false;
  store.update((s) => {
    const rows = [...s.rows];
    let nextId = s.nextId;
    // New rows go before any blank rows at the end of the list.
    let at = rows.length;
    while (at > 0 && isExpr(rows[at - 1]) && !rows[at - 1].text.trim()) at--;
    for (const text of result.graph) {
      const i = rows.findIndex((r) => isExpr(r) && r.text.trim() === text);
      if (i >= 0) {
        if (rows[i].hidden) rows[i] = { ...rows[i], hidden: false };
        if (firstId === null) firstId = rows[i].id;
        continue;
      }
      if (rows.length >= MAX_ROWS) { // the list is full (Phase 12a)
        full = true;
        break;
      }
      const row = newRow(nextId++, nextColor(rows), text);
      rows.splice(at++, 0, row);
      if (firstId === null) firstId = row.id;
    }
    return {
      ...s, rows: normalizeRows(rows), nextId, ui: { ...s.ui, tab: 'graph' },
    };
  });
  if (result.frame) graph.frameX(result.frame[0], result.frame[1]);
  if (firstId !== null) graph.select(firstId);
  if (full) rowLimitToast();
}

graph.onViewChange(debounce(() => exprList.refresh(), 250));
// A row that ran out of Σ/Π work while being drawn says so under it (Phase 12a), and one
// whose picture is taking a moment says "Working…" (Phase 16).
graph.onWorkWarnings(() => exprList.refresh());
graph.onDrawingChange(() => exprList.refresh());
// Short graph area (sheet pulled up): zoom buttons in a row so they clear the top ones.
new ResizeObserver(([entry]) => {
  $('graph').classList.toggle('is-short', entry.contentRect.height < 330);
}).observe($('graph'));
graph.onSweepChange(() => exprList.refresh());

// Opening a built-in example (Phase 10b, D73): one undoable step, no trust dialog (D47),
// framed on what it shows.
function openBuiltInExample(ex) {
  const r = openExample(store.get(), ex);
  if (!r.state) return;
  applyOpened({ ...r.state, view: null }, `Opened the example “${ex.title}”${shiftedNote(r)}`);
  const vp = graph.viewport();
  if (ex.frame && vp) graph.useView(frameView(ex.frame, vp.width, vp.height, ex.equal));
}
const help = createHelp({
  backdrop: $('help'), openBtn: $('btn-help'), getTab: () => store.get().ui.tab, onOpenExample: openBuiltInExample,
});
// The empty list's hint links to the gallery.
$('btn-examples-hint').addEventListener('click', () => help.open('examples'));
const examplesHint = $('examples-hint');
const isBlank = (state) => !state.data.sets.length && state.rows.every((r) => isExpr(r) && !r.text.trim());

const solvePanel = createSolvePanel({
  root: $('tab-solve'), store, getAnalysis, onShowOnGraph: showOnGraph, worker,
});

const fitPanel = createFitPanel({
  store, getAnalysis, fitCache, onSendToGraph: (equation) => showOnGraph({ graph: [equation] }),
});
const dataPanel = createDataPanel({
  root: $('tab-data'), store, getAnalysis, fitPanel, onFrame: (bounds) => graph.frameBounds(bounds),
});

const calc = createCalcPanel({
  historyEl: $('calc-history'), input: $('calc-input'), equalsBtn: $('calc-equals'),
  clearBtn: $('calc-clear'), emptyEl: $('calc-empty'), countEl: $('calc-count'), store, getAnalysis,
});

const buildMeta = document.querySelector('meta[name="build-info"]');
const isBuilt = !!buildMeta && !buildMeta.content.startsWith('__');
const buildInfo = isBuilt ? buildMeta.content : 'development build';
const settings = createSettings({ popover: $('settings'), toggleBtn: $('btn-settings'), store, buildInfo });

// ---- undo / redo --------------------------------------------------------------------------
const undoHistory = createHistory();
let restoring = false;
const undoBtn = $('btn-undo');
const redoBtn = $('btn-redo');

function restore(snap) {
  if (!snap) return false;
  restoring = true;
  try {
    store.update((s) => applySnapshot(s, snap));
  } finally {
    restoring = false;
  }
  return true;
}
const undo = () => restore(undoHistory.undo(store.get()));
const redo = () => restore(undoHistory.redo(store.get()));
for (const [btn, fn] of [[undoBtn, undo], [redoBtn, redo]]) {
  btn.addEventListener('pointerdown', (e) => e.preventDefault()); // keep focus (and the keypad) where it is
  btn.addEventListener('click', fn);
}

// Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z and Ctrl+Y. Inputs whose text isn't part of the saved
// work (the Calc line, the paste box) keep the browser's own undo.
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const k = e.key.toLowerCase();
  const isUndo = k === 'z' && !e.shiftKey;
  const isRedo = (k === 'z' && e.shiftKey) || (k === 'y' && e.ctrlKey && !e.shiftKey);
  if (!isUndo && !isRedo) return;
  const t = e.target;
  if (t instanceof HTMLElement && t.closest('[data-native-undo]')) return;
  e.preventDefault();
  if (isUndo) undo();
  else redo();
}, true);

// ---- share, save and open -------------------------------------------------------------------
// Said when an opened project's list positions were converted to this device's setting
// (D61), and when it was over the size limits and had parts cut (Phase 12a, D68).
function shiftedNote(r) {
  let note = '';
  if (r.shifted) note += ` · list positions now count from ${store.get().settings.listIndex === '0' ? '0' : '1'}`;
  if (anyCut(r.cuts)) note += ` · cut to fit the size limits: ${cutText(r.cuts)}`;
  return note;
}

function applyOpened(next, message, opened = null) {
  undoHistory.seal();
  store.update(() => next);
  undoHistory.seal();
  graph.useView(next.view);
  // A toast that lists what was cut stays long enough to read.
  showToast(message, { action: { label: 'Undo', onClick: undo }, ms: opened && anyCut(opened.cuts) ? 15000 : 6000 });
}

const shareMenu = createShareMenu({
  popover: $('share-menu'), toggleBtn: $('btn-share'), store, graph, getAnalysis, getFits, onOpen: applyOpened, shiftedNote,
});
storageStatus = createStorageStatus({ saveProjectFile: () => shareMenu.saveProjectFile() });

// A shared link asks before it replaces anything (D47): the project is decoded and
// checked, then the dialog shows a summary; only Open applies it. Project files the user
// picks themselves open without asking.
const shareConfirm = createConfirm({ backdrop: $('share-confirm') });
let linkSeq = 0;

async function openFromHash() {
  const value = shareValueFromHash(location.hash);
  if (!value) return;
  // Take the project out of the address bar, so reloading (or Cancel) doesn't leave it there.
  try {
    history.replaceState(null, '', location.pathname + location.search);
  } catch { /* file: URLs in some browsers */ }
  const seq = ++linkSeq;
  let json;
  let checked;
  try {
    json = await decodeShare(value);
    checked = openProject(store.get(), json);
    if (checked.error) throw new Error(checked.error);
  } catch (err) {
    if (seq !== linkSeq) return;
    const msg = err && err.message && /version|project/.test(err.message) ? err.message : 'This link is damaged or incomplete, so it couldn’t be opened.';
    showToast(msg, { ms: 9000 });
    return;
  }
  if (seq !== linkSeq) return; // a newer link arrived while this one was decoding
  folderConfirm.cancel(); // one question at a time: a folder's delete question is cancelled
  // The summary is counts only, never text from the project; so is what an over-size link
  // would lose (Phase 12a).
  const cut = cutText(checked.cuts);
  const answer = await shareConfirm.ask({
    title: 'Open a shared project?',
    lead: 'This link holds graphs and data from someone else. Only open it if you trust where it came from.',
    text: `It contains ${projectSummary(checked.state)}.`,
    warning: cut ? `It’s over the size limits, so opening it cuts it down: ${cut}.` : '',
    note: 'Opening it replaces what’s on screen. You can undo this.',
    actions: [{ label: 'Cancel', value: 'cancel' }, { label: 'Open', value: 'open', kind: 'primary' }],
  });
  if (answer !== 'open') return; // Cancel, Escape, the backdrop, or a newer link
  // Merge with the work as it is now (it may have changed while the dialog was open).
  const r = openProject(store.get(), json);
  if (r.state) applyOpened(r.state, `Opened a shared graph${shiftedNote(r)}`, r);
}
window.addEventListener('hashchange', openFromHash);
setUpInstall();
setUpOffline({ isBuilt, beforeReload: () => persist.flush() });

const panel = $('panel');
createSheet({ panel, handle: $('sheet-handle') });

// ---- keypad ------------------------------------------------------------------------------
const keypadEl = $('keypad');
const coarse = window.matchMedia('(pointer: coarse)');
let activeInput = null;
let systemKeyboard = false;

function keypadWanted() {
  const mode = store.get().settings.keypad;
  return !systemKeyboard && (mode === 'always' || (mode === 'auto' && coarse.matches));
}

// inputmode="none" stops the phone keyboard opening while our keypad is in use.
function syncInputModes() {
  const mode = keypadWanted() ? 'none' : 'text';
  for (const el of document.querySelectorAll('input[data-keypad]')) {
    if (el.inputMode !== mode) el.inputMode = mode;
  }
}

function showKeypad(show) {
  if (keypadEl.hidden === !show) return;
  keypadEl.hidden = !show;
  panel.classList.toggle('keypad-open', show);
  if (show && activeInput) requestAnimationFrame(() => activeInput && activeInput.scrollIntoView({ block: 'nearest' }));
}

createKeypad({
  el: keypadEl,
  getTarget: () => activeInput,
  onHide() {
    if (activeInput) activeInput.blur();
  },
  onSystemKeyboard() {
    if (!activeInput) return;
    systemKeyboard = true;
    const target = activeInput;
    showKeypad(false);
    syncInputModes();
    target.blur();
    target.focus();
  },
});

// On-screen keypad button (mouse and keyboard devices): switches the keypad between
// "Always" and "Auto" (which means off with a mouse), and applies it straight away.
const keypadBtn = $('btn-keypad');
keypadBtn.addEventListener('pointerdown', (e) => e.preventDefault()); // keep focus in the input
keypadBtn.addEventListener('click', () => {
  const on = store.get().settings.keypad !== 'always';
  store.update((s) => ({ ...s, settings: { ...s.settings, keypad: on ? 'always' : 'auto' } }));
  systemKeyboard = false;
  syncInputModes();
  if (activeInput) showKeypad(keypadWanted());
});

// Typing shortcuts: "theta" -> θ, "pi" -> π, "<=" -> ≤, ">=" -> ≥. Runs before the
// inputs' own handlers (capture phase), only for typed text (the keypad's own input
// events have no inputType).
panel.addEventListener('input', (e) => {
  const t = e.target;
  if (!(t instanceof HTMLInputElement) || !t.hasAttribute('data-keypad')) return;
  if (!e.inputType || !e.inputType.startsWith('insert')) return;
  const caret = t.selectionStart;
  if (caret === null || caret !== t.selectionEnd) return;
  const hit = symbolShortcut(t.value.slice(0, caret));
  if (hit) t.setRangeText(hit.replacement, hit.start, caret, 'end');
}, true);

panel.addEventListener('focusin', (e) => {
  undoHistory.seal(); // a new field starts a new undo step
  const t = e.target;
  if (!(t instanceof HTMLInputElement) || !t.hasAttribute('data-keypad')) return;
  activeInput = t;
  syncInputModes();
  showKeypad(keypadWanted());
});
panel.addEventListener('focusout', (e) => {
  const next = e.relatedTarget;
  if (next instanceof HTMLInputElement && next.hasAttribute('data-keypad')) return;
  // Focus left the inputs: hide the keypad (after any keypad tap has been handled).
  setTimeout(() => {
    const a = document.activeElement;
    if (a instanceof HTMLInputElement && a.hasAttribute('data-keypad')) return;
    activeInput = null;
    systemKeyboard = false;
    showKeypad(false);
    syncInputModes();
  }, 0);
});
// Tapping the graph dismisses the keypad.
$('graph').addEventListener('pointerdown', () => {
  if (activeInput) activeInput.blur();
});

// ---- tabs ---------------------------------------------------------------------------------
const tabButtons = [...document.querySelectorAll('.tab-bar [role="tab"]')];
// Tabs that use the whole screen (no graph). Graph and Data keep the graph visible.
const FULL_PAGE_TABS = new Set(['calc', 'solve']);
const appEl = $('app');
for (const tab of tabButtons) {
  tab.addEventListener('click', () => store.update((s) => ({ ...s, ui: { ...s.ui, tab: tab.dataset.tab } })));
}
function renderTabs(state) {
  appEl.classList.toggle('full-panel', FULL_PAGE_TABS.has(state.ui.tab));
  for (const t of tabButtons) {
    const selected = t.dataset.tab === state.ui.tab;
    t.setAttribute('aria-selected', String(selected));
    t.tabIndex = selected ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !selected;
  }
}

// ---- data files: drag and drop, and pasting outside an input -------------------------------
const showDataTab = () => store.update((s) => (s.ui.tab === 'data' ? s : { ...s, ui: { ...s.ui, tab: 'data' } }));
const hasFiles = (e) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  dragDepth++;
  appEl.classList.add('is-dropping');
});
window.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) appEl.classList.remove('is-dropping');
});
window.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
});
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  appEl.classList.remove('is-dropping');
  const file = e.dataTransfer.files[0];
  if (!file || dataPanel.isDigitising()) return;
  if (/\.json$/i.test(file.name) || file.type === 'application/json') {
    shareMenu.openFile(file);
    return;
  }
  showDataTab();
  dataPanel.openFile(file);
});
document.addEventListener('paste', (e) => {
  const t = e.target;
  if (store.get().ui.tab !== 'data' || dataPanel.isDigitising() || (t instanceof HTMLElement && t.closest('input, textarea, [contenteditable]'))) return;
  // A copied image or screenshot opens in the photo digitiser (Phase 8).
  const image = e.clipboardData && [...e.clipboardData.files].find((f) => /^image\//.test(f.type));
  if (image) {
    e.preventDefault();
    dataPanel.openImage(image, 'Pasted image');
    return;
  }
  const text = e.clipboardData && e.clipboardData.getData('text/plain');
  if (!text || !text.trim()) return;
  e.preventDefault();
  dataPanel.pasteText(text);
});

// ---- render loop ---------------------------------------------------------------------------
function renderAll(state) {
  exprList.render(state, analysis);
  examplesHint.hidden = !isBlank(state);
  calc.render(state);
  solvePanel.render(state);
  dataPanel.render(state);
  settings.render(state);
  keypadBtn.setAttribute('aria-pressed', String(state.settings.keypad === 'always'));
  undoBtn.disabled = !undoHistory.canUndo();
  redoBtn.disabled = !undoHistory.canRedo();
  renderTabs(state);
  graph.requestDraw();
}

store.subscribe((state, prev) => {
  if (!restoring) undoHistory.record(prev, state);
  // Typing a note or collapsing a folder (Phase 10a) doesn't change any result.
  if (!sameForAnalysis(state.rows, prev.rows) || state.settings !== prev.settings || (state.data !== prev.data && usesColumns(state))) {
    analysis = analyse(state.rows, state.settings, currentData);
  }
  if (state.settings !== prev.settings) {
    syncInputModes();
    if (activeInput) showKeypad(keypadWanted());
  }
  renderAll(state);
  persist();
});

renderAll(store.get());
syncInputModes();
if (anyCut(loaded.cuts)) {
  showToast(`Your saved work was cut to fit the size limits: ${cutText(loaded.cuts)}.`, { ms: 15000 });
}
openFromHash();
