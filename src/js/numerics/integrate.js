// Definite integrals by adaptive Gauss–Kronrod 7/15 quadrature, with a tanh-sinh
// fallback for endpoint singularities. Pure module.
//
// integrate(f, a, b) -> { value, error, evaluations, ok, message? }
//
// 1. A scan of SCAN_N + 1 evenly spaced points (ends left out, as they may be singular)
//    looks for undefined values. A run of them is a real gap and is reported; a single
//    bad point with good values right beside it (sin(x)/x at 0, 1/√|x| at 0) splits the
//    range there, and each side is integrated separately (11a, D67).
// 2. Narrow features the scan can step over (15b, D83): probes close in on each end and
//    on 0, and each sharp local maximum of the scan is searched for the peak between its
//    points; a pole found that way (|x − 0.3|^(−0.9), tan x at π/2) is split at too.
// 3. Each piece starts as START_PANELS panels, so a narrow peak in a wide range is seen
//    (∫ e^(−x²) over ±10⁴). A panel's Gauss–Kronrod value is checked against the scan's
//    values inside it, and its nodes against every value known inside it (probes, peaks,
//    points panels were split at): a big disagreement counts as error, so the panel is
//    refined rather than trusted.
// 4. The panel with the largest error estimate (|K15 − G7|) is bisected until the total
//    is below the tolerance: 10⁻¹⁰ of the value, but not less than 10⁻¹³ of ∫|f|.
// 5. Near a piece's end where f is singular and the doubles can't get close (anywhere but
//    0), f is fitted by a power law or logarithm and the last stretch integrated from the
//    fit (endModel). A piece that doesn't converge is tried by tanh-sinh quadrature,
//    which handles integrable endpoint singularities at 0 (x^(−0.9)) that bisection
//    can't reach; the better-converged answer is kept.
// Integrals that diverge at a split point say so: "goes to infinity near x = 0". When f
// was 0 at every point sampled, the result says a narrow spike could have been missed.

export const SCAN_N = 2048;
export const START_PANELS = 32;
const MAX_SPLITS = 20;
// A panel whose nodes are all below this fraction of a value known inside it is distrusted.
const WITNESS_RATIO = 1e-3;
// Probes towards each end, and towards 0, at 2^−k of the range (15b).
const PROBE_FROM = 12;
const PROBE_TO = 64;
// Sharp local maxima of the scan searched for the peak between its points (15b).
const MAX_PEAKS = 32;

// Kronrod nodes (positive half, 0 last) and weights; Gauss weights for the odd nodes.
const XGK = [
  0.991455371120812639206854697526329, 0.949107912342758524526189684047851,
  0.864864423359769072789712788640926, 0.741531185599394439863864773280788,
  0.586087235467691130294144845693013, 0.405845151377397166906606412076961,
  0.207784955007898467600689403773245, 0,
];
const WGK = [
  0.022935322010529224963732008058970, 0.063092092629978553290700663189204,
  0.104790010322250183839876322541518, 0.140653259715525918745189590510238,
  0.169004726639267902826583426598550, 0.190350578064785409913256402421014,
  0.204432940075298892414161999234649, 0.209482141084727828012999174891714,
];
const WG = [
  0.129484966168869693270611432679082, 0.279705391489276667901467771423780,
  0.381830050505118944950369775488975, 0.417959183673469387755102040816327,
];

function gk15(f, a, b) {
  const c = 0.5 * (a + b);
  const h = 0.5 * (b - a);
  const fc = f(c);
  let k = fc * WGK[7];
  let g = fc * WG[3];
  let badX = Number.isFinite(fc) ? null : c;
  let top = Math.abs(fc);
  let kabs = Math.abs(fc) * WGK[7];
  for (let j = 0; j < 7; j++) {
    const dx = h * XGK[j];
    const f1 = f(c - dx);
    const f2 = f(c + dx);
    if (badX === null) {
      if (!Number.isFinite(f1)) badX = c - dx;
      else if (!Number.isFinite(f2)) badX = c + dx;
    }
    top = Math.max(top, Math.abs(f1), Math.abs(f2));
    kabs += WGK[j] * (Math.abs(f1) + Math.abs(f2));
    const s = f1 + f2;
    k += WGK[j] * s;
    if (j % 2 === 1) g += WG[(j - 1) / 2] * s;
  }
  return { a, b, value: k * h, error: Math.abs((k - g) * h), badX, top, mass: kabs * h };
}

