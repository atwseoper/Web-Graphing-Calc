// Drawing layer for the Data tab on the graph (moved out of ui/graph-view.js in Phase
// 14b): fitted curves with their bands, data points with σy error bars, histograms and box
// plots (Phase 7b). Each function takes the graph view's shared state g (see
// ui/graph-view.js); everything drawn that can be tapped is added to g.curves.
import {
  toScreen, screenX,
} from '../../plot/viewport.js';
import { sampleCartesian } from '../../plot/sample.js';
import {
  drawLines, drawScatter, drawErrorBars, fillBand,
} from '../../plot/render.js';
import {
  fillY, baselineY, bandEdges, finiteRuns,
} from '../../plot/marks.js';
import { setHistogram, boxPlot, columnValues } from '../../data/summary.js';
import { newWorkAccount, withWork } from '../../expr/work.js';
import { showsWorking } from '../working.js';

// A fit being worked out again in the worker (Phase 14c) is drawn faded once it takes a
// moment: its previous curve, at this opacity.
const PENDING_ALPHA = 0.35;

// Fitted curves, traceable like y = f(x) graphs, with 95% confidence bands (shaded)
// and prediction bands (dashed) when asked for.
export function drawFits(g) {
  for (const { fit, result } of g.getFits()) {
    // A round of Σ/Π work each (a custom model can hold a Σ, Phase 12a): one that runs
    // out isn't drawn.
    const acct = newWorkAccount();
    const lines = withWork(acct, () => sampleCartesian(result.f, g.vp));
    if (acct.exceeded) continue;
    const fade = showsWorking(result.pending) ? PENDING_ALPHA : 1;
    if (fit.bands !== 'none' && result.meanVar && Number.isFinite(result.q)) withWork(acct, () => drawBands(g, fit, result, fade));
    drawLines(g.ctx, lines, fit.color, 2.5, fade < 1 ? { alpha: fade } : undefined);
    g.curves.push({ rowId: `fit:${fit.id}`, kind: 'cartesian', color: fit.color, lines, result: { kind: 'cartesian', f: result.f } });
  }
}

function drawBands(g, fit, r, fade = 1) {
  const {
    xs, cLo, cHi, pred, pLo, pHi,
  } = bandEdges(g.vp, fit.bands, r);
  fillBand(g.ctx, xs, cLo, cHi, fit.color, 0.16 * fade);
  if (pred) {
    drawLines(g.ctx, [...finiteRuns(xs, pLo), ...finiteRuns(xs, pHi)], fit.color, 1.5, { dash: [6, 5], alpha: 0.7 * fade });
  }
}

// Points of the visible data sets (left-out points as rings) with σy error bars. Each
// set becomes a 'scatter' entry in curves so its points can be tapped and traced.
export function drawData(g, state) {
  const { ctx, vp } = g;
  const sets = state.data ? state.data.sets : [];
  let boxes = 0;
  for (const set of sets) {
    if (set.hidden) continue;
    if (set.display === 'histogram') {
      drawHistogram(g, set);
      continue;
    }
    if (set.display === 'box') {
      drawBoxPlot(g, set, boxes++, state.settings.quartiles);
      continue;
    }
    const on = { x: [], y: [] };
    const off = { x: [], y: [] };
    const bars = { x: [], lo: [], hi: [] };
    const all = { x: [], y: [], i: [] };
    set.points.forEach((p, i) => {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
      const [sx, sy] = toScreen(vp, p.x, p.y);
      if (!Number.isFinite(sx) || !Number.isFinite(sy)) return; // ≤ 0 on a log axis
      const target = p.off ? off : on;
      target.x.push(sx);
      target.y.push(sy);
      all.x.push(sx);
      all.y.push(sy);
      all.i.push(i);
      if (set.hasSigma && p.s > 0) {
        bars.x.push(sx);
        bars.lo.push(fillY(vp, p.y - p.s));
        bars.hi.push(fillY(vp, p.y + p.s));
      }
    });
    const n = all.x.length;
    const radius = n > 5000 ? 2.5 : n > 500 ? 3.25 : 4;
    drawErrorBars(ctx, bars.x, bars.lo, bars.hi, set.color);
    drawScatter(ctx, off.x, off.y, set.color, { radius, hollow: true, alpha: 0.7 });
    drawScatter(ctx, on.x, on.y, set.color, { radius });
    g.curves.push({ rowId: `set:${set.id}`, kind: 'scatter', color: set.color, lines: [], points: all, result: { kind: 'scatter', set } });
  }
}

