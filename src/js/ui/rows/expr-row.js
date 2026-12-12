// An expression row of the Graph tab (moved out of ui/expr-list.js in Phase 14b): its
// text box and swatch, the status line and maths preview, a list's elements (Phase 9a),
// "Add slider" chips, the slider, sequence options and cobweb (9b), the range of θ or t
// with its sweep, solution curves of a slope field, the table of values, and the analysis
// panel (ui/rows/analysis-panel.js). What the row shows is worked out in
// expr/row-fields.js; this builds the elements, handles their events and fills them in.
//
// list: the expression list's shared context (see ui/expr-list.js).
import { h, setText, setHidden } from '../dom.js';
import { ICONS } from '../icons.js';
import { MAX_ODE_POINTS } from '../../state/defaults.js';
import { formatNumber } from '../../expr/format.js';
import { defaultDomain } from '../../expr/model.js';
import { sliderRange, snapToStep, valueText } from '../../expr/slider.js';
import { isPlottable, isFunctionOfX, fieldValue } from '../../expr/panel.js';
import {
  statusLine, sliderNames, showsList, curveKindOf, hasDomain, isTableable, sequenceOptions, cobwebField, tableField,
} from '../../expr/row-fields.js';
import { parse } from '../../expr/parser.js';
import { prettyLayout, isRich } from '../../expr/pretty.js';
import { listText, countText } from '../../expr/lists.js';
import { DEFAULT_COBWEB_STEPS } from '../../numerics/cobweb.js';
import { noteFromTyping } from '../../state/rows.js';
import { MAX_FIELD } from '../../state/limits.js';
import { newWorkAccount, withWork, workMessage } from '../../expr/work.js';
import { renderMath } from '../math-view.js';
import { createCharCount, renderCharCount } from '../char-count.js';
import { createAnalysisPanel, renderAnalysis } from './analysis-panel.js';
import { INPUT_ATTRS, syncInput } from './inputs.js';

export const ERROR_DELAY = 900; // ms after the last keystroke before showing an error in the row being edited
const fmt = (v, sig = 8) => formatNumber(v, sig);

