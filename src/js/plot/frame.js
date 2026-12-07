// Framing the graph (moved out of ui/graph-view.js in Phase 14b): the view that makes
// the visible graphs fill the screen (“Zoom to fit graphs”), one that shows a range of x,
// and one that shows a rectangle of the plane. Pure module – no DOM access.
import {
  zoomAt, toWorld, worldBounds, axisX, axisY, axisFit,
} from './viewport.js';
import { contour } from './implicit.js';
import { stemPoints } from './marks.js';
import { dataBounds } from '../data/table.js';
import { cobwebPath, cobwebSteps } from '../numerics/cobweb.js';
import { isPlottable, fieldValue } from '../expr/panel.js';

// Set one axis to show world values lo…hi (axis coordinates handle log axes; a range
// reaching ≤ 0 on a log axis shows three decades below its top).
export function withRange(vp, axis, lo, hi, pad) {
  const x = axis === 'x';
  const f = axisFit(x ? vp.logX : vp.logY, lo, hi, x ? vp.width : vp.height, pad);
  if (!f) return vp;
  return x
    ? { ...vp, cx: f.c, scaleX: f.scale ?? vp.scaleX }
    : { ...vp, cy: f.c, scaleY: f.scale ?? vp.scaleY };
}

// The view that shows a rectangle of the plane with a margin (e.g. a newly imported data
// set). A single value gets a margin either side: ±w on a linear axis, a factor of 3 on a
// log one.
export function boundsViewport(vp, { xMin, xMax, yMin, yMax }) {
  let w = xMax - xMin;
  let hgt = yMax - yMin;
  if (!(w > 0)) w = Math.max(Math.abs(xMin), 1);
  if (!(hgt > 0)) hgt = Math.max(Math.abs(yMin), 1);
  const pad = 0.1;
  const span = (log, lo, hi, d) => (hi > lo ? [lo, hi] : log ? [lo / 3, lo * 3] : [lo - d / 2, lo + d / 2]);
  const [x0, x1] = span(vp.logX, xMin, xMax, w);
  const [y0, y1] = span(vp.logY, yMin, yMax, hgt);
  const pf = pad / (1 + 2 * pad); // the same margin as before, as a share of the canvas
  return withRange(withRange(vp, 'x', x0, x1, pf), 'y', y0, y1, pf);
}

