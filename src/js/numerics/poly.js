// Polynomial roots, including complex ones. Pure module – no DOM access.
//
// polyRoots(coeffs) with coeffs in ascending order (c0 + c1·x + … + cn·xⁿ) returns
// { roots: [{ re, im, multiplicity, residual }], degree, iterations, converged }.
// Degrees 1 and 2 use closed forms (the quadratic in its cancellation-free form);
// higher degrees use the Aberth–Ehrlich method, polished with Newton steps.
// Repeated roots are reported once with their multiplicity (the mean of the
// cluster, which is more accurate than its members). A cluster only counts as a
// repeated root when p and its derivatives up to order m − 1 all vanish there to
// rounding level (11a), so distinct roots that happen to be close stay separate.

const EPS = 2.220446049250313e-16;

// p(z) and p'(z) for complex z = (re, im), coefficients ascending.
export function polyEval(c, re, im) {
  let pr = 0;
  let pi = 0;
  let dr = 0;
  let di = 0;
  for (let k = c.length - 1; k >= 0; k--) {
    // d = d·z + p ; p = p·z + c[k]
    const ndr = dr * re - di * im + pr;
    const ndi = dr * im + di * re + pi;
    dr = ndr;
    di = ndi;
    const npr = pr * re - pi * im + c[k];
    const npi = pr * im + pi * re;
    pr = npr;
    pi = npi;
  }
  return { pr, pi, dr, di };
}

// Σ |c_k|·|z|^k: the size that rounding errors in evaluating p(z) are relative to.
function sizeAt(c, re, im) {
  const r = Math.hypot(re, im);
  let size = 0;
  for (let k = c.length - 1; k >= 0; k--) size = size * r + Math.abs(c[k]);
  return size;
}

function cdiv(ar, ai, br, bi) {
  const d = br * br + bi * bi;
  return [(ar * br + ai * bi) / d, (ai * br - ar * bi) / d];
}

function aberth(c) {
  const n = c.length - 1;
  // Starting points on a circle whose radius bounds the roots (Fujiwara bound).
  let radius = 0;
  for (let k = 0; k < n; k++) {
    const r = Math.abs(c[k] / c[n]) ** (1 / (n - k));
    radius = Math.max(radius, k === 0 ? r / 2 ** (1 / n) : r);
  }
  radius = Math.max(2 * radius, 1e-300);
  const zr = new Float64Array(n);
  const zi = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const t = (2 * Math.PI * k) / n + 0.4;
    zr[k] = 0.5 * radius * Math.cos(t);
    zi[k] = 0.5 * radius * Math.sin(t);
  }
  const done = new Uint8Array(n);
  let iterations = 0;
  let converged = false;
  for (let it = 0; it < 500; it++) {
    iterations = it + 1;
    let active = 0;
    for (let k = 0; k < n; k++) {
      if (done[k]) continue;
      active++;
      const { pr, pi, dr, di } = polyEval(c, zr[k], zi[k]);
      if (pr === 0 && pi === 0) {
        done[k] = 1;
        continue;
      }
      const [wr, wi] = cdiv(pr, pi, dr, di); // Newton correction p/p'
      let sr = 0;
      let si = 0;
      for (let j = 0; j < n; j++) {
        if (j === k) continue;
        const [ir, ii] = cdiv(1, 0, zr[k] - zr[j], zi[k] - zi[j]);
        sr += ir;
        si += ii;
      }
      // offset = w / (1 − w·s)
      const denr = 1 - (wr * sr - wi * si);
      const deni = -(wr * si + wi * sr);
      const [or, oi] = cdiv(wr, wi, denr, deni);
      if (!Number.isFinite(or) || !Number.isFinite(oi)) continue;
      zr[k] -= or;
      zi[k] -= oi;
      if (Math.hypot(or, oi) <= 4 * EPS * Math.hypot(zr[k], zi[k])) done[k] = 1;
    }
    if (!active) {
      converged = true;
      break;
    }
  }
  // Roots that rounding perturbs (clusters, close or repeated roots) never take steps
  // as small as 4ε|z|, so (x − 1)(x − 2)…(x − 6) used all 500 iterations and was
  // reported as not converged, though its roots were right to 13 digits (13a). A root
  // where p is down to the rounding error of evaluating it has converged as far as it
  // can.
  if (!converged) {
    converged = true;
    for (let k = 0; k < n && converged; k++) {
      if (done[k]) continue;
      const { pr, pi } = polyEval(c, zr[k], zi[k]);
      if (!(Math.hypot(pr, pi) <= 8 * n * EPS * sizeAt(c, zr[k], zi[k]))) converged = false;
    }
  }
  return { zr, zi, iterations, converged };
}

