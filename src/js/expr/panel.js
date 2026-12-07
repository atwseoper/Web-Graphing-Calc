// The analysis panel under a y = f(x) or polar row (Phase 13c, D80): what each of its
// fields says, worked out here without the DOM so it can be tested in Node. Since Phase
// 14b this includes the visual calculus lines (Riemann sum, Taylor polynomial, secant).
// ui/rows/analysis-panel.js puts the results on the page.
import { formatNumber } from './format.js';
import { defaultDomain } from './model.js';
import { taylorSummary } from './taylor.js';
import { integrate } from '../numerics/integrate.js';
import { discreteSum } from '../numerics/distributions.js';

export const MINUS = '−';
export const MAX_POI_CHIPS = 12;
const POI_SHORT = { root: 'Root', max: 'Max', min: 'Min', 'y-intercept': 'y-int', intersection: '∩' };
const fmt = (v, sig = 8) => formatNumber(v, sig);

// Row kinds the graph draws.
const PLOTTABLE = new Set(['cartesian', 'cartesian-x', 'polar', 'parametric', 'point', 'function', 'implicit', 'inequality', 'slope', 'family', 'points', 'sequence']);

export function isPlottable(result) {
  return !!result && PLOTTABLE.has(result.kind) && (result.kind !== 'function' || !!result.f) && !result.domainError;
}

// y = f(x) rows (including f(x) = … definitions in x) that analysis works on.
// (A function of another letter plotted as a sequence, v(n) = 1/n, isn't: Phase 9b.)
export function isFunctionOfX(result) {
  return !!result && (result.kind === 'cartesian' || (result.kind === 'function' && !!result.f && !!result.body));
}

// Evaluate an optional number field of a row ('' -> null).
export function fieldValue(analysis, text) {
  if (!text || !text.trim()) return null;
  const r = analysis.evaluate(text);
  return !r.error && Number.isFinite(r.value) ? r.value : null;
}

// Display form of printed maths: proper minus signs (not in exponents such as 1e-7).
export function prettyMinus(text) {
  return text.replace(/(?<!\de)-/g, MINUS);
}

// A coefficient in front of x: 1 and −1 are left out (x, −x).
export function coefText(m) {
  if (m === 1) return '';
  if (m === -1) return MINUS;
  return fmt(m);
}

// The derivative line: { text, available }.
export function derivativeField(r, d) {
  const name = r.kind === 'function' ? `${r.name}′(x)` : 'dy/dx';
  if (!d) return { text: `${name}: can't be worked out here`, available: false };
  if (d.text) return { text: `${name} = ${prettyMinus(d.text)}`, available: true };
  return { text: `${name}: worked out numerically`, available: true };
}

// The value, gradient and tangent at the x typed in the "at x =" field: { text, error }
// (text '' when the field is empty).
export function valueAtField(analysis, r, d, atText) {
  if (!atText || !atText.trim()) return { text: '', error: false };
  const ev = analysis.evaluate(atText);
  if (ev.error) return { text: ev.error.message, error: true };
  const a = fieldValue(analysis, atText);
  if (a === null) return { text: '', error: false };
  const y = r.f(a);
  if (!Number.isFinite(y)) {
    return { text: `${r.kind === 'function' ? `${r.name}(x)` : 'y'} is undefined at x = ${fmt(a)}`, error: true };
  }
  const m = d ? d.f(a) : NaN;
  const lines = [`y = ${fmt(y)}`];
  if (Number.isFinite(m)) {
    lines.push(`gradient ${fmt(m)}`);
    // The intercept is rounding noise when it is that much smaller than its parts.
    let c = y - m * a;
    if (Math.abs(c) < 1e-12 * Math.max(1, Math.abs(y), Math.abs(m * a))) c = 0;
    let tangent = m === 0 ? fmt(y) : `${coefText(m)}x`;
    if (m !== 0 && c !== 0) tangent += ` ${c < 0 ? MINUS : '+'} ${fmt(Math.abs(c))}`;
    lines.push(`tangent y = ${tangent}`);
  } else {
    lines.push('no gradient here');
  }
  return { text: lines.join(' · '), error: false };
}

// An integral's result line: { text, error }.
export function integralText(res, symbol, note = '') {
  if (!res.ok) return { text: res.message, error: true };
  const err = res.error > 0 ? ` (± ${formatNumber(res.error, 2)})` : '';
  let text = `${symbol} = ${fmt(res.value, 10)}${err}`;
  if (res.message) text += ` – ${res.message}`;
  if (note) text += ` ${note}`;
  return { text, error: false };
}

// The ∫ (or, for a discrete distribution's stems, Σ over the whole numbers) field of a
// y = f(x) row: { label, text, error } with text null when either bound is empty.
export function integralField(analysis, row, r) {
  const label = r.discrete ? 'Σ from' : '∫ from';
  const bad = [row.intFrom, row.intTo].map((t) => (t && t.trim() ? analysis.evaluate(t) : null)).find((v) => v && v.error);
  if (bad) return { label, text: bad.error.message, error: true };
  const a = fieldValue(analysis, row.intFrom);
  const b = fieldValue(analysis, row.intTo);
  if (a === null || b === null) return { label, text: null, error: false };
  if (r.discrete) {
    const res = discreteSum(r.f, a, b);
    const note = res.ok ? `(x = ${res.from} to ${res.to}, ${res.terms} term${res.terms === 1 ? '' : 's'})` : '';
    return { label, ...integralText({ ...res, error: 0 }, 'Σ', res.terms ? note : '(no whole numbers in this range)') };
  }
  return { label, ...integralText(integrate(r.f, a, b), '∫', '') };
}

