// Drawing layer for the rows of the Graph tab (moved out of ui/graph-view.js in Phase
// 14b): sampling each kind of row, families' curves and lists of points (Phase 9a), stems
// of discrete distributions (7b), sequences and cobwebs (9b), inequalities solved for y
// or x and slope fields (D41–D43), and the θ / t sweep (D40). Implicit curves, the other
// inequalities and families are drawn from pictures made in the drawing worker (Phase 16,
// plot/picture.js, ui/graph/pictures.js). Each function takes the graph view's shared
// state g (see ui/graph-view.js) and draws onto g.ctx; anything drawn that can be tapped
// is added to g.curves.
import {
  toScreen, axisX, axisY, fromAxisX, axisRange, pxPerUnitX, pxPerUnitY, slopeInAxes,
} from '../../plot/viewport.js';
import { sampleCartesian, sampleCartesianX, sampleParametric, samplePolar } from '../../plot/sample.js';
import {
  drawLines, drawPoi, drawMarker, drawScatter,
} from '../../plot/render.js';
import { FILL_EDGE, familyShade } from '../../plot/marks.js';
import {
  sampleResult, paintStems, CELL, MOVING_CELL, REGION_ALPHA, STRICT_DASH,
} from '../../plot/picture.js';
import { solutionThrough } from '../../numerics/ode.js';
import { cobwebPath, cobwebSteps } from '../../numerics/cobweb.js';
import { fieldValue } from '../../expr/panel.js';
import { formatNumber } from '../../expr/format.js';
import { workExceeded } from '../../expr/work.js';

const SLOPE_SPACING = 30; // px between slope-field marks

// A row's curve as lines in screen coordinates (stems for discrete distributions and
// sequences, one point for a point). Implicit curves, inequalities' regions and families
// are drawn from pictures instead (Phase 16, plot/picture.js).
export function sampleRow(g, r, angleFactor) {
  return sampleResult(r, g.vp, angleFactor, g.interacting ? MOVING_CELL : CELL);
}

// ---- lists (Phase 9a) ---------------------------------------------------------------------
// A family's curves (Phase 9a), each traceable on its own (rowId "id#k") and labelled with
// its element (a = 2). They are painted from the row's picture (Phase 16, plot/picture.js);
// linesOf(k) gives member k's lines in the current view, worked out when first asked for.
export function familyCurves(g, row, r, linesOf) {
  const n = r.members.length;
  r.members.forEach((m, k) => {
    const color = familyShade(row.color, k, n);
    let lines = null;
    g.curves.push({
      rowId: `${row.id}#${k}`,
      kind: m.kind,
      color,
      get lines() {
        if (!lines) lines = linesOf(k);
        return lines;
      },
      result: m,
      label: r.labels[k],
    });
  });
}

// (L, M): points from two lists, drawn and traced like a data set's.
export function drawListPoints(g, row, r) {
  const { vp } = g;
  const pts = { x: [], y: [], i: [] };
  for (let k = 0; k < r.xs.length; k++) {
    if (!Number.isFinite(r.xs[k]) || !Number.isFinite(r.ys[k])) continue;
    const [sx, sy] = toScreen(vp, r.xs[k], r.ys[k]);
    if (!Number.isFinite(sx) || !Number.isFinite(sy)) continue;
    pts.x.push(sx);
    pts.y.push(sy);
    pts.i.push(k);
  }
  const n = pts.x.length;
  drawScatter(g.ctx, pts.x, pts.y, row.color, { radius: n > 5000 ? 2.5 : n > 500 ? 3.25 : 4 });
  g.curves.push({ rowId: row.id, kind: 'scatter', color: row.color, lines: [], points: pts, result: r });
}

// ---- discrete distributions (Phase 7b) -----------------------------------------------
// Stems from the axis (the bottom edge on a log y axis) to each point, with dots when
// there is room.
export function drawStems(g, all, color) {
  paintStems(g.ctx, g.vp, all, color);
}

// ---- sequences (Phase 9b) -----------------------------------------------------------------
// Terms as dots, smaller when they are close together.
export function drawSequenceDots(g, points, color) {
  if (!points.length) return;
  const spacing = points.length > 1 ? Math.abs(points[1].x[0] - points[0].x[0]) : Infinity;
  const radius = spacing >= 14 ? 4 : spacing >= 6 ? 3 : 1.75;
  drawScatter(g.ctx, points.map((p) => p.x[0]), points.map((p) => p.y[0]), color, { radius });
}

