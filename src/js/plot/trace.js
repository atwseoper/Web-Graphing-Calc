// Tracing and tapping on the graph (moved out of ui/graph-view.js in Phase 14b): which
// curve, point or mark a tap is on, where on it the trace goes, and the trace's label.
// Pure module – no DOM access.
//
// A drawn curve is { rowId, kind, color, lines, result, label?, points? }: lines in screen
// coordinates, as drawn; points { x, y, i } for scatter entries (data sets, lists of
// points, histogram tops, box-plot marks). A trace is { rowId, kind, x?, y?, t?, i? }.
import {
  toWorld, pxPerUnitX, pxPerUnitY,
} from './viewport.js';
import { nearestOnLines } from './sample.js';
import { snapToCurve } from './implicit.js';
import { formatCoordinate, formatNumber } from '../expr/format.js';

// The nearest item { sx, sy } to (sx, sy) within `radius` px, or null.
export function nearestWithin(items, sx, sy, radius) {
  let best = null;
  for (const it of items) {
    const d = Math.hypot(it.sx - sx, it.sy - sy);
    if (d <= radius && (!best || d < best.d)) best = { d, it };
  }
  return best && best.it;
}

// A draggable point's handle under the finger: within a 44 px target on touch (Phase 6a).
export function hitHandle(handles, sx, sy, pointerType) {
  return nearestWithin(handles, sx, sy, pointerType === 'mouse' ? 12 : 22);
}

// A drawn point of interest under the finger.
export function hitPoi(pois, sx, sy, pointerType) {
  return nearestWithin(pois, sx, sy, pointerType === 'mouse' ? 9 : 20);
}

// Nearest point of a scatter entry to (sx, sy): { i, dist }.
export function nearestPoint(curve, sx, sy) {
  const { x, y, i } = curve.points;
  let best = null;
  for (let k = 0; k < x.length; k++) {
    const d = Math.hypot(x[k] - sx, y[k] - sy);
    if (!best || d < best.dist) best = { i: i[k], dist: d };
  }
  return best;
}

// The curve under the finger: { curve, hit } or null. Points and scatter entries have a
// slightly larger target.
export function hitCurve(curves, sx, sy, pointerType) {
  const radius = pointerType === 'mouse' ? 10 : 24;
  let best = null;
  for (const c of curves) {
    const hit = c.kind === 'scatter' ? nearestPoint(c, sx, sy) : nearestOnLines(c.lines, sx, sy);
    if (hit && hit.dist <= (c.kind === 'point' || c.kind === 'scatter' ? radius + 6 : radius) && (!best || hit.dist < best.hit.dist)) {
      best = { curve: c, hit };
    }
  }
  return best;
}

// The trace for a finger at (sx, sy) on `curve`, or null to keep the current one (a
// sequence or implicit curve with nothing near enough).
export function traceAt(vp, curve, sx, sy) {
  const [wx, wy] = toWorld(vp, sx, sy);
  switch (curve.kind) {
    case 'cartesian':
    case 'function':
    case 'sequence': {
      // Stems of a discrete distribution, and sequences: the nearest whole number.
      const hit = curve.result.discrete || curve.result.asSequence ? nearestOnLines(curve.lines, sx, sy) : null;
      if (curve.result.asSequence && !hit) return null;
      return { rowId: curve.rowId, kind: curve.kind, x: hit ? hit.t : wx };
    }
    case 'cartesian-x':
      return { rowId: curve.rowId, kind: curve.kind, y: wy };
    case 'point':
      return { rowId: curve.rowId, kind: 'point' };
    case 'implicit': {
      const hit = nearestOnLines(curve.lines, sx, sy);
      if (!hit) return null;
      const [hx, hy] = toWorld(vp, hit.x, hit.y);
      const kx = pxPerUnitX(vp, hx);
      const ky = pxPerUnitY(vp, hy);
      const snapped = snapToCurve(curve.result.F, hx, hy, 0.5 / Math.max(kx, ky));
      const [tx, ty] = snapped && Math.hypot((snapped[0] - hx) * kx, (snapped[1] - hy) * ky) < 3 ? snapped : [hx, hy];
      return { rowId: curve.rowId, kind: 'implicit', x: tx, y: ty };
    }
    case 'scatter': {
      const hit = nearestPoint(curve, sx, sy);
      return hit ? { rowId: curve.rowId, kind: 'scatter', i: hit.i } : null;
    }
    default: {
      const hit = nearestOnLines(curve.lines, sx, sy);
      return hit ? { rowId: curve.rowId, kind: curve.kind, t: hit.t } : null;
    }
  }
}

