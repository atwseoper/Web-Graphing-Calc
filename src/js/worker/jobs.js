// The work done in the Web Workers: non-linear fits and the Solve tab (Phase 14c, D89),
// and the pictures of rows that take long to draw (Phase 16, D91), each kind in its own
// worker (ui/worker-client.js). Pure module – no DOM access, so it runs in a worker, on the
// page when no worker can be started, and in Node's tests.
//
// A job carries the plain data it needs (it is copied to the worker), and its answer is
// plain data too (it is copied back):
//   { kind: 'fit', rows, settings, data, setId, fitId }
//       -> { solution } (finish it with runFit(…, { solution })), or the fit's own
//          { error, notes } or { empty } when it stops before searching
//   { kind: 'solve', rows, settings, data, solve }
//       -> the Solve tab's result for solve.mode (expr/solve.js)
//   { kind: 'draw', rows, settings, data, aid, index, vp, cell, paint }
//       -> { picture, bitmap, work: { exceeded, tooMany }, transfer } for row `index`
//          (plot/picture.js): picture is packed (packPicture), and null when the row isn't
//          a busy one or its round of Σ/Π work ran out. With paint { color, dpr, pw, ph },
//          bitmap is the picture painted on a transparent pw × ph image at dpr device
//          pixels per CSS pixel (null outside a worker, or where there is no
//          OffscreenCanvas). transfer lists what to hand over rather than copy
//          (worker/entry.js).
import { analyse } from '../expr/model.js';
import { runFit } from '../fit/run.js';
import { solveEquation, solvePolynomial, solveSystem } from '../expr/solve.js';
import { newWorkAccount, withWork } from '../expr/work.js';
import {
  isBusy, samplePicture, packPicture, paintPicture,
} from '../plot/picture.js';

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
  if (job.kind === 'draw') return drawJob(job);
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

// The analysis of the last drawing job, kept while the page's analysis is the same one
// (aid: the page numbers its analyses), so several rows of one state are analysed once.
let lastDraw = { aid: null, analysis: null };

export function drawJob({
  rows, settings, data, aid, index, vp, cell, paint,
}) {
  if (aid === null || aid === undefined || lastDraw.aid !== aid) {
    lastDraw = { aid, analysis: analyse(rows, settings, data || { sets: [] }) };
  }
  const { analysis } = lastDraw;
  const r = analysis.rows[index];
  const acct = newWorkAccount();
  const work = () => ({ exceeded: acct.exceeded, tooMany: acct.tooMany });
  const none = () => ({
    picture: null, bitmap: null, work: work(), transfer: [],
  });
  if (!isBusy(r)) return none();
  const angleFactor = analysis.angle === 'deg' ? Math.PI / 180 : 1;
  const pic = withWork(acct, () => samplePicture(r, vp, angleFactor, cell));
  if (acct.exceeded) return none();
  const bitmap = paint ? paintBitmap(pic, vp, paint) : null;
  const { packed, transfer } = packPicture(pic);
  if (bitmap) transfer.push(bitmap);
  return {
    picture: packed, bitmap, work: work(), transfer,
  };
}

// The picture painted as the page would paint it, on an image the size of the graph's
// canvas, or null where that can't be done here. Only in a worker: a job run on the page
// (no worker could be started) leaves the painting to the graph, as before Phase 16.
function paintBitmap(pic, vp, { color, dpr, pw, ph }) {
  if (typeof WorkerGlobalScope === 'undefined' || typeof OffscreenCanvas === 'undefined' || !(pw > 0) || !(ph > 0)) return null;
  try {
    const canvas = new OffscreenCanvas(pw, ph);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    paintPicture(ctx, vp, pic, color);
    return canvas.transferToImageBitmap();
  } catch {
    return null;
  }
}