// The view in which the visible graphs fill the screen, or null when there is nothing
// to fit. Cartesian graphs fit vertically over the current x range; parametric, polar and
// point rows fit in both directions. Ranges are worked out in axis coordinates, so values
// ≤ 0 on a log axis are left out. state: { rows, data }; analysis: analyse's result.
export function fitViewport(vp, state, analysis) {
  const xs = [];
  const ys = [];
  let only1D = true; // only y = f(x) / x = g(y) curves: fit one direction
  let round = false; // parametric, polar or point rows: keep circles round
  const N = 400;
  // Evenly across the screen, which is evenly in log x on a log axis.
  const xAt = (k) => toWorld(vp, (vp.width * k) / N, 0)[0];
  const yAt = (k) => toWorld(vp, 0, (vp.height * k) / N)[1];
  state.rows.forEach((row, i) => {
    const r = analysis.rows[i];
    if (row.hidden || !isPlottable(r)) return;
    if (r.kind === 'family') r.members.forEach((m) => addResult(m, row));
    else addResult(r, row);
  });
  function addResult(r, row) {
    if (r.kind === 'inequality' || r.kind === 'slope') return; // they fill the plane
    if (r.kind === 'points') {
      only1D = false;
      round = true;
      r.xs.forEach((x, k) => {
        if (Number.isFinite(x) && Number.isFinite(r.ys[k])) {
          xs.push(x);
          ys.push(r.ys[k]);
        }
      });
      return;
    }
    if (r.kind === 'implicit') {
      // What can be seen of it now (an implicit curve has no natural range).
      only1D = false;
      round = true;
      for (const l of contour(r.F, vp, { cell: 6 })) {
        for (let k = 0; k < l.x.length; k++) {
          const [wx, wy] = toWorld(vp, l.x[k], l.y[k]);
          xs.push(wx);
          ys.push(wy);
        }
      }
      return;
    }
    if (r.kind === 'sequence' && row.cobweb && r.cobweb) {
      // The cobweb's staircase, with y = x at 45°.
      const wanted = cobwebSteps(fieldValue(analysis, row.cobwebN));
      const path = cobwebPath(r.cobweb.g, r.cobweb.u0, wanted.steps || 20);
      const vals = [...path.xs, ...path.ys];
      xs.push(...vals);
      ys.push(...vals);
      only1D = false;
      round = true;
    } else if (r.kind === 'sequence') {
      // The terms in view, or the first ones from where it starts.
      for (const p of stemPoints(r.f, vp, r.lowest)) ys.push(r.f(p.t[0]));
      if (!ys.length) {
        const { xMax } = worldBounds(vp);
        for (let n = r.lowest; n <= Math.max(r.lowest + 20, xMax); n++) {
          const y = r.f(n);
          if (Number.isFinite(y)) { xs.push(n); ys.push(y); }
        }
        only1D = false;
      }
    } else if ((r.kind === 'cartesian' || r.kind === 'function') && (r.discrete || r.asSequence)) {
      for (const p of stemPoints(r.f, vp)) ys.push(r.f(p.t[0])); // the stems, at whole numbers
    } else if (r.kind === 'cartesian' || r.kind === 'function') {
      for (let k = 0; k <= N; k++) {
        const y = r.f(xAt(k));
        if (Number.isFinite(y)) ys.push(y);
      }
    } else if (r.kind === 'cartesian-x') {
      for (let k = 0; k <= N; k++) {
        const x = r.f(yAt(k));
        if (Number.isFinite(x)) xs.push(x);
      }
    } else {
      only1D = false;
      round = true;
      if (r.kind === 'point') {
        xs.push(r.x);
        ys.push(r.y);
      } else {
        const { min, max } = r.domain;
        const a = analysis.angle === 'deg' ? Math.PI / 180 : 1;
        for (let k = 0; k <= N; k++) {
          const t = min + ((max - min) * k) / N;
          let x;
          let y;
          if (r.kind === 'polar') {
            const rad = r.f(t);
            x = rad * Math.cos(t * a);
            y = rad * Math.sin(t * a);
          } else {
            x = r.fx(t);
            y = r.fy(t);
          }
          if (Number.isFinite(x) && Number.isFinite(y)) { xs.push(x); ys.push(y); }
        }
      }
    }
  }
  // Data sets count in full (their extremes aren't outliers to trim, unlike the odd
  // spike in a sampled curve).
  const data = dataBounds(state.data ? state.data.sets : [], { positiveX: vp.logX, positiveY: vp.logY });
  if (data) only1D = false;
  const toU = (x) => axisX(vp, x);
  const toV = (y) => axisY(vp, y);
  // In axis coordinates; values a log axis can't show drop out here.
  const us = xs.map(toU).filter(Number.isFinite);
  const vs = ys.map(toV).filter(Number.isFinite);
  const du = data ? [data.xMin, data.xMax].map(toU).filter(Number.isFinite) : [];
  const dv = data ? [data.yMin, data.yMax].map(toV).filter(Number.isFinite) : [];
  if (!us.length && !vs.length && !du.length && !dv.length) return null;

  // The middle 98% of the sampled values (the odd spike is trimmed), and all of extra.
  const range = (arr, extra) => {
    if (!arr.length && !extra.length) return null;
    const s = [...arr].sort((p, q) => p - q);
    let lo = s.length ? s[Math.floor(s.length * 0.01)] : Infinity;
    let hi = s.length ? s[Math.ceil(s.length * 0.99) - 1] : -Infinity;
    for (const v of extra) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    return [lo, hi];
  };
  const pad = 0.08;
  const next = { ...vp };
  const ry = range(vs, dv);
  const rx = range(us, du);
  if (ry) {
    const [lo, hi] = ry;
    const span = hi - lo;
    next.cy = (lo + hi) / 2;
    if (span > 1e-12) next.scaleY = (vp.height * (1 - 2 * pad)) / span;
  }
  if (rx && (!only1D || !ry)) {
    const [lo, hi] = rx;
    const span = hi - lo;
    next.cx = (lo + hi) / 2;
    if (span > 1e-12) next.scaleX = (vp.width * (1 - 2 * pad)) / span;
  }
  if (round && !vp.logX && !vp.logY) {
    // Keep circles round when fitting parametric and polar curves.
    const s = Math.min(next.scaleX, next.scaleY);
    next.scaleX = s;
    next.scaleY = s;
  }
  return zoomAt(next, next.width / 2, next.height / 2, 1); // zoomAt(…, 1) applies the scale limits
}