const EPS = 2.220446049250313e-16;
const fmt = (v) => String(Number(v.toPrecision(6))).replace('-', '−');

// Describe where f is undefined or infinite in [a, b], from a fine scan.
function undefinedResult(f, a, b, evaluations) {
  const n = 2000;
  const bad = (x) => !Number.isFinite(f(x));
  let first = -1;
  let last = -1;
  for (let i = 0; i <= n; i++) {
    if (bad(a + ((b - a) * i) / n)) {
      if (first < 0) first = i;
      last = i;
    }
  }
  const step = (b - a) / n;
  // Sharpen an edge between a bad sample and a good one by bisection, then round
  // away noise below a millionth of the range.
  const edge = (xBad, xGood) => {
    for (let k = 0; k < 60; k++) {
      const m = 0.5 * (xBad + xGood);
      if (bad(m)) xBad = m;
      else xGood = m;
    }
    const unit = 10 ** Math.floor(Math.log10((b - a) * 1e-6));
    return Math.round(xBad / unit) * unit + 0;
  };
  let where;
  if (first < 0) {
    where = ' somewhere in this range';
  } else {
    const lo = first > 0 ? edge(a + first * step, a + (first - 1) * step) : a;
    const hi = last < n ? edge(a + last * step, a + (last + 1) * step) : b;
    where = hi - lo <= (b - a) * 1e-3 ? ` near x = ${fmt((lo + hi) / 2)}` : ` for some x between ${fmt(lo)} and ${fmt(hi)}`;
  }
  return { value: NaN, error: NaN, evaluations: evaluations + n + 1, ok: false, message: `The function is undefined or infinite${where}` };
}

// Tanh-sinh (double exponential) quadrature over [a, b]. Nodes crowd towards the ends
// double-exponentially, and their distance from each end is worked out directly, so
// a singularity at an end that is 0 (or any exactly representable point) is approached
// to within about 1e−300. Returns { value, error } or null if f is undefined at a node
// away from the ends. The error estimate is the change from the previous level plus
// the size of the outermost terms used (large when the integral diverges at an end).
const TS_TMAX = 6.6;
const TS_MAX_LEVEL = 7;
export function tanhSinh(f, a, b, tol) {
  const c = 0.5 * (a + b);
  const h = 0.5 * (b - a);
  const HP = Math.PI / 2;
  let sum = 0;
  let edge = 0;
  let failed = false;
  // Adds the terms at ±t; tracks the outermost term used on each side.
  const outer = [0, 0];
  const outerT = [-1, -1];
  const add = (t) => {
    const s = HP * Math.sinh(t);
    const e2 = Math.exp(-2 * s);
    const d = (h * 2 * e2) / (1 + e2);
    const w = (h * HP * Math.cosh(t) * 4 * e2) / ((1 + e2) * (1 + e2));
    if (!(w > 0) || !(d > 0)) return;
    const sides = [a + d, b - d];
    for (let k = 0; k < 2; k++) {
      const x = sides[k];
      if (x <= a || x >= b) continue;
      const v = f(x);
      if (!Number.isFinite(v)) {
        failed = true;
        continue;
      }
      sum += w * v;
      if (t > outerT[k]) {
        outerT[k] = t;
        outer[k] = Math.abs(w * v);
      }
    }
  };
  sum = HP * h * f(c);
  if (!Number.isFinite(sum)) return null;
  for (let t = 1; t <= TS_TMAX; t += 1) add(t);
  if (failed) return null;
  let step = 1;
  let prev = sum * step;
  let error = Infinity;
  for (let level = 1; level <= TS_MAX_LEVEL; level++) {
    const half = step / 2;
    for (let t = half; t <= TS_TMAX; t += step) add(t);
    if (failed) return null;
    step = half;
    const value = sum * step;
    edge = (outer[0] + outer[1]) * step;
    error = Math.abs(value - prev) + edge;
    prev = value;
    if (level >= 3 && error <= tol) break;
  }
  return { value: prev, error };
}

