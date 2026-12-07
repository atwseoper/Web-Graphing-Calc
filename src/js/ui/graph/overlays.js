// Drawing layer for the analysis overlays (moved out of ui/graph-view.js in Phase 14b):
// shaded integrals and polar areas, Riemann sums, Taylor polynomials and secants (Phase
// 6b), the derivative and tangent, points of interest, the trace and the tapped point.
// Each function takes the graph view's shared state g (see ui/graph-view.js).
import {
  toScreen, screenX, worldBounds, fromAxisX, axisRange,
} from '../../plot/viewport.js';
import {
  sampleCartesian, sampleXRange, samplePolar,
} from '../../plot/sample.js';
import {
  drawLines, drawPoi, drawMarker, fillToBaseline, fillFan,
} from '../../plot/render.js';
import { fillY, baselineY, stemPoints } from '../../plot/marks.js';
import {
  poisInView, poiKey, poiLabel, mergePois,
} from '../../plot/pois.js';
import { tracePosition } from '../../plot/trace.js';
import { isFunctionOfX, fieldValue } from '../../expr/panel.js';
import { riemannOf, taylorOf, secantOf } from '../../expr/calculus.js';
import { workExceeded } from '../../expr/work.js';

export function drawShading(g, row, r, analysis, angleFactor) {
  const { ctx, vp } = g;
  const a = fieldValue(analysis, row.intFrom);
  const b = fieldValue(analysis, row.intTo);
  if (isFunctionOfX(r) && r.discrete) {
    // Stems of a discrete distribution: shade bars at the whole numbers in the range,
    // the probability the panel's Σ adds up (Phase 7b).
    if (a === null || b === null) return;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const pts = stemPoints(r.f, vp).filter((p) => p.t[0] >= lo - 1e-9 && p.t[0] <= hi + 1e-9);
    if (!pts.length || workExceeded()) return;
    const step = Math.abs(screenX(vp, pts[0].t[0] + 1) - screenX(vp, pts[0].t[0]));
    const w = Math.max(2, Math.min(step * 0.7, 18));
    const base = baselineY(vp);
    ctx.save();
    ctx.fillStyle = row.color;
    ctx.globalAlpha = 0.25;
    ctx.beginPath();
    for (const p of pts) ctx.rect(p.x[0] - w / 2, Math.min(p.y[0], base), w, Math.abs(base - p.y[0]));
    ctx.fill();
    ctx.restore();
    return;
  }
  if (isFunctionOfX(r)) {
    // A Riemann sum replaces the smooth shading with its rectangles (Phase 6b).
    const rs = row.riemann ? riemannOf(row, r, analysis) : null;
    if (rs && rs.res && rs.res.ok) {
      if (!workExceeded()) drawRiemann(g, rs, row.color);
      return;
    }
    if (a === null || b === null || a === b) return;
    const [u0, u1] = axisRange(vp, 'x');
    const pad = 2 / vp.scaleX;
    const lo = Math.max(Math.min(a, b), fromAxisX(vp, u0 - pad));
    const hi = Math.min(Math.max(a, b), fromAxisX(vp, u1 + pad));
    if (!(hi > lo)) return;
    // On a log y axis the curve is clamped to just below the graph where it is ≤ 0,
    // so the shading runs down to the bottom edge, its baseline.
    const fy = vp.logY ? (x) => { const y = r.f(x); return y <= 0 ? Number.MIN_VALUE : y; } : r.f;
    const width = Math.abs(screenX(vp, hi) - screenX(vp, lo));
    const lines = sampleXRange(fy, lo, hi, vp, { initial: Math.max(20, (Number.isFinite(width) ? width : vp.width) / 3), maxDepth: 5 });
    if (workExceeded()) return;
    fillToBaseline(ctx, lines, baselineY(vp), row.color, 0.2);
  } else if (r.kind === 'polar') {
    if (vp.logX || vp.logY) return; // polar areas are swept from the origin
    const from = a ?? r.domain.min;
    const to = b ?? r.domain.max;
    if (!(to > from)) return;
    const lines = samplePolar(r.f, from, to, vp, angleFactor);
    if (workExceeded()) return;
    const [ox, oy] = toScreen(vp, 0, 0);
    fillFan(ctx, lines, ox, oy, row.color, 0.18);
  }
}

