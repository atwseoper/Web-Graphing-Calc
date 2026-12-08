// The work done in the Web Worker (Phase 14c, D89): non-linear fits and the Solve tab.
// Pure module – no DOM access, so it runs in a worker, on the page when no worker can be
// started, and in Node's tests.
//
// A job carries the plain data it needs (it is copied to the worker), and its answer is
// plain data too (it is copied back):
//   { kind: 'fit', rows, settings, data, setId, fitId }
//       -> { solution } (finish it with runFit(…, { solution })), or the fit's own
//          { error, notes } or { empty } when it stops before searching
//   { kind: 'solve', rows, settings, data, solve }
//       -> the Solve tab's result for solve.mode (expr/solve.js)
import { analyse } from '../expr/model.js';
import { runFit } from '../fit/run.js';
import { solveEquation, solvePolynomial, solveSystem } from '../expr/solve.js';

// The analysis a fit uses: the Graph tab's for a custom model (it may use definitions and
// data columns), otherwise one with no definitions in the same angle unit, as the fit
// cache does (fit/cache.js).
export function fitAnalysis(fit, rows, settings, data) {
  if (fit.model === 'custom') return analyse(rows, settings, data);
  return analyse([], { angle: settings && settings.angle === 'deg' ? 'deg' : 'rad' });
}

export function runJob(job) {
  if (job.kind === 'fit') return fitJob(job);
  if (job.kind === 'solve') return solveJob(job);
  return { error: { message: `Unknown job ${job.kind}`, start: -1, end: -1 } };
}

function fitJob({
  rows, settings, data, setId, fitId,
}) {
  const set = data.sets.find((s) => s.id === setId);
  const fit = set && set.fits.find((f) => f.id === fitId);
  if (!fit) return { error: { message: 'The fit is no longer there', start: -1, end: -1 } };
  let r;
  try {
    r = runFit(fitAnalysis(fit, rows, settings, data), set, fit);
  } catch (e) {
    return { error: { message: `The fit failed: ${e && e.message ? e.message : e}`, start: -1, end: -1 } };
  }
  if (r.solution) return { solution: r.solution };
  if (r.empty) return { empty: true };
  if (r.error) return { error: r.error, notes: r.notes };
  // A linear fit (the page runs those itself): its result holds functions, so it can't be
  // sent back; the page works it out instead.
  return { linear: true };
}

function solveJob({
  rows, settings, data, solve,
}) {
  const analysis = analyse(rows, settings, data);
  if (solve.mode === 'equation') {
    return solveEquation(analysis, solve.equation, {
      solveFor: solve.solveFor, given: solve.given, from: solve.from, to: solve.to,
    });
  }
  if (solve.mode === 'polynomial') return solvePolynomial(analysis, solve.polynomial);
  return solveSystem(analysis, solve.system);
}
