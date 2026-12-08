// Solve tab: one equation (any unknown), polynomials (all roots, including complex),
// and linear systems. Results update as you type; "Show on graph" sends the equations
// to the Graph tab. With a worker (Phase 14c, D89; ui/worker-client.js), solving runs
// there: the previous answers stay meanwhile, faded with "Working…" once it takes a
// moment (ui/working.js).
import { h, setText, setHidden } from './dom.js';
import { formatNumber } from '../expr/format.js';
import {
  solveEquation, solvePolynomial, solveSystem, polynomialText, polynomialRootLines, polynomialNote,
} from '../expr/solve.js';
import { createCharCount, renderCharCount } from './char-count.js';
import { MAX_FIELD, MAX_SYSTEM } from '../state/limits.js';
import { WORKING_MS, showsWorking } from './working.js';

const ERROR_DELAY = 900;
const MODES = [['equation', 'Equation'], ['polynomial', 'Polynomial'], ['system', 'System']];
const MINUS = '−';
// Every input stops at MAX_FIELD characters (D68, Phase 12a).
const INPUT_ATTRS = {
  type: 'text', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'data-keypad': '',
  maxlength: String(MAX_FIELD),
};
const fmt = (v, sig = 12) => formatNumber(v, sig);
const small = (v) => formatNumber(v, 2);


