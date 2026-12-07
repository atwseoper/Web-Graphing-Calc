// Screen geometry for what the graph draws, as pure functions of the viewport (moved out
// of ui/graph-view.js in Phase 14b): where fills meet the edge on a log axis, the stems of
// discrete distributions and sequences, the shades of a family's curves, and confidence
// and prediction bands. Pure module – no DOM access.
import {
  screenY, toScreen, toWorld, worldBounds,
} from './viewport.js';

// px beyond the canvas edge that fills reach.
export const FILL_EDGE = 10;

// On a log y axis, values ≤ 0 lie below the graph: fills (integrals, bands, error bars,
// Riemann rectangles) run to just past the bottom edge.
export function fillY(vp, y) {
  const sy = screenY(vp, y);
  if (Number.isFinite(sy)) return sy;
  return vp.logY && y <= 0 ? vp.height + FILL_EDGE : NaN;
}

// Where fills start from: the x axis, or just past the bottom edge on a log y axis.
export function baselineY(vp) {
  return vp.logY ? vp.height + FILL_EDGE : screenY(vp, 0);
}

// y = binompdf(10, 0.3, x) and the like are drawn as stems at whole numbers (Phase 7b):
// each stem is a one-point "line" { x: [sx], y: [sy], t: [k] }, so it can be tapped and
// traced. Also the points of a sequence (Phase 9b), from n = lowest. At most MAX_STEMS,
// spread evenly over the view.
export const MAX_STEMS = 4000;
export function stemPoints(f, vp, lowest = -Infinity) {
  const { xMin, xMax } = worldBounds(vp);
  const lo = Math.max(lowest, Math.ceil(vp.logX ? Math.max(xMin, 1) : xMin));
  const hi = Math.floor(xMax);
  if (!(hi >= lo)) return [];
  const every = Math.max(1, Math.ceil((hi - lo + 1) / MAX_STEMS));
  const out = [];
  for (let k = lo; k <= hi; k += every) {
    const y = f(k);
    if (!Number.isFinite(y)) continue;
    const [sx, sy] = toScreen(vp, k, y);
    if (Number.isFinite(sx) && Number.isFinite(sy)) out.push({ x: [sx], y: [sy], t: [k] });
  }
  return out;
}

// Shades of a row's colour for the curves of a family (Phase 9a): from a little darker
// than the colour for the first element to a little lighter for the last.
export function familyShade(hex, k, n) {
  if (n <= 1 || !/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(...c);
  const min = Math.min(...c);
  const l = (max + min) / 2;
  const d = max - min;
  let hue = 0;
  let sat = 0;
  if (d > 0) {
    sat = d / (1 - Math.abs(2 * l - 1));
    if (max === c[0]) hue = ((c[1] - c[2]) / d) % 6;
    else if (max === c[1]) hue = (c[2] - c[0]) / d + 2;
    else hue = (c[0] - c[1]) / d + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  const t = k / (n - 1) - 0.5;
  const light = Math.min(0.82, Math.max(0.2, l + t * 0.4));
  return `hsl(${hue.toFixed(1)}, ${(sat * 100).toFixed(1)}%, ${(light * 100).toFixed(1)}%)`;
}

// A fit's 95% confidence band (and prediction band, for 'both' on an unweighted fit with
// a residual SD), evenly spaced across the screen: { xs, cLo, cHi, pred, pLo, pHi }, with
// NaN where the fit or its variance is undefined. r: the fit result ({ f, meanVar, q, s,
// weighted }).
export function bandEdges(vp, bands, r) {
  const N = Math.max(60, Math.round(vp.width / 3));
  const xs = new Array(N + 1);
  const cLo = new Array(N + 1);
  const cHi = new Array(N + 1);
  const pLo = new Array(N + 1);
  const pHi = new Array(N + 1);
  const pred = bands === 'both' && !r.weighted && Number.isFinite(r.s);
  for (let k = 0; k <= N; k++) {
    // Evenly spaced across the screen (so in log x on a log axis).
    xs[k] = (vp.width * k) / N;
    const x = toWorld(vp, xs[k], 0)[0];
    const y = r.f(x);
    const v = r.meanVar(x);
    const okv = Number.isFinite(y) && Number.isFinite(v) && v >= 0;
    const half = okv ? r.q * Math.sqrt(v) : NaN;
    cLo[k] = okv ? fillY(vp, y - half) : NaN;
    cHi[k] = okv ? fillY(vp, y + half) : NaN;
    if (pred) {
      const ph = okv ? r.q * Math.sqrt(v + r.s * r.s) : NaN;
      pLo[k] = okv ? screenY(vp, y - ph) : NaN;
      pHi[k] = okv ? screenY(vp, y + ph) : NaN;
    }
  }
  return {
    xs, cLo, cHi, pred, pLo, pHi,
  };
}

// The unbroken stretches of ys (finite values) as lines { x, y } over xs.
export function finiteRuns(xs, ys) {
  const out = [];
  let cur = null;
  ys.forEach((y, k) => {
    if (Number.isFinite(y)) {
      if (!cur) out.push(cur = { x: [], y: [] });
      cur.x.push(xs[k]);
      cur.y.push(y);
    } else cur = null;
  });
  return out;
}
