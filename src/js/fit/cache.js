// Remembers fit results until their inputs change. Pure module – no DOM access.
//
// A fit is run again only when its settings, its data set's points or σy setting, or the
// angle unit change, or (for custom models, which may use Graph-tab definitions) the text
// of a definition the model uses. Editing other rows, or moving a slider the model
// doesn't use, keeps the result.
//
// With a worker (Phase 14c, D89; ui/worker-client.js), non-linear fits search for their
// solution there, so typing doesn't wait for them: result() then gives the previous
// result marked pending (or { pending } when there is none) until the worker answers,
// then onChange() is called and result() finishes the fit from the solution, which is
// quick (runFit(…, { solution })). Linear fits are one QR solve and run straight away.
// pending is the time the work started (now()), so the page can wait a moment before
// showing that it is working.
import { analyse } from '../expr/model.js';
import { runFit, isIterativeFit } from './run.js';
import { customText } from './models.js';

// A custom model can use data set columns (D_1.x, Phase 9a-2): then any data edit counts.
const COLUMN_REF = /[Dd](?:_\w+)?\.[xy]/;

// worker: { run(key, job, done), cancel(key) }; getState: the current state (its rows,
// settings and data go to the worker); onChange: called when a worker's answer arrives.
// onStart: called when a fit is sent to the worker (the page then shows "Working…" if it
// takes a moment).
export function createFitCache(run = runFit, {
  worker = null, getState = null, onChange = () => {}, onStart = () => {}, now = () => Date.now(),
} = {}) {
  const cache = new Map(); // fit id -> { key, points, deps, result }
  const pending = new Map(); // fit id -> { key, points, deps, since }
  const answers = new Map(); // fit id -> { key, points, deps, answer }
  const plain = new Map(); // angle -> analysis with no definitions
  const dataIds = new WeakMap();
  let nextDataId = 1;
  const dataId = (data) => {
    if (!data) return 0;
    if (!dataIds.has(data)) dataIds.set(data, nextDataId++);
    return dataIds.get(data);
  };

  function analysisFor(fit, analysis) {
    if (fit.model === 'custom') return analysis;
    const angle = analysis.angle === 'deg' ? 'deg' : 'rad';
    if (!plain.has(angle)) plain.set(angle, analyse([], { angle }));
    return plain.get(angle);
  }

  const same = (a, b) => a && a.key === b.key && a.points === b.points && a.deps === b.deps;

  function settle(id, inputs, run2) {
    let r;
    try {
      r = run2();
    } catch (e) {
      r = { error: { message: `The fit failed: ${e && e.message ? e.message : e}`, start: -1, end: -1 } };
    }
    cache.set(id, { ...inputs, result: r });
    return r;
  }

  function result(set, fit, analysis, data = null) {
    const an = analysisFor(fit, analysis);
    const key = JSON.stringify([fit.model, fit.degree, fit.custom, fit.weighted, fit.start, set.hasSigma]);
    let deps = fit.model === 'custom' ? analysis.dependencyKey(customText(fit.custom)) : an.angle;
    if (fit.model === 'custom' && COLUMN_REF.test(fit.custom)) deps += `|data ${dataId(data)}`;
    const inputs = { key, points: set.points, deps };
    const c = cache.get(fit.id);
    if (same(c, inputs)) return c.result;

    if (worker && getState) {
      // The worker has answered for these inputs: finish the fit from its solution.
      const a = answers.get(fit.id);
      if (same(a, inputs)) {
        answers.delete(fit.id);
        const { answer } = a;
        if (answer.solution) return settle(fit.id, inputs, () => run(an, set, fit, { solution: answer.solution }));
        if (answer.linear) return settle(fit.id, inputs, () => run(an, set, fit));
        return settle(fit.id, inputs, () => answer);
      }
      // Waiting for the worker: the previous result, marked pending.
      const p = pending.get(fit.id);
      if (same(p, inputs)) return waitingResult(c, p.since);
      if (isIterativeFit(an, fit)) {
        const since = now();
        pending.set(fit.id, { ...inputs, since });
        const state = getState();
        worker.run(`fit:${fit.id}`, {
          kind: 'fit', rows: state.rows, settings: state.settings, data: state.data, setId: set.id, fitId: fit.id,
        }, (answer) => {
          if (!same(pending.get(fit.id), inputs)) return; // the fit has changed since
          pending.delete(fit.id);
          answers.set(fit.id, { ...inputs, answer });
          onChange();
        });
        onStart();
        return waitingResult(c, since);
      }
      pending.delete(fit.id);
    }
    return settle(fit.id, inputs, () => run(an, set, fit));
  }

  function waitingResult(c, since) {
    return c && c.result ? { ...c.result, pending: since } : { pending: since };
  }

  // Every fit of every set: [{ set, fit, result }]. Drops results of deleted fits.
  function all(state, analysis) {
    const out = [];
    const live = new Set();
    for (const set of state.data.sets) {
      for (const fit of set.fits) {
        live.add(fit.id);
        out.push({ set, fit, result: result(set, fit, analysis, state.data) });
      }
    }
    for (const id of [...cache.keys()]) if (!live.has(id)) cache.delete(id);
    for (const id of [...pending.keys()]) {
      if (live.has(id)) continue;
      pending.delete(id);
      if (worker) worker.cancel(`fit:${id}`);
    }
    for (const id of [...answers.keys()]) if (!live.has(id)) answers.delete(id);
    return out;
  }

  return { result, all, isPending: (id) => pending.has(id) };
}
