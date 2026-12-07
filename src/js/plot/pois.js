// Points of interest on the graph (moved out of ui/graph-view.js in Phase 14b): roots,
// extrema, y-intercepts and intersections of a y = f(x) curve in the visible x range, how
// points that coincide on screen are merged, and their labels. Pure module – no DOM access.
import { toScreen, worldBounds, axisRange } from './viewport.js';
import { pointsOfInterest } from '../numerics/analysis.js';
import { formatNumber } from '../expr/format.js';

export const POI_NAMES = {
  root: 'Root', max: 'Maximum', min: 'Minimum', 'y-intercept': 'y-intercept', intersection: 'Intersection',
};

// The points of interest of r ({ f, derivative? }) in the view, with intersections with
// `others` ([{ id, f, df }]). On a log x axis they are searched evenly in log x, and there
// is no y-intercept.
export function poisInView(vp, r, others) {
  const d = r.derivative ? r.derivative() : null;
  const samples = Math.round(Math.min(800, Math.max(200, vp.width)));
  if (vp.logX) {
    // f(10^u) has the same roots, extrema and intersections, and its derivative is
    // f′(x)·x·ln 10.
    const [u0, u1] = axisRange(vp, 'x');
    const wrap = (fn) => (fn ? (u) => fn(10 ** u) : undefined);
    const dwrap = (fn) => (fn ? (u) => { const x = 10 ** u; return fn(x) * x * Math.LN10; } : undefined);
    const found = pointsOfInterest({ f: wrap(r.f), df: dwrap(d && d.f) }, u0, u1, {
      others: others.map((o) => ({ ...o, f: wrap(o.f), df: dwrap(o.df) })), samples,
    });
    return found.filter((p) => p.kind !== 'y-intercept').map((p) => ({ ...p, x: 10 ** p.x }));
  }
  const { xMin, xMax } = worldBounds(vp);
  return pointsOfInterest({ f: r.f, df: d ? d.f : undefined }, xMin, xMax, { others, samples });
}

// The cache key for a row's points of interest: the x range and the other curves.
export function poiKey(vp, others) {
  const { xMin, xMax } = worldBounds(vp);
  return `${xMin}|${xMax}|${others.map((o) => o.id).join(',')}`;
}

// "Minimum · y-intercept (0, −4)".
export function poiLabel(kinds, x, y) {
  return `${kinds.map((k) => POI_NAMES[k]).join(' · ')} (${formatNumber(x, 7)}, ${formatNumber(y, 7)})`;
}

// Points that are on screen (within 10 px of it), with those that coincide on screen
// merged (a double root is also a minimum, etc.): [{ …p, sx, sy, kinds }].
export function mergePois(vp, pois) {
  const out = [];
  for (const p of pois) {
    const [sx, sy] = toScreen(vp, p.x, p.y);
    if (!Number.isFinite(sx) || !Number.isFinite(sy) || sx < -10 || sx > vp.width + 10 || sy < -10 || sy > vp.height + 10) continue;
    const same = out.find((q) => Math.hypot(q.sx - sx, q.sy - sy) < 3);
    if (same) {
      if (!same.kinds.includes(p.kind)) same.kinds.push(p.kind);
    } else {
      out.push({ ...p, sx, sy, kinds: [p.kind] });
    }
  }
  return out;
}