// The error allowed: relTol of the value, but not less than relTol/1000 of ∫|f| (where
// positive and negative parts cancel, the value can't be found to its own relative
// accuracy). A fixed 1e−12 used to be allowed whatever the scale, so the integral of a
// peak of area 10⁻⁵ was taken as right when 5·10⁻⁷ of it was missing (15b), and anything
// of size 10⁻¹² could have been accepted unchecked. opts.absTol still sets a floor.
function tolerance(value, mass, opts) {
  return Math.max(opts.relTol * Math.abs(value), 1e-3 * opts.relTol * mass, opts.absTol, 1e-300);
}

// Adaptive Gauss–Kronrod over one piece [a, b], checked against the scan and against
// the other points where f is known (15b): a panel whose nodes are all far smaller than
// a value f is known to take inside it hasn't seen what is there (a spike between its
// nodes, a decay right at an end), so it counts as having an error of that size and is
// split until its nodes find it.
function adaptive(f, a, b, scan, opts) {
  const { maxIntervals } = opts;
  const { xs, ys, h: sh, absTotal, witnesses } = scan;
  // The largest |f| known in [pa, pb]: scan points and other witnesses (sorted by x).
  const known = (pa, pb) => {
    let w = 0;
    const i0 = Math.max(1, Math.ceil((pa - xs.a) / sh - 1e-9));
    const i1 = Math.min(xs.n - 1, Math.floor((pb - xs.a) / sh + 1e-9));
    for (let i = i0; i <= i1; i++) if (Number.isFinite(ys[i])) w = Math.max(w, Math.abs(ys[i]));
    let lo = 0;
    let hi = witnesses.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (witnesses[mid].x < pa) lo = mid + 1;
      else hi = mid;
    }
    for (let j = lo; j < witnesses.length && witnesses[j].x <= pb; j++) w = Math.max(w, witnesses[j].y);
    return w;
  };
  // The scan's estimate of ∫ over [pa, pb] (points on an edge count half), its
  // absolute version, and how many scan steps the panel spans.
  const scanCheck = (p) => {
    const span = (p.b - p.a) / sh;
    if (span < 8) return 0;
    const i0 = Math.max(1, Math.ceil((p.a - xs.a) / sh - 1e-9));
    const i1 = Math.min(xs.n - 1, Math.floor((p.b - xs.a) / sh + 1e-9));
    let est = 0;
    let estAbs = 0;
    for (let i = i0; i <= i1; i++) {
      const x = xs.a + i * sh;
      const onEdge = Math.abs(x - p.a) < 1e-9 * sh || Math.abs(x - p.b) < 1e-9 * sh;
      const wgt = onEdge ? 0.5 : 1;
      if (!Number.isFinite(ys[i])) continue;
      est += wgt * ys[i];
      estAbs += wgt * Math.abs(ys[i]);
    }
    est *= sh;
    estAbs *= sh;
    const gap = Math.abs(p.value - est);
    return gap > 0.25 * estAbs && gap > 1e-9 * absTotal ? gap : 0;
  };
  const panel = (pa, pb) => {
    const p = gk15(f, pa, pb);
    p.error = Math.max(p.error, scanCheck(p));
    const w = known(pa, pb);
    if (w > 0 && p.top < WITNESS_RATIO * w) p.error = Math.max(p.error, 0.5 * w * (pb - pa));
    return p;
  };
  const parts = [];
  for (let i = 0; i < START_PANELS; i++) {
    const pa = a + ((b - a) * i) / START_PANELS;
    const pb = i === START_PANELS - 1 ? b : a + ((b - a) * (i + 1)) / START_PANELS;
    parts.push(panel(pa, pb));
  }
  const total = () => {
    let value = 0;
    let error = 0;
    let mass = 0;
    for (const q of parts) {
      value += q.value;
      error += q.error;
      mass += q.mass;
    }
    return { value, error, mass };
  };
  let { value, error, mass } = total();
  // Not below 64 doubles: narrower panels' nodes round onto their ends.
  const minWidth = Math.max((b - a) * 1e-13, 64 * ulpOf(Math.max(Math.abs(a), Math.abs(b))));
  while (parts.length < maxIntervals) {
    const bad = parts.find((p) => p.badX !== null);
    if (bad) return { badX: bad.badX };
    if (error <= tolerance(value, mass, opts)) break;
    let worst = 0;
    for (let i = 1; i < parts.length; i++) if (parts[i].error > parts[worst].error) worst = i;
    const p = parts[worst];
    if (p.b - p.a < minWidth) break;
    const m = 0.5 * (p.a + p.b);
    // The point a panel is split at becomes known too, so that a neighbour whose nodes
    // all miss the tail of a peak just found is distrusted in turn (a Gaussian's tail
    // beyond 5σ, 5·10⁻⁷ of its area, was otherwise lost).
    const fm = f(m);
    if (Number.isFinite(fm) && fm !== 0) {
      let lo = 0;
      let hi = witnesses.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (witnesses[mid].x < m) lo = mid + 1;
        else hi = mid;
      }
      witnesses.splice(lo, 0, { x: m, y: Math.abs(fm) });
    }
    parts.splice(worst, 1, panel(p.a, m), panel(m, p.b));
    ({ value, error, mass } = total());
  }
  const bad = parts.find((p) => p.badX !== null);
  if (bad) return { badX: bad.badX };
  return { value, error, mass };
}