// The area field of a polar row, ½∫r² dθ, over the typed range or else the row's domain:
// { fromPlaceholder, toPlaceholder, text, error }.
export function polarAreaField(analysis, row, r) {
  const def = defaultDomain(analysis.angle);
  const a = fieldValue(analysis, row.intFrom) ?? r.domain.min;
  const b = fieldValue(analysis, row.intTo) ?? r.domain.max;
  const k = analysis.angle === 'deg' ? Math.PI / 180 : 1;
  const res = integrate((t) => {
    const rad = r.f(t);
    return 0.5 * rad * rad * k;
  }, a, b);
  const fullTurn = analysis.angle === 'deg' ? 360 : 2 * Math.PI;
  const note = b - a > fullTurn + 1e-9 ? 'The range is more than a full turn, so overlapping parts are counted more than once.' : '';
  return { fromPlaceholder: row.domainMin || def.minText, toPlaceholder: row.domainMax || def.maxText, ...integralText(res, '½∫r² dθ', note) };
}

// The points-of-interest list: chips for the first MAX_POI_CHIPS (left to right), the
// heading above them, and a key that changes only when they do. data is
// { pois, xMin, xMax } from the graph, or null when there is no graph.
export function poiField(data, max = MAX_POI_CHIPS) {
  if (!data) return { head: 'Open the graph to list roots, extrema and intersections.', chips: [], key: '' };
  const pois = [...data.pois].sort((p, q) => p.x - q.x);
  const key = `${data.xMin}|${data.xMax}|${pois.map((p) => `${p.kind}${p.x}`).join()}`;
  const chips = pois.slice(0, max).map((p) => ({
    x: p.x,
    y: p.y,
    kind: p.kind,
    text: p.kind === 'root' ? `Root ${fmt(p.x, 6)}` : `${POI_SHORT[p.kind]} (${fmt(p.x, 6)}, ${fmt(p.y, 6)})`,
  }));
  const more = pois.length > max ? ` Showing ${max} of ${pois.length}.` : '';
  const head = pois.length
    ? `In view, x from ${fmt(data.xMin, 4)} to ${fmt(data.xMax, 4)}. Tap a point to mark it. Points closer together than the screen can show may be missed.${more}`
    : `No roots, extrema or intersections for x from ${fmt(data.xMin, 4)} to ${fmt(data.xMax, 4)}. Pan or zoom to look elsewhere.`;
  return { head, chips, key };
}

// ---- visual calculus (Phase 6b; moved out of the view in Phase 14b) ----------------------

export const METHOD_NAMES = { left: 'Left', right: 'Right', mid: 'Midpoint', trap: 'Trapezium' };
const SUBSCRIPT = '₀₁₂₃₄₅₆₇₈₉';
export const subscript = (k) => String(k).replace(/\d/g, (d) => SUBSCRIPT[d]);

// The Riemann sum's line from riemannOf's result: { text, error } ('' when off).
export function riemannField(rs) {
  if (!rs) return { text: '', error: false };
  if (rs.error) return { text: rs.error, error: true };
  if (rs.need) return { text: 'Set the integral range above (∫ from … to …) to see the sum.', error: true };
  if (!rs.res.ok) return { text: rs.res.message, error: true };
  const parts = [`${METHOD_NAMES[rs.method]} sum = ${fmt(rs.res.value, 10)}`];
  if (rs.exact.ok) {
    parts.push(`∫ = ${fmt(rs.exact.value, 10)}`);
    const diff = rs.res.value - rs.exact.value;
    parts.push(`difference ${diff < 0 ? MINUS : '+'}${fmt(Math.abs(diff), 4)}`);
  }
  return { text: prettyMinus(parts.join(' · ')), error: false };
}

// Why there is no Taylor polynomial, from taylorOf's result whose series failed.
export function taylorProblem(tp, r) {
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

// The Taylor polynomial's line from taylorOf's result: { text, error, ok, more, opts }.
// ok: there is a polynomial (it can be added to the graph); more: the summary leaves
// terms out, so the table of every coefficient can be opened; opts: { exact, x0Exact }
// for the table.
export function taylorField(tp, r) {
  if (!tp) return { text: '', error: false, ok: false };
  if (tp.error) return { text: tp.error, error: true, ok: false };
  if (!tp.res.ok) return { text: taylorProblem(tp, r), error: true, ok: false };
  const opts = { exact: tp.res.exact, x0Exact: tp.res.x0Exact };
  const summary = taylorSummary(tp.res.coeffs, tp.x0, opts);
  return {
    text: `P${subscript(tp.n)}(x) = ${summary.text}`, error: false, ok: true, more: summary.shown < summary.total, opts,
  };
}

// The secant line from secantOf's result: { text, error } ('' when off).
export function secantField(sc, r) {
  if (!sc) return { text: '', error: false };
  if (sc.error) return { text: sc.error, error: true };
  if (!sc.ok) return { text: `The function is undefined at x = ${fmt(sc.x0)} or x + h = ${fmt(sc.x0 + sc.h)}`, error: true };
  const name = r.kind === 'function' ? `${r.name}′` : 'f′';
  const where = sc.fromAtX ? '' : ' (x = 0: set At x above to move it)';
  const parts = [`h = ${fmt(sc.h, 4)}`, `secant gradient ${fmt(sc.m, 8)}`];
  if (Number.isFinite(sc.slope)) parts.push(`${name}(${fmt(sc.x0, 6)}) = ${fmt(sc.slope, 8)}`);
  return { text: prettyMinus(parts.join(' · ')) + where, error: false };
}