// A cobweb diagram: y = g(x), the line y = x and the staircase of the terms, drawn a
// step at a time while ▷ plays.
export function drawCobweb(g, row, r, analysis) {
  const { ctx, vp, colors } = g;
  const { g: gx, u0 } = r.cobweb;
  const lines = sampleCartesian(gx, vp);
  const wanted = cobwebSteps(fieldValue(analysis, row.cobwebN));
  const playing = g.cobwebPlayer ? g.cobwebPlayer.value(row.id) : null;
  const path = wanted.error ? null : cobwebPath(gx, u0, playing ?? wanted.steps);
  if (workExceeded()) return; // ran out of Σ/Π work (Phase 12a): the list says so
  drawLines(ctx, lines, row.color, 2.5);
  g.curves.push({ rowId: `${row.id}#g`, kind: 'cartesian', color: row.color, lines, result: { kind: 'cartesian', f: gx } });
  drawLines(ctx, sampleCartesian((x) => x, vp), colors.label, 1.5, { dash: [6, 5], alpha: 0.75 });
  if (!path) return;
  const xs = [];
  const ys = [];
  for (let k = 0; k < path.xs.length; k++) {
    const [sx, sy] = toScreen(vp, path.xs[k], path.ys[k]);
    xs.push(sx);
    ys.push(vp.logY && path.ys[k] <= 0 ? vp.height + FILL_EDGE : sy);
  }
  drawLines(ctx, [{ x: xs, y: ys }], row.color, 1.75, { alpha: 0.9 });
  const [sx0, sy0] = [xs[0], ys[0]];
  if (Number.isFinite(sx0) && Number.isFinite(sy0)) drawPoi(ctx, sx0, sy0, row.color, colors, true);
  // While playing, the term just reached.
  if (playing !== null && path.xs.length > 1) {
    const n = (path.xs.length - 1) / 2;
    const k = path.xs.length - 1;
    const [sx, sy] = toScreen(vp, path.xs[k], path.ys[k]);
    const sub = String(r.lowest + n).replace(/\d/g, (d) => '₀₁₂₃₄₅₆₇₈₉'[d]);
    if (Number.isFinite(sx) && Number.isFinite(sy)) drawMarker(ctx, sx, sy, row.color, `${r.name}${sub} = ${formatNumber(path.ys[k], 6)}`, colors, vp.width, vp.height);
  }
}

// ---- inequalities, slope fields (D41–D43) ---------------------------------------------------
// An inequality solved for y or x. The general form is sampled on a grid, so it is drawn
// from its picture (Phase 16, plot/picture.js).
export function drawInequality(g, row, r) {
  const { ctx, vp } = g;
  const color = row.color;
  const dash = r.strict ? STRICT_DASH : null;
  if (r.form === 'y' || r.form === 'x') {
    // Exact: fill between the boundary curve and the edge of the graph. On a log axis
    // a boundary at or below 0 lies beyond the low edge, so it is drawn there (as the
    // smallest positive number), which keeps the region above it shaded.
    const logged = r.form === 'y' ? vp.logY : vp.logX;
    const f = logged ? (v) => { const w = r.f(v); return w <= 0 ? Number.MIN_VALUE : w; } : r.f;
    const lines = r.form === 'y' ? sampleCartesian(f, vp) : sampleCartesianX(f, vp);
    if (workExceeded()) return;
    ctx.save();
    ctx.fillStyle = color;
    ctx.globalAlpha = REGION_ALPHA;
    ctx.beginPath();
    const LIM = 20000;
    const cl = (v) => Math.max(-LIM, Math.min(LIM, v));
    for (const { x, y } of lines) {
      if (x.length < 2) continue;
      if (r.form === 'y') {
        const edge = r.above ? -10 : vp.height + 10;
        ctx.moveTo(cl(x[0]), edge);
        for (let i = 0; i < x.length; i++) ctx.lineTo(cl(x[i]), cl(y[i]));
        ctx.lineTo(cl(x[x.length - 1]), edge);
      } else {
        const edge = r.above ? vp.width + 10 : -10;
        ctx.moveTo(edge, cl(y[0]));
        for (let i = 0; i < x.length; i++) ctx.lineTo(cl(x[i]), cl(y[i]));
        ctx.lineTo(edge, cl(y[y.length - 1]));
      }
      ctx.closePath();
    }
    ctx.fill();
    ctx.restore();
    drawLines(ctx, lines, color, 2.5, { dash });
  }
}