export function createSolvePanel({
  root, store, getAnalysis, onShowOnGraph, worker = null,
}) {
  const lastEdit = { t: 0 };
  let timer = 0;
  let cache = { key: null, analysis: null, result: null, mode: null };
  let wanted = null; // { key, analysis, mode, since }: the answer being worked out
  let workingTimer = 0;
  let latestState = null;

  const update = (patch) => store.update((s) => ({ ...s, solve: { ...s.solve, ...patch } }));
  const typed = () => {
    lastEdit.t = Date.now();
    clearTimeout(timer);
    timer = setTimeout(() => latestState && render(latestState), ERROR_DELAY + 50);
  };

  // ---- mode switch -----------------------------------------------------------------------
  const modeBtns = {};
  const modes = h('div', { class: 'segmented solve-modes', role: 'radiogroup', 'aria-label': 'What to solve' },
    ...MODES.map(([value, label]) => {
      modeBtns[value] = h('button', { type: 'button', role: 'radio', 'aria-checked': 'false', onClick: () => update({ mode: value }) }, label);
      return modeBtns[value];
    }));

  // ---- equation -------------------------------------------------------------------------------
  const eqInput = h('input', { class: 'solve-input', ...INPUT_ATTRS, 'aria-label': 'Equation', placeholder: 'e.g. x^3 − 2x = 5', enterkeyhint: 'done' });
  const eqCount = createCharCount();
  eqInput.addEventListener('input', () => { typed(); update({ equation: eqInput.value }); });
  const forBox = h('div', { class: 'solve-for', hidden: true });
  forBox.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-name]');
    if (b) update({ solveFor: b.dataset.name });
  });
  const givenBox = h('div', { class: 'given', hidden: true });
  const givenRows = new Map(); // name -> { row, input, err }
  const fromInput = h('input', { class: 'mini-input', ...INPUT_ATTRS, 'aria-label': 'Search from', placeholder: 'auto' });
  const toInput = h('input', { class: 'mini-input', ...INPUT_ATTRS, 'aria-label': 'Search to', placeholder: 'auto' });
  fromInput.addEventListener('input', () => { typed(); update({ from: fromInput.value }); });
  toInput.addEventListener('input', () => { typed(); update({ to: toInput.value }); });
  const rangeVar = h('span', { class: 'an-label' }, 'x');
  const rangeRow = h('div', { class: 'an-row solve-range' }, h('span', { class: 'an-label' }, 'Search'), rangeVar, h('span', { class: 'an-label' }, 'from'), fromInput, h('span', { class: 'an-label' }, 'to'), toInput);
  const eqSection = h('section', { class: 'solve-section' },
    h('label', { class: 'field-label' }, 'Equation', eqInput),
    eqCount, forBox, givenBox, rangeRow);

  // ---- polynomial -----------------------------------------------------------------------------
  const polyInput = h('input', { class: 'solve-input', ...INPUT_ATTRS, 'aria-label': 'Polynomial', placeholder: 'e.g. x^3 − 6x^2 + 11x − 6', enterkeyhint: 'done' });
  polyInput.addEventListener('input', () => { typed(); update({ polynomial: polyInput.value }); });
  const polyCount = createCharCount();
  const polySection = h('section', { class: 'solve-section' }, h('label', { class: 'field-label' }, 'Polynomial (= 0), or an equation', polyInput), polyCount);

  // ---- system ---------------------------------------------------------------------------------
  const sysList = h('ol', { class: 'sys-list' });
  const sysInputs = [];
  const addEqBtn = h('button', {
    type: 'button', class: 'text-btn',
    onClick: () => {
      const sys = store.get().solve.system;
      if (sys.length >= MAX_SYSTEM) return;
      update({ system: [...sys, ''] });
      requestAnimationFrame(() => sysInputs[sys.length] && sysInputs[sys.length].focus());
    },
  }, '+ Add equation');
  const sysSection = h('section', { class: 'solve-section' },
    h('span', { class: 'field-label' }, 'Equations, one per line'), sysList, addEqBtn);

  function sysInput(i) {
    const input = h('input', { class: 'solve-input', ...INPUT_ATTRS, 'aria-label': `Equation ${i + 1}`, enterkeyhint: 'next' });
    input.addEventListener('input', () => {
      typed();
      const sys = [...store.get().solve.system];
      sys[i] = input.value;
      update({ system: sys });
    });
    const next = () => {
      const sys = store.get().solve.system;
      if (i + 1 < sys.length) sysInputs[i + 1].focus();
      else addEqBtn.click();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        next();
      }
    });
    input.addEventListener('keypad-enter', next);
    const del = h('button', {
      type: 'button', class: 'row-btn', 'aria-label': `Remove equation ${i + 1}`,
      onClick: () => {
        const sys = store.get().solve.system.filter((_, k) => k !== i);
        update({ system: sys.length ? sys : [''] });
      },
    }, '×');
    const err = h('div', { class: 'expr-status is-error', hidden: true });
    const count = createCharCount();
    const li = h('li', { class: 'sys-item' }, h('div', { class: 'sys-line' }, input, del), count, err);
    return { li, input, del, err, count };
  }
  const sysEls = [];

  // ---- results ---------------------------------------------------------------------------------
  const errorEl = h('div', { class: 'expr-status is-error solve-error', hidden: true, 'aria-live': 'polite' });
  const results = h('div', { class: 'solve-results', 'aria-live': 'polite' });
  const note = h('p', { class: 'an-note solve-note' });
  const showBtn = h('button', { type: 'button', class: 'primary-btn', onClick: () => !wanted && cache.result && onShowOnGraph(cache.result) }, 'Show on graph');
  const working = h('p', { class: 'working-note', 'aria-live': 'polite', hidden: true }, 'Working…');
  const help = h('p', { class: 'placeholder solve-help' });
  const desc = h('p', { class: 'solve-desc' });

  for (const el of [eqInput, polyInput]) {
    el.addEventListener('keypad-enter', () => el.blur());
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); el.blur(); } });
  }

  root.append(h('div', { class: 'solve' }, modes, desc, eqSection, polySection, sysSection, working, errorEl, results, note, showBtn, help));

  const syncInput = (input, value) => { if (input.value !== value) input.value = value; };

  // ---- rendering -------------------------------------------------------------------------------
  // The answer for solve and analysis: { result, since } where since is when the work
  // started while it is still going on in the worker (result is then the previous answer
  // of the same mode, or null).
  function compute(solve, analysis) {
    const key = JSON.stringify(solve);
    if (cache.key === key && cache.analysis === analysis) return { result: cache.result, since: null };
    if (!worker) {
      let result;
      if (solve.mode === 'equation') {
        result = solveEquation(analysis, solve.equation, { solveFor: solve.solveFor, given: solve.given, from: solve.from, to: solve.to });
      } else if (solve.mode === 'polynomial') {
        result = solvePolynomial(analysis, solve.polynomial);
      } else {
        result = solveSystem(analysis, solve.system);
      }
      cache = { key, analysis, result, mode: solve.mode };
      return { result, since: null };
    }
    if (!wanted || wanted.key !== key || wanted.analysis !== analysis) {
      const ask = { key, analysis, mode: solve.mode, since: Date.now() };
      wanted = ask;
      const state = store.get();
      worker.run('solve', {
        kind: 'solve', rows: state.rows, settings: state.settings, data: state.data, solve,
      }, (result) => {
        if (wanted !== ask) return; // something newer was asked for
        wanted = null;
        cache = { key, analysis, result, mode: ask.mode };
        if (latestState) render(latestState);
      });
      clearTimeout(workingTimer);
      workingTimer = setTimeout(() => latestState && render(latestState), WORKING_MS + 20);
    }
    return { result: cache.mode === solve.mode ? cache.result : null, since: wanted.since };
  }

  function render(state) {
    latestState = state;
    if (state.ui.tab !== 'solve') return; // nothing to do until the tab is open
    const solve = state.solve;
    for (const [v, b] of Object.entries(modeBtns)) b.setAttribute('aria-checked', String(v === solve.mode));
    setHidden(eqSection, solve.mode !== 'equation');
    setHidden(polySection, solve.mode !== 'polynomial');
    setHidden(sysSection, solve.mode !== 'system');
    syncInput(eqInput, solve.equation);
    syncInput(polyInput, solve.polynomial);
    renderCharCount(eqCount, solve.equation.length, MAX_FIELD);
    renderCharCount(polyCount, solve.polynomial.length, MAX_FIELD);
    syncInput(fromInput, solve.from);
    syncInput(toInput, solve.to);
    renderSystemInputs(solve.system);

    const { result, since } = compute(solve, getAnalysis());
    const slow = showsWorking(since);
    setHidden(working, !slow);
    for (const el of [errorEl, results, note]) el.classList.toggle('is-pending', slow);
    showBtn.disabled = since !== null;
    const editing = Date.now() - lastEdit.t < ERROR_DELAY;
    results.replaceChildren();
    setText(note, '');
    setHidden(errorEl, true);
    for (const s of sysEls) setHidden(s.err, true);

    if (solve.mode === 'equation') renderEquation(result, solve, editing);
    else if (solve.mode === 'polynomial') renderPolynomial(result, editing);
    else renderSystem(result, editing);

    setHidden(showBtn, !(result && result.graph && result.graph.length && !result.error));
    setText(desc, DESCRIPTIONS[solve.mode]);
    setHidden(help, !(result && result.empty));
    setText(help, EXAMPLES[solve.mode]);
  }

  function showError(result, editing) {
    if (!result.error || editing) return;
    setText(errorEl, result.error.message);
    setHidden(errorEl, false);
  }

  function renderEquation(r, solve, editing) {
    setHidden(forBox, true);
    setHidden(givenBox, true);
    setText(rangeVar, (r && r.solveFor) || 'x');
    if (!r || r.empty) return;
    showError(r, editing);
    if (!r.unknowns) return;

    // Choose the unknown when there is more than one.
    if (r.unknowns.length > 1) {
      setHidden(forBox, false);
      forBox.replaceChildren(h('span', { class: 'an-label' }, 'Solve for'),
        ...r.unknowns.map((n) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(n === r.solveFor), dataset: { name: n } }, n)));
      // Values for the others.
      const others = r.unknowns.filter((n) => n !== r.solveFor);
      setHidden(givenBox, false);
      // Each row is built once and kept: moving a focused input to a new element would
      // take the focus away after every key press.
      const rows = others.map((n) => {
        let g = givenRows.get(n);
        if (!g) {
          const input = h('input', { class: 'mini-input given-input', ...INPUT_ATTRS, 'aria-label': `Value of ${n}` });
          input.addEventListener('input', () => {
            typed();
            update({ given: { ...store.get().solve.given, [n]: input.value } });
          });
          const err = h('span', { class: 'given-error', hidden: true });
          g = { input, err, row: h('label', { class: 'given-row' }, h('span', { class: 'given-name' }, `${n} =`), input, err) };
          givenRows.set(n, g);
        }
        syncInput(g.input, solve.given[n] || '');
        const message = r.givenErrors && r.givenErrors[n] && !editing ? r.givenErrors[n] : '';
        setText(g.err, message);
        setHidden(g.err, !message);
        return g.row;
      });
      const key = others.join(',');
      if (givenBox.dataset.key !== key) {
        givenBox.dataset.key = key;
        givenBox.replaceChildren(...rows);
      }
    }
    if (r.needs && r.needs.length) {
      setText(note, `Give ${r.needs.length === 1 ? 'a value' : 'values'} for ${r.needs.join(', ')} to solve for ${r.solveFor}.`);
      return;
    }
    if (!r.roots) return;

    const v = r.solveFor;
    if (r.roots.length) {
      results.append(...r.roots.map((root) => h('div', { class: 'result-card' },
        h('div', { class: 'result-main' }, `${v} = ${fmt(root.x)}`),
        h('div', { class: 'result-detail' },
          `residual ${small(root.residual)} · ${root.iterations} iteration${root.iterations === 1 ? '' : 's'}${root.tangential ? ' · the graph touches zero here' : ''}`))));
    }
    const [a, b] = r.range;
    const range = `${fmt(a, 6)} ≤ ${v} ≤ ${fmt(b, 6)}`;
    let text;
    if (r.roots.length) {
      text = `${r.roots.length} solution${r.roots.length === 1 ? '' : 's'} for ${range}.`;
      if (r.auto && a !== -10) text += ` None between −10 and 10, so the search was widened.`;
    } else {
      text = `No solutions found for ${range}. There may be none, or they may lie outside this range.`;
    }
    text += ' The search checks 2,000 points across the range, so solutions very close together can be missed.';
    if (r.renamed) text += ` On the graph, ${r.renamed} is shown as x.`;
    setText(note, text);
  }

  function renderPolynomial(r, editing) {
    if (!r || r.empty) return;
    showError(r, editing);
    if (r.error) return;
    const v = r.variable;
    results.append(h('div', { class: 'result-detail poly-form' }, `Degree ${r.degree}: ${polynomialText(r.coefficients, v, (x) => fmt(x, 10))} = 0`));
    results.append(...r.roots.map((z) => {
      const { main, detail } = polynomialRootLines(z, v);
      return h('div', { class: 'result-card' }, h('div', { class: 'result-main' }, main), h('div', { class: 'result-detail' }, detail));
    }));
    setText(note, polynomialNote(r));
  }

  function renderSystem(r, editing) {
    if (!r || r.empty) return;
    if (r.error) {
      if (editing) return;
      if (r.index !== undefined && sysEls[r.index]) {
        setText(sysEls[r.index].err, r.error.message);
        setHidden(sysEls[r.index].err, false);
      } else {
        showError(r, editing);
      }
      return;
    }
    if (r.status === 'nonlinear') {
      results.append(...r.solutions.map((q) => h('div', { class: 'result-card' },
        h('div', { class: 'result-main' }, r.unknowns.map((n, i) => `${n} = ${fmt(q.values[i])}`).join(',  ')),
        h('div', { class: 'result-detail' }, `${q.repeated ? 'repeated (the equations touch here) · ' : ''}residual ${small(q.residual)} · ${q.iterations} iteration${q.iterations === 1 ? '' : 's'}`))));
      const [lo, hi] = r.box;
      const where = r.unknowns.length === 1 ? `${fmt(lo)} ≤ ${r.unknowns[0]} ≤ ${fmt(hi)}` : `${fmt(lo)} … ${fmt(hi)} for each unknown`;
      let text = r.solutions.length
        ? `${r.solutions.length} solution${r.solutions.length === 1 ? '' : 's'} found, searching from ${r.starts} starting points in ${where}.`
        : `No solutions found, searching from starting points in ${where}. There may be none.`;
      if (r.widened && r.solutions.length) text += ' None were found from −10 … 10, so the search was widened.';
      if (r.solutions.some((q) => q.repeated)) text += ' A repeated solution, where the equations touch rather than cross, is listed once; it can only be found to about half the usual number of digits.';
      text += ' These equations aren’t linear, so this is a numerical search (damped Newton): it can miss solutions, especially ones far away or very close together.';
      if (!r.complete) text += ' The search stopped early to keep the page responsive.';
      setText(note, text + renamedNote(r));
    } else if (r.status === 'unique') {
      results.append(...r.unknowns.map((n, i) => h('div', { class: 'result-card' }, h('div', { class: 'result-main' }, `${n} = ${fmt(r.values[i])}`))));
      let text = `${r.equations} equation${r.equations === 1 ? '' : 's'}, ${r.unknowns.length} unknown${r.unknowns.length === 1 ? '' : 's'}. Largest residual ${small(r.residual)}.`;
      if (r.nearlySingular) text += ' Warning: the equations are nearly dependent, so small changes in them change the answer a lot.';
      setText(note, text + renamedNote(r));
    } else if (r.status === 'none') {
      results.append(h('div', { class: 'result-card' }, h('div', { class: 'result-main' }, 'No solution')));
      setText(note, `The equations contradict each other (for example, parallel lines).${renamedNote(r)}`);
    } else {
      results.append(h('div', { class: 'result-card' }, h('div', { class: 'result-main' }, 'Infinitely many solutions')));
      const lines = r.relations.map((rel) => {
        let t = fmt(rel.constant);
        for (const term of rel.terms) {
          const c = term.coef;
          const mag = Math.abs(c) === 1 ? '' : fmt(Math.abs(c));
          t = t === '0' ? `${c < 0 ? MINUS : ''}${mag}${term.unknown}` : `${t} ${c < 0 ? MINUS : '+'} ${mag}${term.unknown}`;
        }
        return `${rel.unknown} = ${t}`;
      });
      results.append(...lines.map((l) => h('div', { class: 'result-detail' }, l)));
      setText(note, `${r.free.join(', ')} can be any value${r.free.length > 1 ? 's' : ''}.${renamedNote(r)}`);
    }
  }

  function renamedNote(r) {
    if (!r.renamed) return '';
    const [[a], [b]] = Object.entries(r.renamed);
    return ` On the graph, ${a} is shown as x and ${b} as y.`;
  }

  function renderSystemInputs(system) {
    while (sysEls.length < system.length) {
      const el = sysInput(sysEls.length);
      sysEls.push(el);
      sysInputs.push(el.input);
    }
    while (sysEls.length > system.length) {
      sysEls.pop().li.remove();
      sysInputs.pop();
    }
    system.forEach((t, i) => {
      const el = sysEls[i];
      if (el.li.parentNode !== sysList) sysList.append(el.li);
      syncInput(el.input, t);
      renderCharCount(el.count, t.length, MAX_FIELD);
      el.input.placeholder = i === 0 ? 'e.g. 2x + 3y = 5' : i === 1 ? 'e.g. x − y = 1' : '';
      el.del.hidden = system.length <= 1;
    });
  }

  return { render };
}

// A line under the mode buttons saying what each mode is for (more in the help).
const DESCRIPTIONS = {
  equation: 'Any equation in one unknown, solved numerically by searching a range. Finds real solutions; works with sin, eˣ, ln, √ and anything else.',
  polynomial: 'Polynomials only, but finds every root with nothing missed, including complex and repeated roots. No search range needed.',
  system: 'Several equations solved together. Linear ones are solved exactly (and say when there is no solution or infinitely many); non-linear ones are searched numerically for every solution it can find.',
};

const EXAMPLES = {
  equation: 'Try cos x = x, e^x = 5000, or a formula such as v = u + a t (choose the letter to solve for and give the others values). Variables and functions from the Graph tab can be used.',
  polynomial: 'Try x^3 - 6x^2 + 11x - 6, (x - 1)^2 (x + 3) or 2x^3 = x + 1.',
  system: 'Try 2x + 3y = 5 and x - y = 1, or x^2 + y^2 = 4 and y = x^2 - 1. Use any letters: up to 12 unknowns for linear systems, 6 for non-linear ones.',
};