// A bad point is isolated when f has values just either side of it.
function isolated(f, x, a, b) {
  const w = b - a;
  for (const d of [1e-10 * w, 1e-6 * w, 1e-3 * w]) {
    for (const y of [x - d, x + d]) {
      if (y <= a || y >= b) continue;
      if (!Number.isFinite(f(y))) return false;
    }
  }
  return true;
}

// The gap between x and the next double away from 0.
const bits = new DataView(new ArrayBuffer(8));
function ulpOf(x) {
  const a = Math.abs(x);
  if (a === 0) return Number.MIN_VALUE;
  bits.setFloat64(0, a);
  bits.setBigUint64(0, bits.getBigUint64(0) + 1n);
  return bits.getFloat64(0) - a;
}

// The largest |f| in (l, r), around a point m where |f| = ym is larger than at the
// scan's points either side, by golden-section search that keeps the best point found
// inside the bracket (15b). Where f underflows to 0 on most of the bracket (a narrow
// Gaussian), comparing two zeros says nothing, and the plain search dropped the peak.
// Returns { x, y } at the best point, or { singular: x } when f is undefined or infinite
// at a point it meets, or grows without limit as the search closes in (a pole between
// two doubles).
function peakSearch(f, l, m, r, ym) {
  const C = 0.3819660112501051;
  let best = { x: m, y: ym };
  for (let k = 0; k < 300; k++) {
    if (r - l <= 4 * ulpOf(Math.max(Math.abs(l), Math.abs(r)))) break;
    const x = r - best.x > best.x - l ? best.x + C * (r - best.x) : best.x - C * (best.x - l);
    if (x === best.x) break;
    const v = f(x);
    if (!Number.isFinite(v)) return { singular: x };
    const y = Math.abs(v);
    if (y > best.y) {
      if (x > best.x) l = best.x;
      else r = best.x;
      best = { x, y };
    } else if (x > best.x) {
      r = x;
    } else {
      l = x;
    }
  }
  // The point itself may be a double just beside the best one (or 0, which the search
  // closes in on without reaching); at a pole that no double hits, |f| is still growing
  // at the scale of the doubles.
  const u = ulpOf(best.x);
  if (l - u <= 0 && r + u >= 0 && !Number.isFinite(f(0))) return { singular: 0 };
  for (let k = -4; k <= 4; k++) {
    const x = best.x + k * u;
    if (x > l - u && x < r + u && !Number.isFinite(f(x))) return { singular: x };
  }
  const away = Math.max(Math.abs(f(best.x - 2 ** 20 * u)), Math.abs(f(best.x + 2 ** 20 * u)));
  if (best.y > 1024 * away) return { singular: best.x };
  return best;
}