// Rectangles (or trapezia) between the axis and the curve, with the points each
// height was taken at.
function drawRiemann(g, rs, color) {
  const { ctx, vp } = g;
  const { edges, heights } = rs.res;
  const LIM = 20000;
  const cl = (v) => Math.max(-LIM, Math.min(LIM, v));
  const base = cl(baselineY(vp));
  const X = (x) => cl(screenX(vp, x));
  const Y = (y) => cl(fillY(vp, y));
  ctx.save();
  ctx.beginPath();
  const dots = [];
  for (let k = 0; k < edges.length - 1; k++) {
    const x0 = X(edges[k]);
    const x1 = X(edges[k + 1]);
    if (!Number.isFinite(x0) || !Number.isFinite(x1)) continue; // x ≤ 0 on a log axis
    if (Math.max(x0, x1) < -2 || Math.min(x0, x1) > vp.width + 2) continue;
    if (rs.method === 'trap') {
      ctx.moveTo(x0, base);
      ctx.lineTo(x0, Y(heights[k]));
      ctx.lineTo(x1, Y(heights[k + 1]));
      ctx.lineTo(x1, base);
      ctx.closePath();
    } else {
      const y = Y(heights[k]);
      ctx.rect(Math.min(x0, x1), Math.min(y, base), Math.abs(x1 - x0), Math.abs(base - y));
      const xs = rs.method === 'left' ? edges[k] : rs.method === 'right' ? edges[k + 1] : (edges[k] + edges[k + 1]) / 2;
      dots.push([X(xs), y]);
    }
  }
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.16;
  ctx.fill();
  ctx.globalAlpha = 0.75;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.globalAlpha = 1;
  // Sample points, when the rectangles are wide enough to show them.
  if (dots.length && Math.abs(X(edges[edges.length - 1]) - X(edges[edges.length - 2])) >= 6) {
    ctx.beginPath();
    for (const [x, y] of dots) {
      ctx.moveTo(x + 2.5, y);
      ctx.arc(x, y, 2.5, 0, 2 * Math.PI);
    }
    ctx.fill();
  }
  ctx.restore();
}

// A straight line through (x0, y0) with gradient m, across the view. On log axes a
// straight line is a curve, so it is sampled like one.
function fullLine(g, x0, y0, m, color, width, opts) {
  const { ctx, vp } = g;
  if (vp.logX || vp.logY) {
    drawLines(ctx, sampleCartesian((x) => y0 + m * (x - x0), vp), color, width, opts);
    return;
  }
  const { xMin, xMax } = worldBounds(vp);
  const p0 = toScreen(vp, xMin, y0 + m * (xMin - x0));
  const p1 = toScreen(vp, xMax, y0 + m * (xMax - x0));
  drawLines(ctx, [{ x: [p0[0], p1[0]], y: [p0[1], p1[1]] }], color, width, opts);
}

// Taylor polynomial (dashed) and secant → tangent (Phase 6b).
function drawCalculus(g, row, r, analysis) {
  const { ctx, vp, colors } = g;
  const tp = row.taylor ? taylorOf(row, r, analysis) : null;
  if (tp && tp.f) {
    const lines = sampleCartesian(tp.f, vp);
    if (workExceeded()) return;
    drawLines(ctx, lines, row.color, 2.25, { dash: [11, 6], alpha: 0.95 });
    const y0 = r.f(tp.x0);
    if (Number.isFinite(y0)) {
      const [sx, sy] = toScreen(vp, tp.x0, y0);
      drawPoi(ctx, sx, sy, row.color, colors);
    }
  }
  const sc = row.secant ? secantOf(row, r, analysis, g.secantPlayer ? g.secantPlayer.value(row.id) : null) : null;
  if (sc && sc.ok) {
    // The tangent it approaches (drawn by the At x overlay when x comes from there).
    if (!sc.fromAtX && Number.isFinite(sc.slope)) fullLine(g, sc.x0, sc.y0, sc.slope, row.color, 1.5, { alpha: 0.45 });
    if (Number.isFinite(sc.m)) fullLine(g, sc.x0, sc.y0, sc.m, row.color, 2, { dash: [4, 4], alpha: 0.95 });
    for (const [x, y] of [[sc.x0, sc.y0], [sc.x0 + sc.h, sc.y1]]) {
      const [sx, sy] = toScreen(vp, x, y);
      drawPoi(ctx, sx, sy, row.color, colors, true);
    }
  }
}

