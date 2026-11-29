// Definite integrals by adaptive Gauss–Kronrod 7/15 quadrature, with a tanh-sinh
// fallback for endpoint singularities. Pure module.
//
// integrate(f, a, b) -> { value, error, evaluations, ok, message? }
//
// 1. A scan of SCAN_N + 1 evenly spaced points (ends left out, as they may be singular)
//    looks for undefined values. A run of them is a real gap and is reported; a single
//    bad point with good values right beside it (sin(x)/x at 0, 1/√|x| at 0) splits the
//    range there, and each side is integrated separately (11a, D67).
// 2. Each piece starts as START_PANELS panels, so a narrow peak in a wide range is seen
//    (∫ e^(−x²) over ±10⁴). While a panel spans several scan steps, its Gauss–Kronrod
//    value is checked against the scan's values inside it; a big disagreement counts as
//    error, so the panel is refined rather than trusted.
// 3. The panel with the largest error estimate (|K15 − G7|) is bisected until the total
//    is below the tolerance.
// 4. A piece that doesn't converge that way is tried by tanh-sinh quadrature, which
//    handles integrable endpoint singularities (x^(−0.9) at 0) that bisection can't
//    reach; the better-converged answer is kept.
// Integrals that diverge at a split point say so: "goes to infinity near x = 0".

export const SCAN_N = 2048;
export const START_PANELS = 32;
const MAX_SPLITS = 20;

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
  for (let j = 0; j < 7; j++) {
    const dx = h * XGK[j];
    const f1 = f(c - dx);
    const f2 = f(c + dx);
    if (badX === null) {
      if (!Number.isFinite(f1)) badX = c - dx;
      else if (!Number.isFinite(f2)) badX = c + dx;
    }
    const s = f1 + f2;
    k += WGK[j] * s;
    if (j % 2 === 1) g += WG[(j - 1) / 2] * s;
  }
  return { a, b, value: k * h, error: Math.abs((k - g) * h), badX };
}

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

// Adaptive Gauss–Kronrod over one piece [a, b], checked against the scan.
function adaptive(f, a, b, scan, opts) {
  const { absTol, relTol, maxIntervals } = opts;
  const { xs, ys, h: sh, absTotal } = scan;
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
    for (const q of parts) {
      value += q.value;
      error += q.error;
    }
    return { value, error };
  };
  let { value, error } = total();
  const minWidth = (b - a) * 1e-13;
  while (parts.length < maxIntervals) {
    const bad = parts.find((p) => p.badX !== null);
    if (bad) return { badX: bad.badX };
    if (error <= Math.max(absTol, relTol * Math.abs(value))) break;
    let worst = 0;
    for (let i = 1; i < parts.length; i++) if (parts[i].error > parts[worst].error) worst = i;
    const p = parts[worst];
    if (p.b - p.a < minWidth) break;
    const m = 0.5 * (p.a + p.b);
    parts.splice(worst, 1, panel(p.a, m), panel(m, p.b));
    ({ value, error } = total());
  }
  const bad = parts.find((p) => p.badX !== null);
  if (bad) return { badX: bad.badX };
  return { value, error };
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

export function integrate(f, a, b, opts = {}) {
  const o = {
    absTol: opts.absTol ?? 1e-12,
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
  if (splits.length > MAX_SPLITS) return undefinedResult(f, a, b, evaluations);
  const scan = { xs: { a, n }, ys, h: sh, absTotal };

  // 2–4. Integrate each piece; a bad node found on the way adds a split and starts again.
  for (;;) {
    const ends = [a, ...splits.sort((p, q) => p - q), b];
    const pieces = [];
    let restart = false;
    for (let k = 0; k + 1 < ends.length; k++) {
      const pa = ends[k];
      const pb = ends[k + 1];
      let r = adaptive(counted, pa, pb, scan, o);
      if (r.badX !== undefined) {
        if (splits.length >= MAX_SPLITS || !isolated(counted, r.badX, a, b)) return undefinedResult(f, a, b, evaluations);
        splits.push(r.badX);
        restart = true;
        break;
      }
      const tol = Math.max(o.absTol, o.relTol * Math.abs(r.value));
      if (!(r.error <= 10 * tol) || !Number.isFinite(r.value)) {
        const ts = tanhSinh(counted, pa, pb, tol);
        if (ts && Number.isFinite(ts.value) && !(ts.error >= r.error)) r = ts;
      }
      pieces.push({ a: pa, b: pb, ...r });
    }
    if (restart) continue;

    let value = 0;
    let error = 0;
    for (const p of pieces) {
      value += p.value;
      error += p.error;
    }
    const tol = Math.max(o.absTol, o.relTol * Math.abs(value));
    const out = { value, error, evaluations, ok: true };
    const diverges = (p) => !Number.isFinite(p.value) || p.error > 1e-3 * Math.abs(p.value) + 1e3 * tol;
    const failed = pieces.find(diverges);
    if (failed) {
      out.ok = false;
      const at = [failed.a, failed.b].find((x) => splits.includes(x));
      out.message = at !== undefined
        ? `The integral doesn't converge: the function goes to infinity near x = ${fmt(at)}`
        : "The integral doesn't seem to converge – the function may go to infinity in this range";
    } else if (error > 10 * tol) {
      out.message = 'The estimate may be inaccurate: the integrand is hard to integrate here (a spike, a singularity or fast oscillation)';
    }
    return out;
  }
}