// Near an end e of a piece (s = +1 for [e, …], −1 for […, e]): what f does as x → e
// (15b). Doubles near e are about ulp(e) apart, so away from 0 a singularity at e can't
// be approached closer than about 10⁻¹⁶·|e|, and for |x − e|^(−0.95) a fifth of the area
// lies closer than that. So near a singular end f is fitted, from points t = t₀/2^k
// from it (t₀ = 2³⁴ ulps, so x = e ± t is exact), by
//   f ≈ B + A·(t^(−p) − 1)/p,
// which is A·t^(−p) + const for a power law and B − A·ln t at p = 0; p comes from the
// ratios of successive differences, Richardson-extrapolated. The integral over the last t₀
// is then exact for the model; the piece is integrated numerically up to e ± t₀.
// Returns null where f is regular at e (or e is 0, where the doubles reach it), else
// { cut: t₀, tail, error, diverges }, or { unmodelled: true } when the fit doesn't hold.
const MODEL_CUT = 2 ** 34;
const MODEL_STEPS = 10;
function endModel(f, e, s, len) {
  const t0 = MODEL_CUT * ulpOf(e);
  if (!(t0 > 1e-250) || t0 > len / 8) return null;
  const g = [];
  for (let k = 0; k <= MODEL_STEPS; k++) {
    const v = f(e + s * (t0 / 2 ** k));
    if (!Number.isFinite(v)) return null;
    g.push(v);
  }
  const d = [];
  for (let k = 0; k < MODEL_STEPS; k++) d.push(g[k + 1] - g[k]);
  // Differences of one sign, each a steady multiple of the last, as for a power law or a
  // logarithm. Anything else (constant, noise, oscillation) is left to the quadrature.
  if (!d.every((v) => v !== 0 && Math.sign(v) === Math.sign(d[0]))) return null;
  const ps = [];
  for (let k = 0; k + 1 < MODEL_STEPS; k++) ps.push(Math.log2(d[k + 1] / d[k]));
  const n = ps.length;
  // f bounded at e (smooth: p = −1, a √ cusp: −0.5): the quadrature reaches the end.
  if (ps[n - 1] < -0.25) return null;
  const drift = Math.abs(ps[n - 1] - ps[n - 2]);
  if (!(drift < 0.01) || !(Math.abs(ps[n - 2] - ps[n - 3]) < 0.05)) return { unmodelled: true };
  // The estimates of p drift by O(t) far from e and pick up rounding noise close to it
  // (for 1/√(1 − x²) at 1, from rounding 1 − x²): of the Richardson-extrapolated values,
  // the one that agrees best with its neighbour is taken, and their difference is its
  // error.
  let p = 2 * ps[n - 1] - ps[n - 2];
  let dp = drift;
  for (let k = 1; k + 1 < n; k++) {
    const r0 = 2 * ps[k] - ps[k - 1];
    const r1 = 2 * ps[k + 1] - ps[k];
    if (Math.abs(r1 - r0) < dp) {
      dp = Math.abs(r1 - r0);
      p = r1;
    }
  }
  dp += 1e-12;
  if (p >= 1 - 3 * dp) return { cut: t0, tail: NaN, error: Infinity, diverges: true };
  // With p fixed: f ≈ B + A·(t^(−p) − 1)/p + C·t^(1−p), the last term being the next one
  // in A·t^(−p)·(1 + γt) (without it, 1/√(1 − x²) was 3·10⁻⁷ out over the last t₀, t₀/12).
  // The differences give D_k·t_k^p = α + κ·t_k, with α = A·(2^p − 1)/p and
  // κ = C·(2^(p−1) − 1), from two of them; B from the point nearest e.
  const model = (q) => {
    const tk = (k) => t0 / 2 ** k;
    const e1 = d[2] * tk(2) ** q;
    const e2 = d[4] * tk(4) ** q;
    const kappa = (e1 - e2) / (tk(2) - tk(4));
    const alpha = e2 - kappa * tk(4);
    const A = alpha * (q === 0 ? 1 / Math.LN2 : q / Math.expm1(q * Math.LN2));
    const C = kappa / Math.expm1((q - 1) * Math.LN2);
    const shape = (t) => (q === 0 ? -Math.log(t) : Math.expm1(-q * Math.log(t)) / q); // (t^(−q) − 1)/q
    const tK = tk(MODEL_STEPS);
    const B = g[MODEL_STEPS] - A * shape(tK) - C * tK ** (1 - q);
    const at = (t) => B + A * shape(t) + C * t ** (1 - q);
    // ∫₀^t₀ of it: B·t₀ + A·t₀·(t₀^(−q)/(1 − q) − 1)/q + C·t₀^(2−q)/(2 − q).
    const L = Math.log(t0);
    const inner = q === 0 ? 1 - L : (Math.expm1(-q * L) + q) / (q * (1 - q));
    return { at, tail: B * t0 + A * t0 * inner + (C * t0 ** (2 - q)) / (2 - q) };
  };
  const m = model(p);
  const value = m.tail;
  // Its error: from p's, and from how far the model misses the points it was fitted to.
  let miss = 0;
  for (let k = 0; k <= MODEL_STEPS; k++) miss = Math.max(miss, Math.abs(m.at(t0 / 2 ** k) - g[k]));
  const error = Math.abs(model(p + dp).tail - value) + Math.abs(model(p - dp).tail - value)
    + miss * t0 + 4 * EPS * Math.abs(value);
  return { cut: t0, tail: value, error, diverges: false };
}

