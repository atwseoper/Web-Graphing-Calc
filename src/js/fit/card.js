// What a fit's card in the Data tab says (Phase 13c, D80): values rounded to the
// precision their errors justify, the parameter table, the statistics line, the details
// and the tab-separated results. Pure, so it can be tested in Node; ui/fit-panel.js
// renders it.
import { formatNumber } from '../expr/format.js';
import { formatCell } from '../data/number.js';
import { paramLabel, equationText, centredEquationText } from './models.js';

const MINUS = '−';

// Significant figures a value deserves given its standard error (two figures of the
// error): 1.00212 ± 0.00043. Without an error estimate, 6 figures.
export function estimateDigits(v, se) {
  if (!(se > 0) || !Number.isFinite(se) || !Number.isFinite(v)) return 6;
  const mag = v === 0 ? Math.floor(Math.log10(se)) : Math.floor(Math.log10(Math.abs(v)));
  return Math.min(15, Math.max(2, mag - Math.floor(Math.log10(se)) + 2));
}
export function formatEstimate(v, se) {
  if (!Number.isFinite(v)) return formatNumber(v);
  return formatNumber(v, estimateDigits(v, se));
}
export const formatSe = (se) => (Number.isFinite(se) ? formatNumber(se, 2) : '–');
export const formatStat = (v, sig = 5) => (Number.isFinite(v) ? formatNumber(v, sig) : '–');

// The parameter table: { head, rows } with one row per parameter, in the model's order.
// With no degrees of freedom left there are no errors, so those columns are empty.
export function paramTable(r) {
  const hints = r.model.hints || {};
  const noErr = r.dof === 0;
  return {
    head: ['', 'Value', noErr ? '' : '± SE', noErr ? '' : '95% interval'],
    rows: r.model.params.map((p, k) => ({
      name: paramLabel(p),
      hint: hints[p] || '',
      value: formatEstimate(r.values[k], r.se[k]),
      se: noErr ? '' : formatSe(r.se[k]),
      interval: noErr ? '' : `${formatEstimate(r.ci[k][0], r.se[k])} … ${formatEstimate(r.ci[k][1], r.se[k])}`,
    })),
  };
}

// The statistics line: [label, value] pairs.
export function statItems(r) {
  const items = [['n', String(r.n)]];
  if (r.weighted) items.push(['χ²', formatStat(r.chi2)], ['χ²/dof', formatStat(r.chi2red, 4)], ['P(χ²)', formatStat(r.pValue, 3)]);
  items.push(['R²', formatStat(r.r2, 6)]);
  if (r.dof > 0 && r.p > 1) items.push(['adj. R²', formatStat(r.adjR2, 6)]);
  items.push(['RMSE', formatStat(r.rmse, 4)]);
  if (r.dof > 0 && !r.weighted) items.push(['s', formatStat(r.s, 4)]);
  return items;
}

// Correlations of 0.95 or more (in size) are marked: those parameters trade off.
export const HIGH_CORRELATION = 0.95;

// The details section: { lines, corr } where corr is null for a single parameter or no
// degrees of freedom, else { names, cells } with cells[i][j] = { text, high } for j ≤ i
// (the upper triangle is left empty) and a note when any pair is highly correlated.
export function detailsContent(r) {
  const lines = [
    `Model: ${r.model.formula}`,
    `Method: ${r.method}${r.iterations ? `, ${r.iterations} iterations` : ''}`,
    `${r.n} points, ${r.p} parameters, ${r.dof} degrees of freedom`,
  ];
  if (r.dof > 0) {
    lines.push(r.weighted
      ? `Weighted by 1/σy². Errors use the σy values as given; 95% intervals are ±${formatNumber(r.q, 4)} SE.`
      : `95% intervals are ±${formatNumber(r.q, 4)} SE (Student t, ${r.dof} degrees of freedom).`);
  }
  const p = r.model.params;
  if (!(p.length > 1 && r.dof > 0)) return { lines, corr: null };
  const high = (i, j) => i !== j && Math.abs(r.corr[i][j]) > HIGH_CORRELATION;
  const cells = p.map((_, i) => p.map((__, j) => (j > i ? { text: '', high: false } : { text: formatNumber(r.corr[i][j], 3), high: high(i, j) })));
  const note = p.some((_, i) => p.some((__, j) => high(i, j)))
    ? 'Correlations near ±1 mean those parameters trade off against each other, so their individual errors are large.' : '';
  return { lines, corr: { names: p.map(paramLabel), cells, note } };
}

// The fitted equation with each value rounded to the precision its error justifies.
// ("Add to graph" uses the full-precision equation.)
export function displayEquation(r) {
  try {
    if (r.centred) {
      const { c, values, se } = r.centred;
      return centredEquationText(c, values.map((v, k) => Number(v.toPrecision(estimateDigits(v, se[k])))));
    }
    const rounded = r.values.map((v, k) => Number(v.toPrecision(estimateDigits(v, r.se[k]))));
    return equationText(r.model, rounded);
  } catch {
    return r.equation;
  }
}

// Equation text for display: proper minus signs, multiplication dots and ×10^ for
// exponents.
export function prettyEquation(text) {
  if (!text) return '';
  return text.replace(/(\d)e([-+]?\d)/g, '$1E$2').replace(/-/g, MINUS).replace(/\*/g, '·').replace(/E(−?\d)/g, '×10^$1');
}

// Tab-separated results for pasting into a spreadsheet, using the data set's decimal
// separator.
export function resultsText(r, set) {
  const d = set.decimal || 'point';
  const n = (v) => (Number.isFinite(v) ? formatCell(v, d) : '');
  const lines = [
    ['Data set', set.name],
    ['Model', r.model.formula],
    ['Fitted equation', r.equation || ''],
    ['Method', r.method],
    [],
    ['Parameter', 'Value', 'Standard error', '95% lower', '95% upper'],
    ...r.model.params.map((p, k) => [paramLabel(p), n(r.values[k]), n(r.se[k]), n(r.ci[k][0]), n(r.ci[k][1])]),
    [],
    ['Points', String(r.n)],
    ['Degrees of freedom', String(r.dof)],
    ['R²', n(r.r2)],
    ['Adjusted R²', n(r.adjR2)],
    ['RMSE', n(r.rmse)],
  ];
  if (r.weighted) lines.push(['χ²', n(r.chi2)], ['χ²/dof', n(r.chi2red)], ['P(χ²)', n(r.pValue)]);
  else lines.push(['Residual standard deviation', n(r.s)]);
  return `${lines.map((l) => l.join('\t')).join('\n')}\n`;
}