// Newton steps on the full polynomial while they reduce |p|.
function polish(c, re, im) {
  let { pr, pi } = polyEval(c, re, im);
  for (let s = 0; s < 4; s++) {
    const e = polyEval(c, re, im);
    const [wr, wi] = cdiv(e.pr, e.pi, e.dr, e.di);
    if (!Number.isFinite(wr) || !Number.isFinite(wi)) break;
    const nr = re - wr;
    const ni = im - wi;
    const n = polyEval(c, nr, ni);
    if (Math.hypot(n.pr, n.pi) >= Math.hypot(pr, pi)) break;
    re = nr;
    im = ni;
    pr = n.pr;
    pi = n.pi;
  }
  return [re, im];
}

// A root of multiplicity m is a simple root of the (m−1)th derivative, where Newton's
// method converges quickly and accurately. Steps are kept while they stay within
// maxMove of the start (the cluster's own size: its mean can be off by that much).
function refineRepeated(c, re, im, m, maxMove) {
  let d = [...c];
  for (let k = 1; k < m; k++) d = d.slice(1).map((v, i) => v * (i + 1));
  let r = re;
  let i = im;
  for (let s = 0; s < 8; s++) {
    const e = polyEval(d, r, i);
    const [wr, wi] = cdiv(e.pr, e.pi, e.dr, e.di);
    if (!Number.isFinite(wr) || !Number.isFinite(wi)) break;
    r -= wr;
    i -= wi;
    if (Math.hypot(wr, wi) <= EPS * Math.max(1, Math.hypot(r, i))) break;
  }
  const moved = Math.hypot(r - re, i - im);
  return moved <= maxMove ? [r, i] : [re, im];
}

// Does p have a root of multiplicity m at z? True when p^(k)(z), k = 0 … m − 1, are
// all at the level of rounding error in evaluating them, measured against
// Σ |d_i|·|z|^i for the k-th derivative's coefficients d. For distinct roots that are
// merely close (13 roots 0.05 apart), the higher derivatives are far from 0 there.
const REPEAT_TOL = 64;
function repeatedAt(c, re, im, m) {
  const n = c.length - 1;
  const r = Math.hypot(re, im);
  let d = [...c];
  for (let k = 0; k < m; k++) {
    if (k > 0) d = d.slice(1).map((v, i) => v * (i + 1));
    const { pr, pi } = polyEval(d, re, im);
    let size = 0;
    for (let i = d.length - 1; i >= 0; i--) size = size * r + Math.abs(d[i]);
    if (Math.hypot(pr, pi) > REPEAT_TOL * (n + 1) * EPS * size) return false;
  }
  return true;
}