export function integrate(f, a, b, opts = {}) {
  const o = {
    absTol: opts.absTol ?? 0,
    relTol: opts.relTol ?? 1e-10,
    maxIntervals: opts.maxIntervals ?? 2500,
  };
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return { value: NaN, error: NaN, evaluations: 0, ok: false, message: 'The limits must be finite numbers' };
  }
  if (a === b) return { value: 0, error: 0, evaluations: 0, ok: true };
  if (a > b) {
    const r = integrate(f, b, a, opts);
    return { ...r, value: -r.value };
  }

  let evaluations = 0;
  const counted = (x) => {
    evaluations++;
    return f(x);
  };

  // 1. Scan (the ends are left out).
  const n = SCAN_N;
  const sh = (b - a) / n;
  const ys = new Float64Array(n + 1);
  let absTotal = 0;
  const splits = [];
  for (let i = 1; i < n; i++) {
    ys[i] = counted(a + i * sh);
    if (Number.isFinite(ys[i])) absTotal += Math.abs(ys[i]) * sh;
  }
  for (let i = 1; i < n; i++) {
    if (Number.isFinite(ys[i])) continue;
    // A run of bad points is a real gap.
    if ((i > 1 && !Number.isFinite(ys[i - 1])) || (i < n - 1 && !Number.isFinite(ys[i + 1]))) {
      return undefinedResult(f, a, b, evaluations);
    }
    const x = a + i * sh;
    if (!isolated(counted, x, a, b)) return undefinedResult(f, a, b, evaluations);
    splits.push(x);
  }

  // Other points where f is known (15b): probes closing in on each end, and on 0, where
  // narrow features usually sit (a decay from an end, e^(−x²) over ±10⁶, which the scan
  // can miss altogether), and the peaks between the scan's points that its sharp local
  // maxima suggest (a Lorentzian narrower than the scan's steps). A point where f is
  // undefined or infinite is split at, as for the scan.
  const witnesses = [];
  let allZero = ys.every((v, i) => i === 0 || i === n || v === 0);
  const addSplit = (x) => {
    if (splits.includes(x)) return true;
    if (!isolated(counted, x, a, b)) return false;
    splits.push(x);
    return true;
  };
  for (let k = PROBE_FROM; k <= PROBE_TO; k++) {
    const d = (b - a) * 2 ** -k;
    for (const x of [a + d, b - d, ...(a < 0 && b > 0 ? [-d, d] : [])]) {
      if (!(x > a && x < b)) continue;
      const v = counted(x);
      if (!Number.isFinite(v)) {
        if (!addSplit(x)) return undefinedResult(f, a, b, evaluations);
        continue;
      }
      if (v !== 0) allZero = false;
      witnesses.push({ x, y: Math.abs(v) });
    }
  }
  const sharp = [];
  for (let i = 1; i < n; i++) {
    const y = Math.abs(ys[i]);
    if (!(y > 0) || !Number.isFinite(y)) continue;
    const left = i > 1 ? Math.abs(ys[i - 1]) : 0;
    const right = i < n - 1 ? Math.abs(ys[i + 1]) : 0;
    if (!(y >= left && y >= right && Math.min(left, right) < 0.9 * y)) continue;
    if (!Number.isFinite(left) || !Number.isFinite(right)) continue;
    sharp.push({ i, y });
  }
  sharp.sort((p, q) => q.y - p.y);
  for (const { i } of sharp.slice(0, MAX_PEAKS)) {
    const pk = peakSearch(counted, a + (i - 1) * sh, a + i * sh, a + (i + 1) * sh, Math.abs(ys[i]));
    if (pk.singular !== undefined) {
      if (pk.singular > a && pk.singular < b && !addSplit(pk.singular)) return undefinedResult(f, a, b, evaluations);
    } else if (pk.y > 0) {
      witnesses.push(pk);
    }
  }
  if (splits.length > MAX_SPLITS) return undefinedResult(f, a, b, evaluations);
  witnesses.sort((p, q) => p.x - q.x);
  const scan = { xs: { a, n }, ys, h: sh, absTotal, witnesses };

  // 2–4. Integrate each piece; a bad node found on the way adds a split and starts again.
  // A piece's end where f is singular (away from 0) is modelled over its last stretch
  // (endModel); the rest is integrated numerically.
  for (;;) {
    const ends = [a, ...splits.sort((p, q) => p - q), b];
    const pieces = [];
    let restart = false;
    for (let k = 0; k + 1 < ends.length; k++) {
      const pa = ends[k];
      const pb = ends[k + 1];
      const len = pb - pa;
      const models = [endModel(counted, pa, 1, len), endModel(counted, pb, -1, len)];
      const div = models.findIndex((m) => m && m.diverges);
      if (div >= 0) {
        pieces.push({ a: pa, b: pb, value: NaN, error: Infinity, at: div ? pb : pa });
        continue;
      }
      const cut = models.map((m) => (m && !m.unmodelled ? m : null));
      const lo = pa + (cut[0] ? cut[0].cut : 0);
      const hi = pb - (cut[1] ? cut[1].cut : 0);
      let r = adaptive(counted, lo, hi, scan, o);
      if (r.badX !== undefined && splits.includes(r.badX)) {
        // A node that rounded onto a split it already has: that end can't be reached.
        pieces.push({ a: pa, b: pb, value: NaN, error: Infinity, at: r.badX });
        continue;
      }
      if (r.badX !== undefined) {
        if (splits.length >= MAX_SPLITS || !isolated(counted, r.badX, a, b)) return undefinedResult(f, a, b, evaluations);
        splits.push(r.badX);
        restart = true;
        break;
      }
      const tol = tolerance(r.value, r.mass ?? 0, o);
      if (!(r.error <= 10 * tol) || !Number.isFinite(r.value)) {
        const ts = tanhSinh(counted, lo, hi, tol);
        if (ts && Number.isFinite(ts.value) && !(ts.error >= r.error)) r = ts;
      }
      let { value, error } = r;
      let mass = r.mass ?? Math.abs(r.value);
      for (const m of cut) {
        if (!m) continue;
        value += m.tail;
        error += m.error;
        mass += Math.abs(m.tail);
      }
      pieces.push({ a: pa, b: pb, value, error, mass });
    }
    if (restart) continue;

    let value = 0;
    let error = 0;
    let mass = 0;
    for (const p of pieces) {
      value += p.value;
      error += p.error;
      mass += p.mass ?? 0;
    }
    const tol = tolerance(value, mass, o);
    const out = { value, error, evaluations, ok: true };
    const diverges = (p) => !Number.isFinite(p.value) || p.error > 1e-3 * Math.abs(p.value) + 1e3 * tol;
    const failed = pieces.find(diverges);
    if (failed) {
      out.ok = false;
      const at = failed.at ?? [failed.a, failed.b].find((x) => splits.includes(x));
      out.message = at !== undefined
        ? `The integral doesn't converge: the function goes to infinity near x = ${fmt(at)}`
        : "The integral doesn't seem to converge – the function may go to infinity in this range";
    } else if (error > 10 * tol) {
      out.message = 'The estimate may be inaccurate: the integrand is hard to integrate here (a spike, a singularity or fast oscillation)';
    } else if (allZero) {
      out.message = 'The estimate may be inaccurate: the function was 0 at every point sampled, so a spike narrower than about 1/2,000 of the range would be missed';
    }
    return out;
  }
}
