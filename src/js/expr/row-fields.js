// What a row of the Graph tab shows under its text (moved out of ui/expr-list.js in Phase
// 14b): the status line, the names offered as sliders, which extras the row has (table,
// analysis, range, cobweb), the table of values, and the steps of a playing slider. Worked
// out here without the DOM so it can be tested in Node; ui/rows/ puts it on the page.
import { formatNumber } from './format.js';
import { fieldValue } from './panel.js';
import { snapToStep } from './slider.js';
import { niceStep } from '../plot/viewport.js';
import { cobwebSteps } from '../numerics/cobweb.js';

export const TABLE_ROWS = 10;
export const SLIDER_SWEEP_MS = 4000; // a playing slider crosses its whole range in this time

// A list typed as plain numbers, L = [1, 2, 3], doesn't repeat itself under the row.
const PLAIN_LIST = /^\s*(?:[A-Za-z](?:_\w+)?\s*=\s*)?\[\s*(?:[-−]?\s*(?:\d+\.?\d*|\.\d+)(?:\s*,\s*[-−]?\s*(?:\d+\.?\d*|\.\d+))*)?\s*\]\s*$/;
// a = 2: a slider shows the value, so the status line doesn't.
const PLAIN_NUMBER = /^\s*[^=]+=\s*[-−]?\s*[\d.]+\s*$/;

// The status line under a row: { text, cls } with cls 'is-error', 'is-value' or ''.
// editing: the row is being typed in, so an error isn't shown yet.
export function statusLine(row, r, editing) {
  if (r.kind === 'error' && !editing) return { text: r.error.message, cls: 'is-error' };
  if (r.kind === 'value') return { text: `= ${formatNumber(r.value)}`, cls: 'is-value' };
  if ((r.kind === 'variable' || r.kind === 'start') && !PLAIN_NUMBER.test(row.text)) {
    return { text: `= ${formatNumber(r.value)}`, cls: 'is-value' };
  }
  if (r.kind === 'sequence') return { text: `Sequence from ${r.param} = ${r.lowest}`, cls: '' };
  return { text: '', cls: '' };
}

// Names to offer as sliders ("Add slider: k"): those an error says aren't defined.
export function sliderNames(r, editing) {
  return r.kind === 'error' && !editing && r.error.missing ? r.error.missing : [];
}

// Does the row show its list's elements (D61)? Not for a list typed as plain numbers.
export function showsList(row, r) {
  return r.kind === 'list' && !PLAIN_LIST.test(row.text);
}

// The kind of curve a row draws (a family's members' kind), and whether it has a range of
// θ or t.
export function curveKindOf(r) {
  return r.kind === 'family' ? r.of : r.kind;
}
export function hasDomain(r) {
  const k = curveKindOf(r);
  return k === 'polar' || k === 'parametric';
}

// Rows with a table of values, and with an analysis panel.
export function isTableable(r) {
  return r.kind === 'cartesian' || r.kind === 'cartesian-x' || (r.kind === 'function' && !!r.f) || r.kind === 'sequence';
}

// Sequences (Phase 9b): can the row be plotted as a sequence, and can it show a cobweb?
export function sequenceOptions(r) {
  return {
    canToggle: r.kind === 'cartesian' || (r.kind === 'function' && !!r.params && r.params.length === 1),
    canCobweb: r.kind === 'sequence' && !!r.cobweb,
  };
}

// The cobweb's steps field: { steps, error } where error is the message to show ('' when
// it is fine or empty).
export function cobwebField(analysis, row) {
  const steps = cobwebSteps(fieldValue(analysis, row.cobwebN));
  const bad = steps.error || (row.cobwebN.trim() && fieldValue(analysis, row.cobwebN) === null);
  return { steps, error: bad ? steps.error || 'Steps must be a whole number from 1 to 500' : '' };
}

// The table of values: { inVar, outVar, startPlaceholder, error, rows: [[in, out]] } with
// the numbers as text.
export function tableField(row, r, analysis, n = TABLE_ROWS) {
  const seq = r.kind === 'sequence';
  const param = seq ? r.param : r.kind === 'function' && r.params ? r.params[0] : 'x';
  const inVar = r.kind === 'cartesian-x' ? 'y' : param;
  const outVar = r.kind === 'cartesian-x' ? 'x' : r.kind === 'function' || seq ? `${r.name}(${param})` : 'y';
  const startPlaceholder = seq ? String(r.lowest) : '0';
  const start = row.tableStart.trim() ? analysis.evaluate(row.tableStart) : { value: seq ? r.lowest : 0 };
  const step = row.tableStep.trim() ? analysis.evaluate(row.tableStep) : { value: 1 };
  const error = start.error ? `Start: ${start.error.message}` : step.error ? `Step: ${step.error.message}` : '';
  const rows = [];
  if (!error) {
    for (let k = 0; k < n; k++) {
      const v = start.value + k * step.value;
      rows.push([formatNumber(v), formatNumber(r.f(v))]);
    }
  }
  return {
    inVar, outVar, startPlaceholder, error, rows,
  };
}

// A tapped coordinate rounded to about a pixel, given the pixels per unit there.
export function roundToPixel(v, scale) {
  const step = niceStep(2 / scale);
  const decimals = Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
  return Number((Math.round(v / step) * step).toFixed(Math.min(decimals, 12)));
}

// One frame of a playing slider (D39): moves p ({ pos, dir, last }) on by the time since
// the last frame (at most 100 ms), bouncing at the ends, and returns the value to show,
// snapped to the step.
export function sliderPlayStep(p, now, lo, hi, step) {
  const dt = p.last ? Math.min(100, now - p.last) : 0;
  p.last = now;
  if (!(p.pos >= lo && p.pos <= hi)) p.pos = Math.min(hi, Math.max(lo, p.pos));
  p.pos += (p.dir * (hi - lo) * dt) / SLIDER_SWEEP_MS;
  if (p.pos >= hi) { p.pos = hi; p.dir = -1; }
  if (p.pos <= lo) { p.pos = lo; p.dir = 1; }
  return Math.min(hi, Math.max(lo, snapToStep(p.pos, lo, step)));
}
