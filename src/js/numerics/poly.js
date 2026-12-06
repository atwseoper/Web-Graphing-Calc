// Polynomial roots, including complex ones. Pure module – no DOM access.
//
// polyRoots(coeffs) with coeffs in ascending order (c0 + c1·x + … + cn·xⁿ) returns
// { roots: [{ re, im, multiplicity, residual, uncertainty }], degree, iterations,
// converged }. Degrees 1 and 2 use closed forms (the quadratic in its cancellation-free
// form); higher degrees use the Aberth–Ehrlich method, polished with Newton steps.
// Repeated roots are reported once with their multiplicity, at a centre refined as a
// simple root of p^(m−1), which is more accurate than the cluster's members. A cluster
// counts as a repeated root only when p and its derivatives up to order m − 1 vanish
// there to rounding level (11a) and it stands apart from the other roots by more than
// rounding can spread it (15a), so distinct roots that happen to be close stay separate.
// uncertainty is how far rounding in the coefficients can move each root (for a repeated
// root, its centre), and spread how far apart the m roots of the polynomial as given lie
// around a repeated root: rounding in the coefficients splits a repeated root, and it can
// also merge close distinct roots into what looks like one. Solve shows sensitive roots
// to fewer figures, and says when a repeated root was found spread out (15a).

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
  for (let it = 0; it < 500; it++) {
    iterations = it + 1;
    let active = 0;
    for (let k = 0; k < n; k++) {
      if (done[k]) continue;
      active++;
      const { pr, pi, dr, di } = polyEval(c, zr[k], zi[k]);
      // Inside a cluster from a repeated root, p is only rounding noise, so steps never
      // get small: the roots wandered there for all 500 iterations, and one could drift
      // ten times further out than the rest and be left unconverged (15a). A root where
      // p is down to the rounding error of evaluating it is as good as it can get.
      if (Math.hypot(pr, pi) <= 2 * n * EPS * sizeAt(c, zr[k], zi[k])) {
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
    if (!active) break;
  }
  return { zr, zi, iterations };
}

// Further Aberth sweeps with p evaluated in double-double (15a). In ordinary arithmetic
// the iteration stops once p is down to its rounding noise, and where that noise is
// large (repeated or crowded roots, degree-20 polynomials) the roots are left only
// roughly placed and real roots slightly complex. Without that noise the same sweeps
// find the roots of the polynomial as given, to about the accuracy its coefficients
// allow; the repulsion between roots keeps two from settling on one.
function aberthDD(c, zr, zi) {
  const n = c.length - 1;
  const ql = new Float64Array(c.length);
  const done = new Uint8Array(n);
  for (let it = 0; it < 40; it++) {
    let active = 0;
    for (let k = 0; k < n; k++) {
      if (done[k]) continue;
      active++;
      const { pr, pi, dr, di } = ddEval(c, ql, zr[k], zi[k]);
      if (Math.hypot(pr, pi) <= 4 * (n + 1) * EPS * EPS * sizeAt(c, zr[k], zi[k])) {
        done[k] = 1;
        continue;
      }
      const [wr, wi] = cdiv(pr, pi, dr, di);
      let sr = 0;
      let si = 0;
      for (let j = 0; j < n; j++) {
        if (j === k) continue;
        const [ir, ii] = cdiv(1, 0, zr[k] - zr[j], zi[k] - zi[j]);
        sr += ir;
        si += ii;
      }
      const [or, oi] = cdiv(wr, wi, 1 - (wr * sr - wi * si), -(wr * si + wi * sr));
      if (!Number.isFinite(or) || !Number.isFinite(oi)) {
        done[k] = 1;
        continue;
      }
      zr[k] -= or;
      zi[k] -= oi;
      if (Math.hypot(or, oi) <= 2 * EPS * Math.hypot(zr[k], zi[k])) done[k] = 1;
    }
    if (!active) break;
  }
}

// Taylor coefficients of p about z, a_k = p^(k)(z)/k! for k = 0 … upto, by repeated
// synthetic division, and the sizes S_k = Σ_i |c_i|·C(i, k)·|z|^(i−k) that rounding
// errors in them are relative to. A root of multiplicity m at z has a_0 … a_(m−1) = 0.
function taylorAt(c, re, im, upto) {
  const n = c.length - 1;
  const ar = Float64Array.from(c);
  const ai = new Float64Array(n + 1);
  const s = Float64Array.from(c, Math.abs);
  const r = Math.hypot(re, im);
  const top = Math.min(upto, n);
  for (let k = 0; k <= top; k++) {
    for (let j = n - 1; j >= k; j--) {
      const nr = ar[j] + re * ar[j + 1] - im * ai[j + 1];
      ai[j] += re * ai[j + 1] + im * ar[j + 1];
      ar[j] = nr;
      s[j] += r * s[j + 1];
    }
  }
  return { ar, ai, s };
}

// The coefficients carry rounding errors of a few ε relative to their size (from typing
// 0.1, or from expanding (x + 0.1)⁵), and p is evaluated in double-double, so roots are
// found to the accuracy those errors allow (15a). COEFF_ERROR is the relative error
// allowed for. A root of multiplicity m at z then spreads into m roots up to about
// R = max over k < m of (COEFF_ERROR·S_k / |a_m|)^(1 / (m − k)) from z: the sizes of
// a_m·t^m and of the error in a_k·t^k are equal there.
const COEFF_ERROR = 4 * EPS;
function spreadRadius(t, m) {
  const am = Math.hypot(t.ar[m], t.ai[m]);
  let radius = 0;
  for (let k = 0; k < m; k++) radius = Math.max(radius, ((COEFF_ERROR * t.s[k]) / am) ** (1 / (m - k)));
  return radius;
}

// Double-double arithmetic (a value is hi + lo, about 32 digits) for refining repeated
// roots: error-free sum and product (Dekker's split, as there is no fused multiply-add).
function twoSum(a, b) {
  const s = a + b;
  const v = s - a;
  return [s, (a - (s - v)) + (b - v)];
}
const SPLITTER = 134217729; // 2^27 + 1
function twoProd(a, b) {
  const p = a * b;
  let t = SPLITTER * a;
  const ah = t - (t - a);
  const al = a - ah;
  t = SPLITTER * b;
  const bh = t - (t - b);
  const bl = b - bh;
  return [p, ((ah * bh - p) + ah * bl + al * bh) + al * bl];
}
// (hi, lo) + (bh, bl) and (hi, lo)·b, renormalised.
function ddAdd(ah, al, bh, bl) {
  const [s, e] = twoSum(ah, bh);
  const lo = e + al + bl;
  const hi = s + lo;
  return [hi, lo - (hi - s)];
}
function ddMul(ah, al, b) {
  const [p, e] = twoProd(ah, b);
  const lo = e + al * b;
  const hi = p + lo;
  return [hi, lo - (hi - p)];
}

// q(z) and q′(z) for double-double coefficients (qh, ql), in double-double, returned
// rounded to doubles. Accurate unless q is ill-conditioned beyond about 10¹⁶ at z.
function ddEval(qh, ql, re, im) {
  let [prh, prl, pih, pil] = [0, 0, 0, 0];
  let [drh, drl, dih, dil] = [0, 0, 0, 0];
  for (let k = qh.length - 1; k >= 0; k--) {
    // d = d·z + p
    let [a, b] = ddMul(drh, drl, re);
    let [c, d] = ddMul(dih, dil, -im);
    let [xr, xl] = ddAdd(a, b, c, d);
    [xr, xl] = ddAdd(xr, xl, prh, prl);
    [a, b] = ddMul(drh, drl, im);
    [c, d] = ddMul(dih, dil, re);
    let [yr, yl] = ddAdd(a, b, c, d);
    [yr, yl] = ddAdd(yr, yl, pih, pil);
    [drh, drl, dih, dil] = [xr, xl, yr, yl];
    // p = p·z + q_k
    [a, b] = ddMul(prh, prl, re);
    [c, d] = ddMul(pih, pil, -im);
    [xr, xl] = ddAdd(a, b, c, d);
    [xr, xl] = ddAdd(xr, xl, qh[k], ql[k]);
    [a, b] = ddMul(prh, prl, im);
    [c, d] = ddMul(pih, pil, re);
    [yr, yl] = ddAdd(a, b, c, d);
    [prh, prl, pih, pil] = [xr, xl, yr, yl];
  }
  return { pr: prh + prl, pi: pih + pil, dr: drh + drl, di: dih + dil };
}

// Binomial coefficient C(i, k) as a double-double: exact while below 2¹⁰⁶ (C(100, 50) is
// 10²⁹), where a double is exact only below 2⁵³.
function binomialDD(i, k) {
  let b = 1n;
  for (let j = 1; j <= k; j++) b = (b * BigInt(i - k + j)) / BigInt(j);
  const hi = Number(b);
  return [hi, Number(b - BigInt(hi))];
}

// A root of multiplicity m is a simple root of the (m−1)th derivative, where Newton's
// method converges quickly (11a). Evaluated in ordinary arithmetic, rounding left the
// centre of a six-fold root among others off by 10⁻⁷ although the coefficients were
// exact, so the step works with q = p^(m−1)/(m−1)!, whose coefficients are c_i·C(i, m−1),
// in double-double (15a): (x − 3)¹⁰ and (x − 1)³⁰ give exactly 3 and 1, and the centre is
// as accurate as the coefficients allow.
function refineRepeated(c, re, im, m) {
  const n = c.length - 1;
  const qh = [];
  const ql = [];
  for (let i = m - 1; i <= n; i++) {
    const [bh, bl] = binomialDD(i, m - 1);
    const [h, l] = twoProd(c[i], bh);
    const [sh, sl] = ddAdd(h, l, c[i] * bl, 0);
    qh.push(sh);
    ql.push(sl);
  }
  let r = re;
  let i = im;
  for (let s = 0; s < 12; s++) {
    const e = ddEval(qh, ql, r, i);
    const [wr, wi] = cdiv(e.pr, e.pi, e.dr, e.di);
    if (!Number.isFinite(wr) || !Number.isFinite(wi)) break;
    r -= wr;
    i -= wi;
    if (Math.hypot(wr, wi) <= EPS * Math.max(1, Math.hypot(r, i))) break;
  }
  return [r, i];
}

// How far from a repeated root at z the m roots of p as given can lie: within Fujiwara's
// bound for the roots of a_m·t^m + … + a_0, twice the largest |a_k / a_m|^(1/(m − k)),
// with the Taylor coefficients worked out in double-double, so that an exact repeated
// root, as in (x − 1)³(x + 2), has none (15a). A coefficient at the level of
// double-double's own rounding counts as 0: for (x − 1)³⁰, 10⁻²³ in a_0 would otherwise
// be a spread of 0.3.
function spreadAt(c, re, im, m) {
  const n = c.length - 1;
  const rh = Float64Array.from(c);
  const rl = new Float64Array(n + 1);
  const ih = new Float64Array(n + 1);
  const il = new Float64Array(n + 1);
  const sz = Float64Array.from(c, Math.abs);
  const r = Math.hypot(re, im);
  for (let k = 0; k <= m; k++) {
    for (let j = n - 1; j >= k; j--) {
      // a_j += z·a_(j+1)
      let [a, b] = ddMul(rh[j + 1], rl[j + 1], re);
      let [x, y] = ddMul(ih[j + 1], il[j + 1], -im);
      let [pr, pl] = ddAdd(a, b, x, y);
      [a, b] = ddMul(rh[j + 1], rl[j + 1], im);
      [x, y] = ddMul(ih[j + 1], il[j + 1], re);
      const [qr, ql] = ddAdd(a, b, x, y);
      [pr, pl] = ddAdd(rh[j], rl[j], pr, pl);
      [rh[j], rl[j]] = [pr, pl];
      [ih[j], il[j]] = ddAdd(ih[j], il[j], qr, ql);
      sz[j] += r * sz[j + 1];
    }
  }
  const size = (k) => Math.hypot(rh[k] + rl[k], ih[k] + il[k]);
  const am = size(m);
  let spread = 0;
  for (let k = 0; k < m; k++) {
    const ak = size(k);
    if (ak > 8 * (n + 1) * EPS * EPS * sz[k]) spread = Math.max(spread, (ak / am) ** (1 / (m - k)));
  }
  return 2 * spread;
}

// Does p have a root of multiplicity m at z? True when a_k, k = 0 … m − 1, are all at
// the level of rounding error in them. For distinct roots that are merely close (13
// roots 0.05 apart) this can hold too – that polynomial is within rounding of one with a
// triple root at 1.3001 – so it is not enough on its own (see the grouping below).
const REPEAT_TOL = 64;
function repeatedAt(t, n, m) {
  for (let k = 0; k < m; k++) {
    if (Math.hypot(t.ar[k], t.ai[k]) > REPEAT_TOL * (n + 1) * EPS * t.s[k]) return false;
  }
  return true;
}

// How far the coefficients' rounding errors can move a root (15a): for a simple root,
// e·S_0 / |p′(z)|; for a repeated one, its centre is a simple root of p^(m−1), which
// moves by e·S_(m−1) / (m·|a_m|), with e the coefficients' relative error. First-order
// estimates: for roots too sensitive for them to hold, they come out large, which is
// what matters.
function uncertaintyAt(c, re, im, m, e) {
  const t = taylorAt(c, re, im, m);
  const am = Math.hypot(t.ar[m], t.ai[m]);
  return (e * t.s[m - 1]) / (m * am);
}

// Coefficients that are whole numbers, or short binary fractions such as 0.5 and 0.375,
// below 2⁵³, are taken as exact: typed that way, or expanded from such factors without
// rounding. Their roots then carry only double-double's error (and are shown to 12
// figures), where (x − 1)…(x − 12) would otherwise say ± 2.7·10⁻¹⁰ about roots found
// exactly. 0.1, or anything above 2⁵³ (20! in Wilkinson's polynomial), has been rounded.
const exactCoefficients = (c) => c.every((v) => Number.isInteger(v * 1024) && Math.abs(v * 1024) <= 2 ** 53);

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
  const coeffError = exactCoefficients(c) ? 4 * (n + 1) * EPS * EPS : COEFF_ERROR;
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
    // The formula is a few ε out; the double-double sweeps finish the job, as for higher
    // degrees (15a). Not for a double root, which they could only shake apart.
    if (raw[0][0] !== raw[1][0] || raw[0][1] !== raw[1][1]) {
      const zr = Float64Array.from(raw, (z) => z[0]);
      const zi = Float64Array.from(raw, (z) => z[1]);
      aberthDD(c, zr, zi);
      raw[0] = [zr[0], zi[0]];
      raw[1] = [zr[1], zi[1]];
    }
  } else if (n > 2) {
    const r = aberth(c);
    iterations = r.iterations;
    aberthDD(c, r.zr, r.zi);
    // Converged when every root is a root of p to the rounding level of evaluating it
    // (13a), now judged after the double-double sweeps.
    for (let k = 0; k < n && converged; k++) {
      const { pr, pi } = polyEval(c, r.zr[k], r.zi[k]);
      if (!(Math.hypot(pr, pi) <= 8 * n * EPS * sizeAt(c, r.zr[k], r.zi[k]))) converged = false;
    }
    for (let k = 0; k < n; k++) raw.push([r.zr[k], r.zi[k]]);
  }

  // Group repeated roots (15a). m computed roots are taken as one root of multiplicity
  // m when, about the centre z found by refining their mean:
  // - p, p′, …, p^(m−1) all vanish at z to rounding level (repeatedAt);
  // - all m lie within MEMBERS·R of z, where R is how far rounding the coefficients can
  //   spread an m-fold root there (spreadRadius) – a fixed radius like 4·ε^(1/m) was
  //   too narrow when the rest of the polynomial is large there, and
  //   (x + 2.5)²(x + 1.75)⁵ came back as five roots about 0.005 apart;
  // - no other root lies within ISOLATION·R of z, nor within APART times the group's
  //   own spread. Close distinct roots fail one or the other: 13 roots 0.05 apart are
  //   within rounding of a polynomial with a double or a triple root, but nothing in the
  //   computed roots singles one out, so they stay separate (11a). The price is that
  //   repeated roots spread by rounding almost as far as the gaps between them, as in
  //   (x + 2.875)⁶(x + 1.875)⁶(x + 1)⁶, come back as clusters of sensitive simple roots,
  //   which Solve shows as such.
  const MEMBERS = 2;
  const ISOLATION = 2.5;
  const APART = 4;
  const groups = [];
  if (zeros) groups.push({ re: 0, im: 0, multiplicity: zeros, uncertainty: 0, spread: 0 });
  const used = new Uint8Array(raw.length);
  const dist = (j, re, im) => Math.hypot(raw[j][0] - re, raw[j][1] - im);
  for (let i = 0; i < raw.length; i++) {
    if (used[i]) continue;
    const order = [];
    for (let j = 0; j < raw.length; j++) if (!used[j]) order.push(j);
    order.sort((p, q) => dist(p, raw[i][0], raw[i][1]) - dist(q, raw[i][0], raw[i][1]));
    let group = { members: [i], re: raw[i][0], im: raw[i][1] };
    const inGroup = new Uint8Array(raw.length);
    for (let m = order.length; m >= 2; m--) {
      const members = order.slice(0, m);
      const mre = members.reduce((acc, j) => acc + raw[j][0], 0) / m;
      const mim = members.reduce((acc, j) => acc + raw[j][1], 0) / m;
      inGroup.fill(0);
      for (const j of members) inGroup[j] = 1;
      // Cheap first test, about the mean: the group must stand apart from the others.
      let spread = 0;
      for (const j of members) spread = Math.max(spread, dist(j, mre, mim));
      let gap = Infinity;
      for (let j = 0; j < raw.length; j++) if (!inGroup[j]) gap = Math.min(gap, dist(j, mre, mim));
      if (!(gap > 0.75 * APART * spread)) continue;
      const [re, im] = refineRepeated(c, mre, mim, m);
      const t = taylorAt(c, re, im, m);
      const radius = spreadRadius(t, m);
      if (!(radius > 0 && Number.isFinite(radius))) continue;
      spread = 0;
      for (const j of members) spread = Math.max(spread, dist(j, re, im));
      gap = Infinity;
      for (let j = 0; j < raw.length; j++) if (!inGroup[j]) gap = Math.min(gap, dist(j, re, im));
      if (spread > MEMBERS * radius || gap < ISOLATION * radius || gap < APART * spread) continue;
      if (!repeatedAt(t, n, m)) continue;
      group = { members, re, im };
      break;
    }
    for (const j of group.members) used[j] = 1;
    const m = group.members.length;
    groups.push({
      re: group.re,
      im: group.im,
      multiplicity: m,
      uncertainty: uncertaintyAt(c, group.re, group.im, m, coeffError),
      spread: m > 1 ? spreadAt(c, group.re, group.im, m) : 0,
    });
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
    const uncertainty = Number.isFinite(g.uncertainty) ? g.uncertainty : Infinity;
    return { re, im, multiplicity: g.multiplicity, residual: Math.hypot(pr, pi) / (scale || 1), uncertainty, spread: g.spread };
  });
  // Real roots first (ascending), then complex ones by real part.
  roots.sort((p, q) => (Math.abs(p.im) > 0) - (Math.abs(q.im) > 0) || p.re - q.re || q.im - p.im);
  return { roots, degree, iterations, converged };
}