export function drawSlopeField(g, row, r) {
  const { ctx, vp, colors } = g;
  // Marks sit on a grid fixed to the plane in axis coordinates (evenly spaced on
  // screen, also on log axes), so they don't swim when panning. Each points along the
  // slope as it appears on the graph: the screen direction of (1, f) at that point.
  const [u0, u1] = axisRange(vp, 'x');
  const [v0, v1] = axisRange(vp, 'y');
  const stepU = SLOPE_SPACING / vp.scaleX;
  const stepV = SLOPE_SPACING / vp.scaleY;
  const half = SLOPE_SPACING * 0.3;
  ctx.save();
  ctx.strokeStyle = row.color;
  ctx.globalAlpha = 0.6;
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let gu = Math.ceil(u0 / stepU) * stepU; gu <= u1; gu += stepU) {
    const gx = fromAxisX(vp, gu);
    for (let gv = Math.ceil(v0 / stepV) * stepV; gv <= v1; gv += stepV) {
      const gy = vp.logY ? 10 ** gv : gv;
      const m = r.f(gx, gy);
      if (!Number.isFinite(m)) continue;
      const [sx, sy] = toScreen(vp, gx, gy);
      const vx = pxPerUnitX(vp, gx);
      const vy = -m * pxPerUnitY(vp, gy);
      const len = Math.hypot(vx, vy);
      if (!(len > 0) || !Number.isFinite(len)) continue;
      const ux = (vx / len) * half;
      const uy = (vy / len) * half;
      ctx.moveTo(sx - ux, sy - uy);
      ctx.lineTo(sx + ux, sy + uy);
    }
  }
  if (!workExceeded()) ctx.stroke(); // ran out of Σ/Π work (Phase 12a): not drawn
  ctx.restore();
  if (workExceeded()) return;

  // Solution curves through the row's starting points, integrated in axis
  // coordinates (dv/du; the same as dy/dx on linear axes), so the steps are even on
  // screen whichever axes are log.
  const slope = slopeInAxes(vp, r.f);
  const h = v1 - v0;
  for (const [x0, y0] of row.odePoints || []) {
    const a0 = axisX(vp, x0);
    const b0 = axisY(vp, y0);
    if (!Number.isFinite(a0) || !Number.isFinite(b0)) continue;
    const p = solutionThrough(slope, a0, b0, u0, u1, {
      steps: g.interacting ? 300 : 900, yMin: v0 - h, yMax: v1 + h, maxJump: 40 / vp.scaleY,
    });
    if (workExceeded()) return;
    const xs = [];
    const ys = [];
    for (let i = 0; i < p.x.length; i++) {
      xs.push(vp.width / 2 + (p.x[i] - vp.cx) * vp.scaleX);
      ys.push(vp.height / 2 - (p.y[i] - vp.cy) * vp.scaleY);
    }
    drawLines(ctx, [{ x: xs, y: ys }], row.color, 2.5);
    const [sx, sy] = toScreen(vp, x0, y0);
    drawPoi(ctx, sx, sy, row.color, colors, true);
  }
}

// ---- θ / t sweep (D40) ------------------------------------------------------------------------
// A polar or parametric curve drawn as its parameter runs from the start of its range
// to the end: the rest of the curve shows faintly, with a dot (and, for polar curves,
// the radius from the origin) at the current point.
export function drawSweep(g, row, r, lines, frac, angleFactor) {
  const { ctx, vp, colors } = g;
  const { min, max } = r.domain;
  const p = min + frac * (max - min);
  let part = [];
  if (frac > 0) {
    part = r.kind === 'polar'
      ? samplePolar(r.f, min, p, vp, angleFactor)
      : sampleParametric(r.fx, r.fy, min, p, vp);
  }
  if (workExceeded()) return; // ran out of Σ/Π work (Phase 12a)
  drawLines(ctx, lines, row.color, 2.5, { alpha: 0.18 });
  drawLines(ctx, part, row.color);
  let wx;
  let wy;
  if (r.kind === 'polar') {
    const rad = r.f(p);
    wx = rad * Math.cos(p * angleFactor);
    wy = rad * Math.sin(p * angleFactor);
  } else {
    wx = r.fx(p);
    wy = r.fy(p);
  }
  if (!Number.isFinite(wx) || !Number.isFinite(wy)) return;
  const [sx, sy] = toScreen(vp, wx, wy);
  if (r.kind === 'polar' && !vp.logX && !vp.logY) {
    const [ox, oy] = toScreen(vp, 0, 0);
    drawLines(ctx, [{ x: [ox, sx], y: [oy, sy] }], row.color, 1.5, { dash: [5, 4], alpha: 0.8 });
  }
  const name = r.kind === 'polar' ? 'θ' : 't';
  drawMarker(ctx, sx, sy, row.color, `${name} = ${formatNumber(p, 4)}`, colors, vp.width, vp.height);
}
