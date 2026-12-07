// What the Data tab says (moved out of ui/data-panel.js in Phase 14b): the import
// preview's summary, warnings and rows, a data set's summary lines and display note, its
// statistics, the table's cell errors, and reading a typed cell. Pure module – no DOM
// access; ui/data/ puts the text on the page.
import { DELIMITERS, MAX_POINTS } from './csv.js';
import { parseNumber, formatCell } from './number.js';
import { summary } from './table.js';
import {
  columnValues, pairs, describe, correlation, QUARTILE_NAMES,
} from './summary.js';

const DELIMITER_NAMES = Object.fromEntries(DELIMITERS);
export const PAGE_ROWS = 100;
export const PREVIEW_ROWS = 6;

export const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

// The decimal separator this browser's language uses, for new data typed in by hand.
export function localeDecimal() {
  try {
    return (1.5).toLocaleString().includes(',') ? 'comma' : 'point';
  } catch {
    return 'point';
  }
}

// ---- import ------------------------------------------------------------------------------

// "data.csv · 2.3 KB".
export function fileLineText(fileName, size) {
  return `${fileName} · ${size < 1024 ? `${size} bytes` : `${(size / 1024).toFixed(size < 10240 ? 1 : 0)} KB`}`;
}

// What was detected in the text: "comma-separated · decimal points · header row · 12 rows.
// Skipped 2 comment lines."
export function detectedText(t) {
  const parts = [
    `${DELIMITER_NAMES[t.delimiter]}-separated`,
    t.decimal === 'comma' ? 'decimal commas' : 'decimal points',
    t.header ? 'header row' : 'no header',
    plural(t.rows.length, 'row'),
  ];
  const skipped = [];
  if (t.skipped.comments) skipped.push(plural(t.skipped.comments, 'comment line'));
  if (t.skipped.preamble) skipped.push(plural(t.skipped.preamble, 'line') + ' before the table');
  return `${parts.join(' · ')}${skipped.length ? `. Skipped ${skipped.join(' and ')}.` : ''}`;
}

// Warnings under the preview: { messages, list } where list is the first few cells that
// aren't numbers (empty when there are none).
export function importProblems(t, cols, { problems, truncated }) {
  const messages = [];
  if (truncated) messages.push(`Only the first ${MAX_POINTS.toLocaleString('en-GB')} points will be imported.`);
  if (t.columns.length < 2 && cols.x < 0) messages.push('Only one column found, so x will be the row number. If the values are split wrongly, change the separator above.');
  if (!problems.length) return { messages, list: [] };
  const list = problems.slice(0, 5).map((p) => `Line ${p.line}, ${p.column}: '${p.text}'${p.reason ? ` – ${p.reason}` : ''}`);
  if (problems.length > 5) list.push(`and ${problems.length - 5} more`);
  messages.push(`${plural(problems.length, 'cell')} ${problems.length === 1 ? "isn't a number" : "aren't numbers"} and will be left blank, so you can fix ${problems.length === 1 ? 'it' : 'them'} in the table:`);
  return { messages, list };
}

// The import button's label.
export function importButtonText(n) {
  return n ? `Import ${plural(n, 'point')}` : 'Nothing to import';
}

// The preview: { head, rows: [{ line, cells: [{ text, bad }] }], more } for the rows
// behind the first few points, with the original text of cells that aren't numbers.
export function previewOf(t, cols, points, max = PREVIEW_ROWS) {
  const { x, y, s } = cols;
  const head = ['', x < 0 ? 'n' : t.columns[x], y >= 0 ? t.columns[y] : 'y'];
  if (s >= 0) head.push(t.columns[s]);
  const rows = [];
  let k = 0;
  for (const r of t.rows) {
    if (rows.length >= max || k >= points.length) break;
    const vals = [x, y, s].filter((c) => c >= 0).map((c) => r.values[c]);
    if (vals.every((v) => v === null || v === undefined)) continue;
    const p = points[k++];
    const cell = (c, v) => {
      if (c < 0) return { text: String(v), bad: false };
      const raw = r.values[c];
      if (Number.isNaN(raw)) return { text: r.cells[c], bad: true };
      return { text: v === null ? '' : formatCell(v, t.decimal), bad: false };
    };
    const cells = [cell(x, p.x), cell(y, p.y)];
    if (s >= 0) cells.push(cell(s, p.s));
    rows.push({ line: r.line, cells });
  }
  return { head, rows, more: points.length - rows.length };
}

// ---- a data set --------------------------------------------------------------------------

// "6 points · 1 left out · hidden", or for a histogram or box plot the values in its column.
export function setMetaText(set) {
  const sm = summary(set);
  const bits = [];
  if (set.display === 'histogram' || set.display === 'box') {
    // One column is on show: count its values (a single column needs no pairs).
    const col = set.histColumn === 'y' ? 'y' : 'x';
    bits.push(`${plural(columnValues(set, col).length, 'value')} of ${col === 'x' ? set.xName || 'x' : set.yName || 'y'}`);
    if (sm.off) bits.push(`${sm.off} left out`);
  } else {
    bits.push(plural(sm.used, 'point') + (sm.off || sm.incomplete ? ' used' : ''));
    if (sm.off) bits.push(`${sm.off} left out`);
    if (sm.incomplete) bits.push(`${sm.incomplete} incomplete`);
  }
  if (set.hidden) bits.push('hidden');
  return bits.join(' · ');
}

