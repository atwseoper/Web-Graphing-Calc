// Getting data in (moved out of ui/data-panel.js in Phase 14b): the start box (open a
// file, paste, type it in, or read points off a photo with the digitiser) and the import
// preview, where the separator, decimal mark, header and columns can be changed before
// importing. What the preview says is worked out in data/panel-text.js.
//
// dp: the Data tab's shared context (see ui/data-panel.js): store, onFrame, logAxes,
// digitiser, addSet, rerender, focusFirstCell, and the state imp (an import in progress)
// and choosing (the start box is open).
import { h, setText, setHidden } from '../dom.js';
import { ICONS } from '../icons.js';
import {
  parseCsv, decodeBytes, columnStats, defaultColumns, toPoints, DELIMITERS,
} from '../../data/csv.js';
import { blankPoint, dataBounds, nameFromFile, MAX_SETS } from '../../data/table.js';
import {
  localeDecimal, fileLineText, detectedText, importProblems, importButtonText, previewOf, plural,
} from '../../data/panel-text.js';

const MAX_FILE_BYTES = 20 * 1024 * 1024;

const isImage = (file) => /^image\//.test(file.type) || /\.(jpe?g|png|gif|webp|bmp|heic|heif|avif)$/i.test(file.name || '');

function newImport(source, text, name, fileName = '', size = 0) {
  return {
    source, text, name, fileName, size,
    options: { delimiter: 'auto', decimal: 'auto', header: 'auto' },
    table: null, cols: { x: -1, y: -1, s: -1 }, points: null,
  };
}