// The analysis panel's overlays for y = f(x): Taylor and secant, the derivative (dashed),
// and the tangent and point at x.
export function drawOverlays(g, row, r, analysis) {
  const { ctx, vp, colors } = g;
  drawCalculus(g, row, r, analysis);
  const d = row.showDeriv || row.atX ? r.derivative() : null;
  if (row.showDeriv && d) {
    const lines = sampleCartesian(d.f, vp);
    if (workExceeded()) return;
    drawLines(ctx, lines, row.color, 2, { dash: [7, 6], alpha: 0.85 });
  }
  const a = fieldValue(analysis, row.atX);
  if (a === null) return;
  const y0 = r.f(a);
  if (!Number.isFinite(y0)) return;
  const m = d ? d.f(a) : NaN;
  if (Number.isFinite(m)) fullLine(g, a, y0, m, row.color, 1.5, { alpha: 0.75 });
  const [sx, sy] = toScreen(vp, a, y0);
  drawPoi(ctx, sx, sy, row.color, colors, true);
}

// ---- points of interest ----------------------------------------------------------------

// Points of interest for one y = f(x) curve in the visible x range, cached per view in
// g.poiCache. others: [{ id, f, df }] for intersections. Returns null while the view is
// moving and nothing is cached (it is computed once the gesture ends).
export function computePois(g, rowId, r, others, allowCompute = true) {
  const analysis = g.getAnalysis();
  const { poiCache } = g;
  if (poiCache.analysis !== analysis) {
    poiCache.analysis = analysis;
    poiCache.map.clear();
  }
  const key = poiKey(g.vp, others);
  const hit = poiCache.map.get(rowId);
  if (hit && hit.key === key) return hit.value;
  if (r.discrete || r.asSequence) return []; // stems and sequences: roots and extrema mean nothing
  if (!allowCompute) return null;
  const value = poisInView(g.vp, r, others);
  if (workExceeded()) return []; // ran out of Σ/Π work: none, and nothing kept
  poiCache.map.set(rowId, { key, value });
  return value;
}

// The other curves, for intersections. A curve that ran out of Σ/Π work isn't drawn, so it
// has no intersections either (and working it out again would use up this row's work).
export function othersFor(g, rowId, visible) {
  const out = [];
  for (const { row, r } of visible) {
    if (row.id === rowId || !isFunctionOfX(r) || g.ranOut.has(row.id)) continue;
    const d = r.derivative ? r.derivative() : null;
    out.push({ id: row.id, f: r.f, df: d ? d.f : undefined });
  }
  return out;
}

// The points of interest of the selected curve and of every curve with its analysis panel
// open, remembered in g.drawnPois for tapping.
export function drawPointsOfInterest(g, visible, within, spent) {
  const { ctx, colors } = g;
  g.drawnPois = [];
  const ids = new Set();
  if (g.selectedId !== null) ids.add(g.selectedId);
  for (const { row, r } of visible) if (row.showAnalysis && isFunctionOfX(r)) ids.add(row.id);
  for (const { row, r } of visible) {
    if (!ids.has(row.id) || !isFunctionOfX(r) || spent(row.id)) continue;
    const others = row.id === g.selectedId ? othersFor(g, row.id, visible) : [];
    const pois = within(row.id, () => computePois(g, row.id, r, others, !g.interacting));
    if (!pois) continue;
    for (const p of mergePois(g.vp, pois)) {
      const label = poiLabel(p.kinds, p.x, p.y);
      drawPoi(ctx, p.sx, p.sy, row.color, colors);
      g.drawnPois.push({ rowId: row.id, sx: p.sx, sy: p.sy, x: p.x, y: p.y, label, color: row.color });
    }
  }
}

// The tapped point of interest, labelled.
export function drawSelectedPoi(g) {
  const { poiSel, vp } = g;
  if (!poiSel) return;
  const [sx, sy] = toScreen(vp, poiSel.x, poiSel.y);
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) return;
  drawMarker(g.ctx, sx, sy, poiSel.color, poiSel.label, g.colors, vp.width, vp.height);
}

// The trace's point and label; the trace is dropped when its curve is no longer drawn.
export function drawTrace(g, analysis) {
  const { trace, vp } = g;
  if (!trace) return;
  const c = g.curves.find((k) => k.rowId === trace.rowId);
  if (!c) {
    g.trace = null;
    return;
  }
  const pos = tracePosition(vp, c.result, trace, analysis.angle);
  if (!pos) return;
  const [sx, sy] = toScreen(vp, pos.x, pos.y);
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) return;
  const label = c.label ? `${c.label}: ${pos.label}` : pos.label;
  drawMarker(g.ctx, sx, sy, c.color, label, g.colors, vp.width, vp.height);
}