// A histogram of one column of a data set (Phase 7b): bars from the axis (the bottom
// edge on a log y axis) to each bin's count. Each bar's top is tappable.
function drawHistogram(g, set) {
  const { ctx, vp } = g;
  const h = setHistogram(set);
  if (!h) return;
  const { start, width, counts } = h.hist;
  const base = baselineY(vp);
  const tops = { x: [], y: [], i: [] };
  const bins = [];
  ctx.save();
  ctx.beginPath();
  counts.forEach((c, k) => {
    const lo = start + k * width;
    const hi = lo + width;
    bins.push({ lo, hi, count: c });
    if (c === 0) return;
    const x0 = screenX(vp, lo);
    const x1 = screenX(vp, hi);
    const top = fillY(vp, c);
    if (!Number.isFinite(x0) || !Number.isFinite(x1) || !Number.isFinite(top)) return;
    if (Math.max(x0, x1) < -2 || Math.min(x0, x1) > vp.width + 2) return;
    ctx.rect(Math.min(x0, x1), Math.min(top, base), Math.abs(x1 - x0), Math.abs(base - top));
    tops.x.push((x0 + x1) / 2);
    tops.y.push(top);
    tops.i.push(k);
  });
  ctx.fillStyle = set.color;
  ctx.globalAlpha = 0.3;
  ctx.fill();
  ctx.globalAlpha = 0.9;
  ctx.strokeStyle = set.color;
  ctx.lineWidth = 1.25;
  ctx.stroke();
  ctx.restore();
  g.curves.push({ rowId: `set:${set.id}`, kind: 'scatter', color: set.color, lines: [], points: tops, result: { kind: 'bins', set, bins, column: h.column } });
}

// A horizontal box plot of one column (Phase 7b), in a band near the top of the graph:
// its height and place are fixed on screen, its ends follow the x axis. Whiskers reach
// the furthest values within 1.5 × IQR; values beyond are drawn as rings.
const BOX_TOP = 84; // px: clear of the buttons along the top
const BOX_H = 26;
const BOX_GAP = 46;
function boxBand(index) {
  const mid = BOX_TOP + BOX_H / 2 + index * BOX_GAP;
  return { mid, top: mid - BOX_H / 2, bottom: mid + BOX_H / 2 };
}
function drawBoxPlot(g, set, index, method) {
  const { ctx, vp, colors } = g;
  const column = set.histColumn === 'y' ? 'y' : 'x';
  const b = boxPlot(columnValues(set, column), method);
  if (!b) return;
  const { mid, top, bottom } = boxBand(index);
  const X = (v) => screenX(vp, v);
  const [q1, med, q3, lo, hi] = [b.q1, b.median, b.q3, b.lo, b.hi].map(X);
  ctx.save();
  ctx.strokeStyle = set.color;
  ctx.fillStyle = set.color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  // Whiskers with end caps (parts at x ≤ 0 on a log axis are left out).
  if (Number.isFinite(lo) && Number.isFinite(q1)) { ctx.moveTo(lo, mid); ctx.lineTo(q1, mid); ctx.moveTo(lo, mid - 7); ctx.lineTo(lo, mid + 7); }
  if (Number.isFinite(hi) && Number.isFinite(q3)) { ctx.moveTo(q3, mid); ctx.lineTo(hi, mid); ctx.moveTo(hi, mid - 7); ctx.lineTo(hi, mid + 7); }
  ctx.stroke();
  if (Number.isFinite(q1) && Number.isFinite(q3)) {
    ctx.globalAlpha = 0.2;
    ctx.fillRect(q1, top, q3 - q1, BOX_H);
    ctx.globalAlpha = 1;
    ctx.strokeRect(q1, top, q3 - q1, BOX_H);
  }
  if (Number.isFinite(med)) {
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(med, top);
    ctx.lineTo(med, bottom);
    ctx.stroke();
  }
  ctx.restore();
  const outX = b.outliers.map(X).filter(Number.isFinite);
  drawScatter(ctx, outX, outX.map(() => mid), set.color, { radius: 4, hollow: true });
  // The name, small, above the box.
  ctx.save();
  ctx.font = '11px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'left';
  ctx.fillStyle = set.color;
  const nameX = Math.min(Math.max(Number.isFinite(lo) ? lo : 8, 8), vp.width - 60);
  ctx.lineWidth = 3;
  ctx.strokeStyle = colors.bg;
  const label = `${set.name} (${column})`;
  ctx.strokeText(label, nameX, top - 3);
  ctx.fillText(label, nameX, top - 3);
  ctx.restore();
  // Tappable: the five numbers and each outlier.
  const marks = [['Minimum', b.min], ['Q1', b.q1], ['Median', b.median], ['Q3', b.q3], ['Maximum', b.max]];
  if (b.lo !== b.min) marks.push(['Lower whisker', b.lo]);
  if (b.hi !== b.max) marks.push(['Upper whisker', b.hi]);
  const pts = { x: [], y: [], i: [] };
  marks.forEach(([, v], k) => {
    const sx = X(v);
    if (Number.isFinite(sx)) { pts.x.push(sx); pts.y.push(mid); pts.i.push(k); }
  });
  g.curves.push({ rowId: `set:${set.id}`, kind: 'scatter', color: set.color, lines: [], points: pts, result: { kind: 'box', set, marks, mid, column } });
}