// ---- elements -------------------------------------------------------------------------
export function createExprRowEls(list, row) {
  const {
    store, els, updateRow, rowById, cobwebPlayer,
  } = list;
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
    list.lastEdit.set(id, Date.now());
    renderCharCount(count, input.value.length, MAX_FIELD);
    updateRow(id, { text: input.value });
    list.scheduleErrorRefresh();
  });
  input.addEventListener('keydown', (e) => {
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      list.nudge(id, e.key === 'ArrowUp' ? -1 : 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      list.insertRow(id);
    } else if (e.key === 'Backspace' && input.value === '' && store.get().rows.length > 1) {
      e.preventDefault();
      list.deleteRow(id, true);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      if (list.nav(id, e.key === 'ArrowUp' ? -1 : 1)) e.preventDefault();
    }
  });
  input.addEventListener('blur', () => list.scheduleErrorRefresh(0));
  // Keypad events (see keypad.js)
  input.addEventListener('keypad-enter', () => list.insertRow(id));
  input.addEventListener('keypad-backspace-empty', () => {
    if (store.get().rows.length > 1) list.deleteRow(id, true);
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
  // The row's picture is being worked out in the drawing worker (Phase 16, D91).
  const working = h('p', { class: 'working-note', 'aria-live': 'polite', hidden: true }, 'Working…');
  // A list's elements (Phase 9a): the first and last few, and all of them on request.
  const listSummary = h('div', { class: 'list-summary' });
  const listCount = h('span', { class: 'an-label' });
  const listMore = h('button', {
    type: 'button', class: 'chip list-more', 'aria-expanded': 'false',
    onClick: () => {
      if (list.listOpen.has(id)) list.listOpen.delete(id);
      else list.listOpen.add(id);
      list.rerender();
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
    onClick: () => list.playCobweb(id),
  });
  const cobwebOpts = h('span', { class: 'an-row calc-opts' }, h('span', { class: 'an-label' }, 'steps'), cobwebN, cobwebPlay);
  const cobwebErr = h('div', { class: 'expr-status is-error', hidden: true });
  const seqBox = h('div', { class: 'expr-seq', hidden: true }, h('div', { class: 'an-row' }, seqBtn, cobwebBtn, cobwebOpts), cobwebErr);
  const listBox = h('div', { class: 'expr-list-value', hidden: true }, listSummary, h('div', { class: 'an-row list-more-row' }, listCount, listMore), listAll);
  const pretty = h('div', { class: 'expr-pretty math', 'aria-hidden': 'true', hidden: true });
  input.addEventListener('focus', () => {
    const i = store.get().rows.findIndex((k) => k.id === id);
    if (list.latest && isFunctionOfX(list.latest.analysis.rows[i]) && list.graph) list.graph.select(id);
  });

  // "Add slider" chips for undefined names.
  const missing = h('div', { class: 'missing', hidden: true });
  missing.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-names]');
    if (b) list.addSliders(id, b.dataset.names.split(','));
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
  range.addEventListener('pointerdown', () => list.sliders.stop(id));
  const playBtn = h('button', {
    class: 'row-btn play-btn', type: 'button', html: ICONS.play, 'aria-label': 'Play: move the slider back and forth', 'aria-pressed': 'false',
    onClick: () => list.sliders.toggle(id),
  });
  const sStep = h('input', { class: 'mini-input slider-step', type: 'text', ...INPUT_ATTRS, 'data-keypad': '', 'aria-label': 'Slider step' });
  sStep.addEventListener('input', () => updateRow(id, { sliderStep: sStep.value }));
  const stepRow = h('label', { class: 'slider-step-row' }, h('span', { class: 'an-label' }, 'Step'), sStep);
  const slider = h('div', { class: 'expr-slider', hidden: true },
    h('div', { class: 'slider-main' }, playBtn, sMin, range, sMax), stepRow);

  // Analysis panel.
  const panel = createAnalysisPanel(list, id);

  const domMinInput = h('input', { class: 'mini-input', type: 'text', ...INPUT_ATTRS, 'data-keypad': '', 'aria-label': 'Start of range' });
  const domMaxInput = h('input', { class: 'mini-input', type: 'text', ...INPUT_ATTRS, 'data-keypad': '', 'aria-label': 'End of range' });
  domMinInput.addEventListener('input', () => updateRow(id, { domainMin: domMinInput.value }));
  domMaxInput.addEventListener('input', () => updateRow(id, { domainMax: domMaxInput.value }));
  const domVar1 = h('span', { class: 'dom-var' });
  const domError = h('div', { class: 'expr-status is-error', hidden: true });
  const sweepBtn = h('button', {
    class: 'row-btn play-btn', type: 'button', html: ICONS.play, 'aria-pressed': 'false',
    onClick: () => list.graph && list.graph.toggleSweep(id),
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
      const { graph } = list;
      if (!graph) return;
      if (list.armedRow === id) {
        graph.armTap(null);
        return;
      }
      list.armedRow = id;
      graph.armTap((x, y) => {
        const r = rowById(id);
        if (!r) return;
        updateRow(id, { odePoints: [...r.odePoints, [list.roundForScreen(x, 'x'), list.roundForScreen(y, 'y')]].slice(-MAX_ODE_POINTS) });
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
    onClick: () => list.deleteRow(id),
  });

  const li = h('li', { class: 'expr-row', dataset: { id: String(id) } },
    h('div', { class: 'row-left', 'data-drag': '', title: 'Tap to show or hide · hold and drag to move' }, swatch, num),
    h('div', { class: 'expr-main' }, input, count, pretty, status, listBox, warn, working, missing, slider, seqBox, domain, ode, table),
    h('div', { class: 'row-actions' }, panel.analysisBtn, tableBtn, delBtn),
    panel.analysisPanel,
  );
  return {
    kind: 'expr', li, input, count, swatch, num, status, warn, working, listBox, listSummary, listCount, listMore, listAll, listKey: '',
    seqBox, seqBtn, cobwebBtn, cobwebN, cobwebPlay, cobwebOpts, cobwebErr, domain, domMinInput, domMaxInput, domVar1, domError,
    table, tStart, tStep, tHeadA, tHeadB, tBody, tableErr, tableBtn,
    missing, missingKey: '', slider, range, sMin, sMax, sStep, playBtn, sliderName: null, pretty, prettyKey: null,
    sweepBtn, ode, odeList, odeAdd, odeHint, odeKey: '',
    ...panel,
  };
}

// ---- rendering --------------------------------------------------------------------------
export function renderExprRow(list, e, row, r, index, analysis) {
  const { graph } = list;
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
  const editing = document.activeElement === e.input && Date.now() - (list.lastEdit.get(row.id) || 0) < ERROR_DELAY;
  const { text, cls } = statusLine(row, r, editing);
  renderPretty(list, e, row, r, cls === 'is-error' || r.kind === 'error');
  setText(e.status, text);
  e.status.className = `expr-status ${cls}`;
  setHidden(e.status, !text);
  e.li.classList.toggle('has-error', cls === 'is-error');
  renderList(list, e, row, r);

  // Offer sliders for undefined names.
  const names = sliderNames(r, editing);
  setHidden(e.missing, !names.length);
  const key = names.join(',');
  if (key !== e.missingKey) {
    e.missingKey = key;
    const chips = names.slice(0, 6).map((n) => h('button', { type: 'button', class: 'chip', dataset: { names: n } }, n));
    if (names.length > 1) chips.push(h('button', { type: 'button', class: 'chip chip-all', dataset: { names: key } }, 'all'));
    e.missing.replaceChildren(h('span', { class: 'an-label' }, names.length > 1 ? 'Add sliders:' : 'Add slider:'), ...chips);
  }

  renderSlider(list, e, row, r, analysis);
  renderSequence(list, e, row, r, analysis);

  // Domain for polar / parametric rows (and families of them, Phase 9a).
  const curveKind = curveKindOf(r);
  const domained = hasDomain(r);
  setHidden(e.domain, !domained);
  if (domained) {
    const def = defaultDomain(analysis.angle);
    e.domMinInput.placeholder = def.minText;
    e.domMaxInput.placeholder = def.maxText;
    syncInput(e.domMinInput, row.domainMin);
    syncInput(e.domMaxInput, row.domainMax);
    setText(e.domVar1, curveKind === 'polar' ? 'θ' : 't');
    renderSweepBtn(list, e, row.id, curveKind);
    setHidden(e.sweepBtn, r.kind === 'family');
    const de = r.domainError;
    setHidden(e.domError, !de);
    if (de) setText(e.domError, de.message);
  }

  // Solution curves for slope fields.
  setHidden(e.ode, r.kind !== 'slope');
  if (r.kind === 'slope') renderOde(list, e, row);

  // Table of values.
  const tableable = isTableable(r);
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
  if (showAnalysis) withWork(work, () => renderAnalysis(list, e, row, r, analysis));

  // Warnings: from the analysis (lists, Σ/Π work for values), from drawing the row, and
  // from the table and panel just worked out.
  const warnings = [];
  if (r.kind !== 'error' && r.warning) warnings.push(r.warning);
  if (r.kind !== 'error' && graph && graph.workWarning) warnings.push(graph.workWarning(row.id));
  if (work.exceeded) warnings.push(workMessage(work, 'panel'));
  const warning = [...new Set(warnings.filter(Boolean))].join('. ');
  setText(e.warn, warning);
  setHidden(e.warn, !warning);
  setHidden(e.working, !(plottable && !row.hidden && graph && graph.isDrawing && graph.isDrawing(row.id)));
}

// Sequences (Phase 9b): the "Plot as sequence" toggle on y = f(x) and one-variable
// function rows (always on for recursive sequences, so not shown there), and the cobweb
// diagram of a first-order recurrence.
function renderSequence(list, e, row, r, analysis) {
  const { cobwebPlayer } = list;
  const { canToggle, canCobweb } = sequenceOptions(r);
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
  const bad = on ? cobwebField(analysis, row).error : '';
  setText(e.cobwebErr, bad);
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

// A list's elements under the row (D61): the first 3 and last 2 when there are more than
// 6, with "Show all" for every one of them in a scrolling box.
function renderList(list, e, row, r) {
  const show = showsList(row, r);
  setHidden(e.listBox, !show);
  if (!show) return;
  const { values } = r;
  const long = values.length > 6;
  const open = long && list.listOpen.has(row.id);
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
function renderPretty(list, e, row, r, hasError) {
  const on = list.latest && list.latest.state.settings.pretty !== 'off';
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

function renderOde(list, e, row) {
  const key = JSON.stringify(row.odePoints);
  if (key !== e.odeKey) {
    e.odeKey = key;
    e.odeList.replaceChildren(...row.odePoints.map(([x, y], k) => h('button', {
      type: 'button', class: 'chip ode-chip', dataset: { k: String(k) }, 'aria-label': `Remove the solution curve through (${fmt(x, 6)}, ${fmt(y, 6)})`,
    }, `(${fmt(x, 6)}, ${fmt(y, 6)})`, h('span', { class: 'chip-x', 'aria-hidden': 'true' }, '×'))));
  }
  const armed = list.armedRow === row.id && !!list.graph && list.graph.isArmed();
  e.odeAdd.setAttribute('aria-pressed', String(armed));
  setText(e.odeAdd, armed ? 'Cancel' : '+ Solution curve');
  setHidden(e.odeHint, !armed);
  e.odeAdd.disabled = !armed && row.odePoints.length >= MAX_ODE_POINTS;
}

function renderSweepBtn(list, e, id, kind) {
  const on = !!list.graph && list.graph.isSweeping(id);
  const v = kind === 'polar' ? 'θ' : 't';
  const state = `${on}:${v}`;
  if (e.sweepBtn.dataset.state === state) return;
  e.sweepBtn.dataset.state = state;
  e.sweepBtn.innerHTML = on ? ICONS.pause : ICONS.play;
  e.sweepBtn.setAttribute('aria-pressed', String(on));
  e.sweepBtn.setAttribute('aria-label', on ? 'Stop drawing' : `Draw the curve as ${v} increases`);
}

function renderSlider(list, e, row, r, analysis) {
  const { sliders } = list;
  const show = r.kind === 'variable' && r.slider && Number.isFinite(r.value);
  setHidden(e.slider, !show);
  if (!show) {
    e.sliderName = null;
    if (sliders.isPlaying(row.id)) sliders.stop(row.id);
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
  sliders.renderButton(e, row.id);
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

function renderTable(e, row, r, analysis) {
  syncInput(e.tStart, row.tableStart);
  syncInput(e.tStep, row.tableStep);
  const t = tableField(row, r, analysis);
  setText(e.tHeadA, t.inVar);
  setText(e.tHeadB, t.outVar);
  e.tStart.placeholder = t.startPlaceholder;
  setHidden(e.tableErr, !t.error);
  setText(e.tableErr, t.error);
  e.tBody.textContent = '';
  for (const [a, b] of t.rows) e.tBody.append(h('tr', {}, h('td', {}, a), h('td', {}, b)));
}