export function createImportView(dp) {
  const { store } = dp;

  // ---- start: open a file, paste, or type ------------------------------------------------
  const fileInput = h('input', {
    type: 'file', hidden: true,
    accept: '.csv,.tsv,.txt,.dat,.tab,text/csv,text/plain,text/tab-separated-values,text/comma-separated-values,application/vnd.ms-excel',
  });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (file) openFile(file);
  });
  // Photo digitiser (Phase 8). On phones, an image picker offers the camera too.
  const imageInput = h('input', { type: 'file', hidden: true, accept: 'image/*' });
  imageInput.addEventListener('change', () => {
    const file = imageInput.files && imageInput.files[0];
    imageInput.value = '';
    if (file) openImage(file);
  });
  const startBtn = (icon, label, detail, onClick) => h('button', { type: 'button', class: 'start-btn', onClick },
    h('span', { class: 'start-icon', html: ICONS[icon] }),
    h('span', { class: 'start-text' }, h('b', {}, label), h('span', {}, detail)));
  const startCancel = h('button', { type: 'button', class: 'text-btn', onClick: () => { dp.choosing = false; dp.rerender(); } }, 'Cancel');
  const startError = h('p', { class: 'expr-status is-error data-error', hidden: true, 'aria-live': 'polite' });
  const startBox = h('section', { class: 'data-start' },
    h('p', { class: 'data-intro' }, 'Load data from a CSV file, paste cells from a spreadsheet or read points off a photo of a graph, then fit a curve to them.'),
    h('div', { class: 'start-btns' },
      startBtn('file', 'Open a file', 'CSV or text: from your phone, Drive or Downloads', () => fileInput.click()),
      startBtn('paste', 'Paste data', 'Cells copied from Sheets or Excel, or CSV text', () => startPaste()),
      startBtn('table', 'Type it in', 'Start an empty table', () => newEmptySet()),
      startBtn('camera', 'From a photo', 'A photo or screenshot of a graph: tap points to read them off', () => imageInput.click())),
    startError,
    startCancel,
    fileInput,
    imageInput);

  // ---- import preview ----------------------------------------------------------------------
  const sel = (label, onChange) => {
    const s = h('select', { class: 'data-select', 'aria-label': label });
    s.addEventListener('change', () => onChange(s.value));
    return s;
  };
  const optionsOf = (s, list, value) => {
    const key = list.map(([v, t]) => `${v}=${t}`).join('|');
    if (s.dataset.key !== key) {
      s.replaceChildren(...list.map(([v, t]) => h('option', { value: String(v) }, t)));
      s.dataset.key = key;
    }
    s.value = String(value);
  };
  const pasteArea = h('textarea', {
    class: 'paste-area', rows: 5, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off',
    'data-native-undo': '', 'aria-label': 'Data to import', placeholder: 'Paste here: cells from a spreadsheet, or lines like 1.5, 2.25',
  });
  pasteArea.addEventListener('input', () => {
    if (!dp.imp) return;
    dp.imp.text = pasteArea.value;
    reparse(true);
  });
  const fileLine = h('p', { class: 'import-file' });
  const delimSel = sel('Separator between values', (v) => { dp.imp.options.delimiter = v; reparse(false); });
  const decimalSel = sel('Decimal separator', (v) => { dp.imp.options.decimal = v; reparse(false); });
  const headerBox = h('input', { type: 'checkbox' });
  headerBox.addEventListener('change', () => { dp.imp.options.header = headerBox.checked; reparse(false); });
  const detected = h('p', { class: 'an-note import-detected', 'aria-live': 'polite' });
  const xSel = sel('Column for x', (v) => { dp.imp.cols.x = Number(v); render(); });
  const ySel = sel('Column for y', (v) => { dp.imp.cols.y = Number(v); render(); });
  const sSel = sel('Column for σy', (v) => { dp.imp.cols.s = Number(v); render(); });
  const previewTable = h('table', { class: 'data-preview' });
  const problemsBox = h('div', { class: 'import-problems', 'aria-live': 'polite' });
  const nameInput = h('input', { class: 'data-name-input', type: 'text', 'data-native-undo': '', 'aria-label': 'Name of the data set', maxlength: 60 });
  nameInput.addEventListener('input', () => { if (dp.imp) dp.imp.name = nameInput.value; });
  const importBtn = h('button', { type: 'button', class: 'primary-btn', onClick: () => finishImport() }, 'Import');
  const importCancel = h('button', { type: 'button', class: 'text-btn', onClick: () => cancelImport() }, 'Cancel');
  const importSettings = h('div', { class: 'import-grid' },
    h('label', { class: 'field-label' }, 'Values separated by', delimSel),
    h('label', { class: 'field-label' }, 'Decimal separator', decimalSel),
    h('label', { class: 'check-label' }, headerBox, 'First row is a header'));
  const importCols = h('div', { class: 'import-grid import-cols' },
    h('label', { class: 'field-label' }, 'x', xSel),
    h('label', { class: 'field-label' }, 'y', ySel),
    h('label', { class: 'field-label' }, 'σy (optional)', sSel));
  const importBody = h('div', { class: 'import-body' },
    importSettings, detected, importCols, previewTable, problemsBox,
    h('label', { class: 'field-label' }, 'Name', nameInput));
  const importBox = h('section', { class: 'import-box', 'aria-label': 'Import data' },
    h('h3', { class: 'data-h' }, 'Import data'),
    fileLine, pasteArea, importBody,
    h('div', { class: 'data-actions' }, importBtn, importCancel));

  // ---- actions -------------------------------------------------------------------------------
  function openChooser() {
    if (dp.imp) return;
    dp.choosing = true;
    startError.hidden = true;
    dp.rerender();
  }

  function showStartError(message) {
    dp.choosing = true;
    startError.textContent = message;
    startError.hidden = false;
    dp.rerender();
  }

  function newEmptySet() {
    dp.choosing = false;
    const points = Array.from({ length: 3 }, blankPoint);
    const id = dp.addSet('', points, { decimal: localeDecimal() });
    if (id === null) return;
    requestAnimationFrame(() => dp.focusFirstCell());
  }

  function startPaste() {
    dp.choosing = false;
    dp.imp = newImport('paste', '', '');
    dp.rerender();
    requestAnimationFrame(() => pasteArea.focus());
  }

  async function openImage(file, fileName = file.name) {
    if (store.get().data.sets.length >= MAX_SETS) {
      showStartError(`You can have up to ${MAX_SETS} data sets. Delete one to add another.`);
      return;
    }
    const problem = await dp.digitiser.open(file, fileName || '');
    if (problem) showStartError(problem);
  }

  // "Add points" in the digitiser: a new data set, framed on the graph.
  function addDigitised(pts, name) {
    const points = pts.map((p) => ({ x: p.x, y: p.y, s: null, off: false }));
    const id = dp.addSet(name || 'Photo', points, { decimal: localeDecimal() });
    if (id === null) return false;
    dp.choosing = false;
    dp.imp = null;
    const set = store.get().data.sets.find((st) => st.id === id);
    const b = set && dataBounds([set], dp.logAxes());
    if (b) dp.onFrame(b);
    dp.rerender();
    return true;
  }

  async function openFile(file) {
    if (isImage(file)) {
      await openImage(file);
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      showStartError(`That file is ${(file.size / 1048576).toFixed(1)} MB – the limit is ${MAX_FILE_BYTES / 1048576} MB.`);
      return;
    }
    let text;
    try {
      text = decodeBytes(new Uint8Array(await file.arrayBuffer()));
    } catch {
      showStartError(`Couldn't read ${file.name}.`);
      return;
    }
    if (/[\u0000-\u0008\u000e-\u001f]/.test(text.slice(0, 2000))) {
      showStartError(`${file.name} doesn't look like a text or CSV file. From Excel or Sheets, save or download it as CSV first.`);
      return;
    }
    dp.choosing = false;
    dp.imp = newImport('file', text, nameFromFile(file.name), file.name, file.size);
    reparse(true);
  }

  // Parse the text again. fresh: the text changed, so redetect everything and pick the
  // columns again; otherwise keep the column choices that still exist.
  function reparse(fresh) {
    const { imp } = dp;
    if (!imp) return;
    if (fresh) imp.options = { delimiter: 'auto', decimal: 'auto', header: 'auto' };
    const t = parseCsv(imp.text, imp.options);
    imp.table = t;
    const n = t.columns.length;
    if (fresh || imp.cols.y >= n || imp.cols.x >= n || imp.cols.s >= n || imp.cols.y < 0) {
      imp.cols = defaultColumns(t);
      if (!imp.name && t.header && imp.cols.y >= 0 && imp.source === 'paste' && t.columns[imp.cols.y].length > 1) imp.name = t.columns[imp.cols.y];
    }
    dp.rerender();
  }

  function cancelImport() {
    dp.imp = null;
    dp.rerender();
  }

  function finishImport() {
    const { imp } = dp;
    if (!imp || !imp.points || !imp.points.points.length) return;
    const { points } = imp.points;
    const t = imp.table;
    const colName = (k, fallback) => (k >= 0 && t.header ? t.columns[k] : fallback);
    const name = (imp.name || '').trim() || (imp.fileName ? nameFromFile(imp.fileName) : '');
    const id = dp.addSet(name, points, {
      decimal: t.decimal,
      xName: imp.cols.x < 0 ? 'n' : colName(imp.cols.x, 'x').slice(0, 40),
      yName: colName(imp.cols.y, 'y').slice(0, 40),
      hasSigma: imp.cols.s >= 0,
      // A single column of values goes in y, with x numbering the rows: histograms and
      // box plots then show y.
      histColumn: imp.cols.x < 0 ? 'y' : 'x',
    });
    if (id === null) return;
    dp.imp = null;
    const set = store.get().data.sets.find((s) => s.id === id);
    const b = set && dataBounds([set], dp.logAxes());
    if (b) dp.onFrame(b);
    dp.rerender();
  }

  // Text pasted onto the Data tab (outside any input): straight into the import preview.
  function pasteText(text) {
    dp.choosing = false;
    dp.imp = newImport('paste', text, '');
    reparse(true);
  }

  // ---- rendering ---------------------------------------------------------------------------
  function render() {
    const { imp } = dp;
    if (!imp) return;
    const t = imp.table;
    const isPaste = imp.source === 'paste';
    setHidden(pasteArea, !isPaste);
    if (isPaste && pasteArea.value !== imp.text) pasteArea.value = imp.text;
    setHidden(fileLine, isPaste);
    if (!isPaste) setText(fileLine, fileLineText(imp.fileName, imp.size));
    if (document.activeElement !== nameInput) nameInput.value = imp.name;

    const hasText = imp.text.trim().length > 0;
    setHidden(importBody, !hasText);
    if (!hasText || !t) {
      importBtn.disabled = true;
      setText(importBtn, 'Import');
      return;
    }
    optionsOf(delimSel, [['auto', 'Automatic'], ...DELIMITERS], imp.options.delimiter);
    optionsOf(decimalSel, [['auto', 'Automatic'], ['point', 'Point: 1.5'], ['comma', 'Comma: 1,5']], imp.options.decimal);
    headerBox.checked = t.header;

    const stats = columnStats(t);
    const colLabel = (c) => `${c.name}${c.numbers ? '' : ' (no numbers)'}`;
    const cols = stats.map((c) => [c.index, colLabel(c)]);
    optionsOf(xSel, [[-1, 'Row number (1, 2, 3 …)'], ...cols], imp.cols.x);
    optionsOf(ySel, cols, imp.cols.y);
    optionsOf(sSel, [[-1, 'None'], ...cols], imp.cols.s);

    imp.points = imp.cols.y >= 0 ? toPoints(t, imp.cols) : { points: [], problems: [], truncated: false };
    const { points } = imp.points;

    setText(detected, detectedText(t));
    renderPreview(t, points);

    const { messages, list } = importProblems(t, imp.cols, imp.points);
    problemsBox.replaceChildren(...messages.map((m) => h('p', { class: 'import-problem' }, m)));
    if (list.length) problemsBox.append(h('ul', { class: 'problem-list' }, ...list.map((l) => h('li', {}, l))));
    importBtn.disabled = points.length === 0;
    setText(importBtn, importButtonText(points.length));
  }

  function renderPreview(t, points) {
    const p = previewOf(t, dp.imp.cols, points);
    previewTable.replaceChildren(
      h('thead', {}, h('tr', {}, ...p.head.map((c, i) => h('th', { class: i === 0 ? 'line-no' : '' }, i === 0 ? 'Line' : c)))),
      h('tbody', {}, ...p.rows.map((r) => h('tr', {}, h('td', { class: 'line-no' }, String(r.line)),
        ...r.cells.map((c) => (c.bad ? h('td', { class: 'is-bad' }, c.text) : h('td', {}, c.text))))),
      p.more > 0 ? h('tr', {}, h('td', { class: 'preview-more', colspan: String(p.head.length) }, `… and ${plural(p.more, 'more point')}`)) : null),
    );
  }

  return {
    startBox, startCancel, startError, importBox,
    render, openChooser, showStartError, openFile, openImage, addDigitised, startPaste, pasteText,
  };
}