// Where a trace is on its result, and its label: { x, y, label } or null. Coordinates are
// shown to the size of a pixel where the point is (it varies on a log axis).
export function tracePosition(vp, r, tr, angle) {
  const pxAt = (x) => 1 / pxPerUnitX(vp, x);
  const pyAt = (y) => 1 / pxPerUnitY(vp, y);
  const fmt = (x, y) => `(${formatCoordinate(x, pxAt(x))}, ${formatCoordinate(y, pyAt(y))})`;
  switch (r.kind) {
    case 'cartesian':
    case 'function': {
      const y = r.f(tr.x);
      return Number.isFinite(y) ? { x: tr.x, y, label: fmt(tr.x, y) } : null;
    }
    case 'sequence': {
      const y = r.f(tr.x);
      return Number.isFinite(y) ? { x: tr.x, y, label: `${r.name}(${formatNumber(tr.x, 8)}) = ${formatNumber(y, 8)}` } : null;
    }
    case 'cartesian-x': {
      const x = r.f(tr.y);
      return Number.isFinite(x) ? { x, y: tr.y, label: fmt(x, tr.y) } : null;
    }
    case 'parametric': {
      const x = r.fx(tr.t);
      const y = r.fy(tr.t);
      return Number.isFinite(x) && Number.isFinite(y) ? { x, y, label: fmt(x, y) } : null;
    }
    case 'polar': {
      const rad = r.f(tr.t);
      if (!Number.isFinite(rad)) return null;
      const a = angle === 'deg' ? (tr.t * Math.PI) / 180 : tr.t;
      const theta = angle === 'deg' ? `${formatNumber(tr.t, 4)}°` : formatCoordinate(tr.t, 0.001);
      const x = rad * Math.cos(a);
      const y = rad * Math.sin(a);
      return { x, y, label: `r = ${formatCoordinate(rad, Math.min(pxAt(x), pyAt(y)))}, θ = ${theta}` };
    }
    case 'point':
      return { x: r.x, y: r.y, label: fmt(r.x, r.y) };
    case 'implicit':
      return { x: tr.x, y: tr.y, label: fmt(tr.x, tr.y) };
    case 'bins': {
      const b = r.bins[tr.i];
      if (!b) return null;
      const label = `${formatNumber(b.lo, 6)} ≤ ${r.column} < ${formatNumber(b.hi, 6)}: ${b.count}`;
      return { x: (b.lo + b.hi) / 2, y: b.count, label };
    }
    case 'box': {
      const m = r.marks[tr.i];
      if (!m) return null;
      return { x: m[1], y: toWorld(vp, 0, r.mid)[1], label: `${m[0]}: ${formatNumber(m[1], 8)}` };
    }
    case 'points': {
      const x = r.xs[tr.i];
      const y = r.ys[tr.i];
      return Number.isFinite(x) && Number.isFinite(y) ? { x, y, label: `(${formatNumber(x, 8)}, ${formatNumber(y, 8)})` } : null;
    }
    case 'scatter': {
      const p = r.set.points[tr.i];
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
      const sig = r.set.hasSigma && p.s > 0 ? ` ± ${formatNumber(p.s, 4)}` : '';
      return { x: p.x, y: p.y, label: `(${formatNumber(p.x, 8)}, ${formatNumber(p.y, 8)}${sig})${p.off ? ' · left out' : ''}` };
    }
    default:
      return null;
  }
}
