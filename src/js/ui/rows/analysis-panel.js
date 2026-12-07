// The analysis panel under a y = f(x) or polar row (moved out of ui/expr-list.js in Phase
// 14b): the derivative, value and tangent at x, the integral (or polar area), the visual
// calculus (Riemann sum, Taylor polynomial, secant → tangent, Phase 6b) and the points of
// interest in view. What each field says is worked out in expr/panel.js; this builds the
// elements and puts the text on the page.
//
// list: the expression list's shared context (see ui/expr-list.js): updateRow, rowById,
// graph, secantPlayer, taylorOpen, rerender, addTaylorRow, playSecant.
import { h, setText, setHidden } from '../dom.js';
import { ICONS } from '../icons.js';
import {
  riemannOf, taylorOf, secantOf, DEFAULT_RIEMANN_N, DEFAULT_TAYLOR_DEGREE, DEFAULT_SECANT_H,
} from '../../expr/calculus.js';
import { taylorCoefficients } from '../../expr/taylor.js';
import {
  fieldValue, derivativeField, valueAtField, integralField, polarAreaField, poiField,
  riemannField, taylorField, secantField,
} from '../../expr/panel.js';
import { formatNumber } from '../../expr/format.js';
import { INPUT_ATTRS, syncInput } from './inputs.js';

const fmt = (v, sig = 8) => formatNumber(v, sig);

// The panel's elements for row id, and its button: added to the row's elements.
export function createAnalysisPanel(list, id) {
  const { updateRow, rowById, secantPlayer } = list;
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
    if (b && list.graph) list.graph.showPoint(id, Number(b.dataset.x), Number(b.dataset.y), b.dataset.kind);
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
  const taylorAdd = h('button', { type: 'button', class: 'chip', hidden: true, onClick: () => list.addTaylorRow(id) }, 'Add to graph');
  // All the coefficients, when the summary leaves some out (Phase 6c). Not saved.
  const taylorMore = h('button', {
    type: 'button', class: 'chip taylor-more', hidden: true, 'aria-expanded': 'false',
    onClick: () => {
      if (list.taylorOpen.has(id)) list.taylorOpen.delete(id);
      else list.taylorOpen.add(id);
      list.rerender();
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
    onClick: () => list.playSecant(id),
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
  return {
    analysisBtn, analysisPanel, derivRow, derivText, derivBtn, atRow, atInput, atOut,
    intRow, intLabel, intVar, intFrom, intTo, intOut, poiBlock, poiHead, poiList, poiKey: '',
    calcBlocks, riemannSel, riemannN, riemannNLabel, riemannOut,
    taylorBtn, taylorN, taylorAt, taylorOpts, taylorOut, taylorAdd, taylorMore, taylorTable, taylorTableKey: '',
    secantBtn, secantH, secantPlay, secantOpts, secantOut,
  };
}

function setOut(el, text, isError = false) {
  setText(el, text);
  el.classList.toggle('is-error', isError);
  setHidden(el, !text);
}

// Derivative, value and tangent at x, integral, and points of interest in view.
export function renderAnalysis(list, e, row, r, analysis) {
  const polar = r.kind === 'polar';
  setHidden(e.derivRow, polar);
  setHidden(e.atRow, polar);
  setHidden(e.poiBlock, polar);
  setHidden(e.calcBlocks, polar);
  syncInput(e.intFrom, row.intFrom);
  syncInput(e.intTo, row.intTo);

  if (polar) {
    const area = polarAreaField(analysis, row, r);
    setText(e.intLabel, 'Area from θ =');
    setText(e.intVar, 'to');
    e.intFrom.placeholder = area.fromPlaceholder;
    e.intTo.placeholder = area.toPlaceholder;
    setOut(e.intOut, area.text, area.error);
    return;
  }

  // Derivative
  const d = r.derivative ? r.derivative() : null;
  const deriv = derivativeField(r, d);
  setText(e.derivText, deriv.text);
  e.derivBtn.setAttribute('aria-pressed', String(!!row.showDeriv));
  setText(e.derivBtn, row.showDeriv ? 'Shown' : 'Show');
  e.derivBtn.disabled = !deriv.available;

  // Value, slope and tangent at x
  e.atInput.placeholder = 'e.g. 1';
  syncInput(e.atInput, row.atX);
  const at = valueAtField(analysis, r, d, row.atX);
  setOut(e.atOut, at.text, at.error);

  // Integral (for stems of a discrete distribution, a sum over the whole numbers)
  const int = integralField(analysis, row, r);
  setText(e.intLabel, int.label);
  setText(e.intVar, 'to');
  e.intFrom.placeholder = 'a';
  e.intTo.placeholder = 'b';
  if (int.text === null) setHidden(e.intOut, true);
  else setOut(e.intOut, int.text, int.error);

  renderCalculus(list, e, row, r, analysis);

  // Points of interest in the visible range
  const poi = poiField(list.graph ? list.graph.pointsFor(row.id) : null);
  if (!poi.key) {
    setText(e.poiHead, poi.head);
    e.poiList.replaceChildren();
    e.poiKey = '';
    return;
  }
  if (poi.key === e.poiKey) return;
  e.poiKey = poi.key;
  e.poiList.replaceChildren(...poi.chips.map((c) => h('button', {
    type: 'button', class: 'chip poi-chip', dataset: { x: String(c.x), y: String(c.y), kind: c.kind },
  }, c.text)));
  setText(e.poiHead, poi.head);
}

// ---- visual calculus (Phase 6b) ----------------------------------------------------------
function renderCalculus(list, e, row, r, analysis) {
  const { secantPlayer } = list;
  // Riemann sum
  if (e.riemannSel.value !== row.riemann) e.riemannSel.value = row.riemann;
  syncInput(e.riemannN, row.riemannN);
  e.riemannN.placeholder = String(DEFAULT_RIEMANN_N);
  setHidden(e.riemannN, !row.riemann);
  setHidden(e.riemannNLabel, !row.riemann);
  const rs = riemannField(riemannOf(row, r, analysis));
  setOut(e.riemannOut, rs.text, rs.error);

  // Taylor polynomial
  e.taylorBtn.setAttribute('aria-pressed', String(!!row.taylor));
  setHidden(e.taylorOpts, !row.taylor);
  syncInput(e.taylorN, row.taylorN);
  syncInput(e.taylorAt, row.taylorAt);
  e.taylorN.placeholder = String(DEFAULT_TAYLOR_DEGREE);
  const atx = fieldValue(analysis, row.atX);
  e.taylorAt.placeholder = atx !== null ? fmt(atx, 6) : '0';
  const tp = taylorOf(row, r, analysis);
  const tf = taylorField(tp, r);
  setOut(e.taylorOut, tf.text, tf.error);
  if (tf.ok) {
    // The table: every coefficient, when the summary leaves terms out.
    const open = tf.more && list.taylorOpen.has(row.id);
    setHidden(e.taylorMore, !tf.more);
    setText(e.taylorMore, open ? 'Hide coefficients' : `Show all ${tp.n + 1} coefficients`);
    e.taylorMore.setAttribute('aria-expanded', String(open));
    setHidden(e.taylorTable, !open);
    if (open) renderTaylorTable(e, tp, tf.opts);
  } else {
    setHidden(e.taylorMore, true);
    setHidden(e.taylorTable, true);
  }
  setHidden(e.taylorAdd, !tf.ok);
  e.taylorAdd.disabled = !tf.ok;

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
  const sc = secantField(secantOf(row, r, analysis, secantPlayer ? secantPlayer.value(row.id) : null), r);
  setOut(e.secantOut, sc.text, sc.error);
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