// How to use the set's columns in expressions (Phase 9a-2).
export function setRefText(set, setCount) {
  const sub = String(set.id).replace(/\d/g, (d) => '₀₁₂₃₄₅₆₇₈₉'[d]);
  const only = setCount === 1 ? ', or D.x and D.y while it is the only data set' : '';
  return `Use its columns in expressions as D${sub}.x and D${sub}.y (type D_${set.id}.x or d_${set.id}.x)${only}.`;
}

// The note under the display mode (Phase 7b); hist: the set's histogram, or null.
export function displayNoteText(set, hist) {
  const mode = set.display || 'scatter';
  const col = set.histColumn === 'y' ? 'y' : 'x';
  let note = '';
  if (mode !== 'scatter' && set.fits.length) note = 'Fits are drawn with the points only.';
  if (mode === 'histogram' && !hist) note = columnValues(set, col).length ? 'Too many bins: make the bin width larger.' : 'No values in this column yet.';
  if (mode === 'box' && !columnValues(set, col).length) note = 'No values in this column yet.';
  return note;
}

export const STAT_ROWS = [
  ['n', 'n'], ['mean', 'Mean'], ['median', 'Median'], ['sd', 'SD (sample, s)'], ['sdPop', 'SD (population, σ)'],
  ['min', 'Min'], ['q1', 'Q1'], ['q3', 'Q3'], ['max', 'Max'], ['iqr', 'IQR'], ['sum', 'Sum'],
];

// Statistics of a data set's columns: { cols: [{ name, d }], r, pairs, off }.
export function statsOf(set, method) {
  const cols = [];
  for (const c of ['x', 'y']) {
    const v = columnValues(set, c);
    if (v.length) cols.push({ name: c === 'x' ? set.xName || 'x' : set.yName || 'y', d: describe(v, method) });
  }
  const pr = pairs(set);
  return { cols, r: correlation(pr.x, pr.y), pairs: pr.x.length, off: set.points.filter((p) => p.off).length };
}

// Tab-separated statistics for pasting into a spreadsheet.
export function statsText(set, method) {
  const st = statsOf(set, method);
  const d = set.decimal || 'point';
  const n = (v) => (Number.isFinite(v) ? formatCell(v, d) : '');
  const lines = [['Data set', set.name], ['Quartiles', QUARTILE_NAMES[method]], [], ['', ...st.cols.map((c) => c.name)]];
  for (const [key, label] of STAT_ROWS) lines.push([label, ...st.cols.map((c) => (key === 'n' ? String(c.d.n) : n(c.d[key])))]);
  if (st.cols.length === 2) lines.push(['r', n(st.r)]);
  return `${lines.map((l) => l.join('\t')).join('\n')}\n`;
}

export function quartileNoteText(method) {
  return method === 'ti'
    ? 'Medians of the lower and upper halves, leaving out the median when n is odd (as a TI-84 does).'
    : 'Interpolated between values, as Excel’s QUARTILE.INC and R do.';
}

// ---- the table -----------------------------------------------------------------------------

// Read a cell: a number with either decimal separator, or an expression such as π/2
// (evaluate: the analysis's). null when empty, NaN when it isn't a number.
export function readCell(text, evaluate) {
  const t = text.trim();
  if (!t) return null;
  const v = parseNumber(t.replace(/,\s+/g, ','));
  if (!Number.isNaN(v)) return v;
  const r = evaluate(t);
  return !r.error && Number.isFinite(r.value) ? r.value : NaN;
}

// The invalid-cell notes (`${setId}:${row}:${col}` -> text) after row `row` of set
// `setId` is deleted: that row's go, and those below move up by one.
export function invalidAfterDelete(invalid, setId, row) {
  const moved = new Map();
  for (const [k, v] of invalid) {
    const [sid, r, c] = k.split(':');
    if (Number(sid) !== setId) moved.set(k, v);
    else if (Number(r) < row) moved.set(k, v);
    else if (Number(r) > row) moved.set(`${sid}:${Number(r) - 1}:${c}`, v);
  }
  return moved;
}

// The line under the table about cells that aren't numbers: first { row, col, text },
// count of such cells.
export function cellErrorText(set, first, count) {
  const name = first.col === 'x' ? set.xName : first.col === 'y' ? set.yName : `σ${set.yName}`;
  const what = first.col === 's' && !Number.isNaN(parseNumber(first.text)) ? 'must be greater than 0' : "isn't a number";
  return `Point ${first.row + 1}, ${name}: '${first.text}' ${what}${count > 1 ? ` (and ${count - 1} more cell${count > 2 ? 's' : ''})` : ''}. It is left out until fixed.`;
}

// "Show 500 more rows (612 hidden)".
export function moreRowsText(more) {
  return `Show ${plural(Math.min(more, 5 * PAGE_ROWS), 'more row')} (${more.toLocaleString('en-GB')} hidden)`;
}