export function polyRoots(coeffs) {
  const c = [...coeffs];
  while (c.length && c[c.length - 1] === 0) c.pop();
  if (c.length < 2) return { roots: [], degree: Math.max(0, c.length - 1), iterations: 0, converged: true };
  if (c.some((v) => !Number.isFinite(v))) throw new RangeError('Coefficients must be finite');
  const degree = c.length - 1;
  const raw = [];
  // Exact zero roots.
  let zeros = 0;
  while (c[0] === 0) {
    c.shift();
    zeros++;
  }
  const n = c.length - 1;
  // Scaled by a power of two (exact) so the largest coefficient is about 1: with
  // coefficients near 10¹⁵⁰, p(z)² overflowed inside the complex division and the
  // iteration stalled with roots off by 1 (13a). Scaling doesn't move the roots.
  // Not when that would push the smallest coefficient below the normal range.
  const big = c.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const small = c.reduce((m, v) => (v !== 0 ? Math.min(m, Math.abs(v)) : m), Infinity);
  const shift = 2 ** -Math.round(Math.log2(big));
  if (shift !== 1 && shift > 0 && Number.isFinite(shift) && small * shift >= 2 ** -1000) {
    for (let k = 0; k <= n; k++) c[k] *= shift;
  }
  let iterations = 0;
  let converged = true;
  if (n === 1) {
    raw.push([-c[0] / c[1], 0]);
  } else if (n === 2) {
    // Scaled by the largest coefficient, so b² and 4ac can't overflow (11a).
    const s = Math.max(Math.abs(c[0]), Math.abs(c[1]), Math.abs(c[2]));
    const [cc, b, a] = [c[0] / s, c[1] / s, c[2] / s];
    const disc = b * b - 4 * a * cc;
    if (disc >= 0) {
      const q = -0.5 * (b + (b >= 0 ? 1 : -1) * Math.sqrt(disc));
      const r1 = q / a;
      const r2 = q !== 0 ? cc / q : r1;
      raw.push([r1, 0], [r2, 0]);
    } else {
      const re = -b / (2 * a);
      const im = Math.sqrt(-disc) / (2 * Math.abs(a));
      raw.push([re, im], [re, -im]);
    }
  } else if (n > 2) {
    const r = aberth(c);
    iterations = r.iterations;
    converged = r.converged;
    for (let k = 0; k < n; k++) raw.push(polish(c, r.zr[k], r.zi[k]));
  }

  // Group repeated roots. A root of multiplicity m can only be found to about ε^(1/m),
  // so m roots are a candidate group when they all lie within a few ε^(1/m) of their
  // mean. That alone merges distinct roots once m is large (4·ε^(1/24) is 0.9), so a
  // candidate is accepted only if p, p′, …, p^(m−1) all nearly vanish at its centre
  // (see repeatedAt); otherwise smaller groups are tried, down to single roots.
  const groups = [];
  if (zeros) groups.push({ re: 0, im: 0, multiplicity: zeros });
  const used = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    if (used[i]) continue;
    const order = [];
    for (let j = 0; j < raw.length; j++) if (!used[j]) order.push(j);
    const dist = (j) => Math.hypot(raw[j][0] - raw[i][0], raw[j][1] - raw[i][1]);
    order.sort((p, q) => dist(p) - dist(q));
    const candidates = [];
    for (let m = 2; m <= Math.min(order.length, 24); m++) {
      const members = order.slice(0, m);
      const re = members.reduce((acc, j) => acc + raw[j][0], 0) / m;
      const im = members.reduce((acc, j) => acc + raw[j][1], 0) / m;
      const tol = 4 * EPS ** (1 / m) * Math.max(1, Math.hypot(re, im));
      if (members.every((j) => Math.hypot(raw[j][0] - re, raw[j][1] - im) <= tol)) candidates.push({ members, re, im, tol });
    }
    let group = { members: [i], re: raw[i][0], im: raw[i][1] };
    for (let k = candidates.length - 1; k >= 0; k--) {
      const cand = candidates[k];
      const m = cand.members.length;
      const [re, im] = refineRepeated(c, cand.re, cand.im, m, cand.tol);
      if (repeatedAt(c, re, im, m)) {
        group = { members: cand.members, re, im };
        break;
      }
    }
    for (const j of group.members) used[j] = 1;
    groups.push({ re: group.re, im: group.im, multiplicity: group.members.length });
  }
  const full = coeffs.slice(0, degree + 1);
  const scale = full.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const roots = groups.map((g) => {
    let { re, im } = g;
    // Real coefficients: an imaginary part at rounding level is zero. Repeated roots
    // are only accurate to about √ε, so they get a looser threshold.
    const tiny = (g.multiplicity > 1 ? 1e-6 : 1e-10) * Math.max(1, Math.abs(re));
    if (Math.abs(im) <= tiny) im = 0;
    // Likewise a real part that is rounding noise next to the imaginary part (±i).
    if (im !== 0 && Math.abs(re) <= 1e-13 * Math.abs(im)) re = 0;
    const { pr, pi } = polyEval(full, re, im);
    return { re, im, multiplicity: g.multiplicity, residual: Math.hypot(pr, pi) / (scale || 1) };
  });
  // Real roots first (ascending), then complex ones by real part.
  roots.sort((p, q) => (Math.abs(p.im) > 0) - (Math.abs(q.im) > 0) || p.re - q.re || q.im - p.im);
  return { roots, degree, iterations, converged };
}
