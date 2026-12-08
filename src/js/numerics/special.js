// Special functions and careful real arithmetic helpers.

const LANCZOS_G = 7;
const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012,
  9.9843695780195716e-6, 1.5056327351493116e-7,
];

// The Lanczos sum for x ≥ 0.5, shared by lnGamma and gamma (14c: one implementation):
// Γ(x) = √(2π) · a · t^(z + ½) · e^(−t), with z = x − 1 and t = z + g + ½.
function lanczos(x) {
  const z = x - 1;
  let a = LANCZOS[0];
  const t = z + LANCZOS_G + 0.5;
  for (let i = 1; i < LANCZOS.length; i++) a += LANCZOS[i] / (z + i);
  return { z, t, a };
}

// log |Γ(x)| (Lanczos, ~15 digits). For x < 0.5 the reflection formula is used, so
// lnGamma(−0.5) = log |Γ(−0.5)| = log(2√π); see gammaSign for the sign.
export function lnGamma(x) {
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lnGamma(1 - x);
  const { z, t, a } = lanczos(x);
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}

// The sign of Γ(x) away from its poles: negative on (−1, 0), (−3, −2), …
function gammaSign(x) {
  return x > 0 || Math.floor(x) % 2 === 0 ? 1 : -1;
}

const isPole = (x) => Number.isInteger(x) && x <= 0;

// Gamma function for real x (Lanczos approximation, ~15 significant digits).
export function gamma(x) {
  if (Number.isNaN(x)) return NaN;
  if (x === Infinity) return Infinity;
  if (Number.isInteger(x)) {
    if (x <= 0) return NaN; // poles
    if (x <= 171) {
      let r = 1;
      for (let i = 2; i < x; i++) r *= i;
      return r;
    }
    return Infinity;
  }
  if (x < 0.5) {
    // Reflection formula
    return Math.PI / (Math.sin(Math.PI * x) * gamma(1 - x));
  }
  if (x > 171.7) return Infinity;
  const { z, t, a } = lanczos(x);
  // t^(z + ½) overflows from about x = 142 before e^(−t) scales it down, so the power
  // is applied in two halves either side of e^(−t) (11a).
  const half = Math.pow(t, (z + 0.5) / 2);
  return Math.sqrt(2 * Math.PI) * a * half * Math.exp(-t) * half;
}

export function factorial(n) {
  return gamma(n + 1);
}

// Γ(p) / (Γ(q)·Γ(r)) (r optional), directly while every Γ is comfortably in range, in
// logs otherwise, so nCr(200.5, 100) is a number rather than ∞/∞. A pole on top gives
// NaN; a pole underneath makes that factor 1/∞ = 0.
function gammaRatio(p, q, r = null) {
  if (isPole(p)) return NaN;
  if (isPole(q) || (r !== null && isPole(r))) return 0;
  const args = r === null ? [p, q] : [p, q, r];
  if (args.every((v) => Math.abs(v) < 170)) {
    return gamma(p) / (gamma(q) * (r === null ? 1 : gamma(r)));
  }
  let ln = lnGamma(p) - lnGamma(q);
  let sign = gammaSign(p) * gammaSign(q);
  if (r !== null) {
    ln -= lnGamma(r);
    sign *= gammaSign(r);
  }
  return sign * Math.exp(ln);
}

export function nCr(n, r) {
  if (Number.isInteger(n) && Number.isInteger(r)) {
    if (r < 0 || n < 0 || r > n) return 0;
    r = Math.min(r, n - r);
    let result = 1;
    for (let i = 1; i <= r; i++) result = (result * (n - r + i)) / i;
    return Math.round(result) === result || result > 2 ** 53 ? result : Math.round(result);
  }
  return gammaRatio(n + 1, r + 1, n - r + 1);
}

export function nPr(n, r) {
  if (Number.isInteger(n) && Number.isInteger(r)) {
    if (r < 0 || n < 0 || r > n) return 0;
    let result = 1;
    for (let i = 0; i < r; i++) result *= n - i;
    return result;
  }
  return gammaRatio(n + 1, n - r + 1);
}

// Mathematical modulo: result has the sign of the divisor (mod(-1, 3) = 2).
export function mod(a, b) {
  if (b === 0) return NaN;
  const r = a % b;
  return r !== 0 && (r < 0) !== (b < 0) ? r + b : r;
}

// Best rational approximation p/q of x with q <= maxDen (continued fractions).
function rational(x, maxDen) {
  let [h0, h1, k0, k1] = [0, 1, 1, 0];
  let v = x;
  for (let i = 0; i < 32; i++) {
    const a = Math.floor(v);
    const h2 = a * h1 + h0;
    const k2 = a * k1 + k0;
    if (k2 > maxDen) break;
    [h0, h1, k0, k1] = [h1, h2, k1, k2];
    const frac = v - a;
    if (frac < 1e-12) break;
    v = 1 / frac;
  }
  return [h1, k1];
}

// Real power: like Math.pow, but a negative base with a fractional exponent
// p/q (q odd) gives the real root, e.g. (-8)^(1/3) = -2, (-8)^(2/3) = 4.
export function realPow(a, b) {
  if (a >= 0 || Number.isInteger(b) || !Number.isFinite(b) || Number.isNaN(a)) return Math.pow(a, b);
  const [p, q] = rational(Math.abs(b), 99);
  if (q % 2 === 1 && Math.abs(Math.abs(b) - p / q) < 1e-12 * Math.max(1, Math.abs(b))) {
    const root = q === 3 ? Math.cbrt(-a) : Math.pow(-a, 1 / q);
    let mag = Math.pow(root, p);
    if (b < 0) mag = 1 / mag;
    return p % 2 === 1 ? -mag : mag;
  }
  return NaN;
}

const HALF_PI = Math.PI / 2;

// Is x a rounding error away from a multiple of `period` (offset by `phase`)? The window
// grows with |x| (x itself is rounded), but never past SNAP_MAX: for huge x it would
// otherwise cover the whole period and turn every value of sin x into 0.
// Beyond SNAP_LIMIT, x − k·period can't be computed accurately enough to tell.
const SNAP_MAX = 1e-6;
const SNAP_LIMIT = 1e9;
function nearMultiple(x, period, phase) {
  if (!(Math.abs(x) < SNAP_LIMIT)) return false;
  const k = Math.round((x - phase) / period);
  if (k === 0 && phase === 0) return false; // sin(tiny) is tiny, not zero
  return Math.abs(x - phase - k * period) <= Math.min(SNAP_MAX, 4e-16 * Math.max(1, Math.abs(x)) * 8);
}

// Trig with exact zeros at multiples of π (and π/2 for cos), so sin(π) shows as 0.
export function sinExact(x) {
  return nearMultiple(x, Math.PI, 0) ? 0 : Math.sin(x);
}
export function cosExact(x) {
  return nearMultiple(x, Math.PI, HALF_PI) ? 0 : Math.cos(x);
}
// tan is undefined at odd multiples of π/2, within the same window that makes
// cos(π/2) exactly 0 (tan(π/2) was 1.6·10¹⁶, 11a); cot is 0 there and undefined at
// multiples of π.
export function tanExact(x) {
  if (nearMultiple(x, Math.PI, HALF_PI)) return NaN;
  return nearMultiple(x, Math.PI, 0) ? 0 : Math.tan(x);
}
export function cotExact(x) {
  if (nearMultiple(x, Math.PI, HALF_PI)) return 0;
  return 1 / tanExact(x);
}

// Degree versions: reduce exactly in degrees first so sin(180°) = 0, cos(90°) = 0, tan(45°) = 1.
function reduceDeg(d) {
  const r = d % 360;
  return r < 0 ? r + 360 : r;
}
export function sinDeg(d) {
  const r = reduceDeg(d);
  if (r === 0 || r === 180) return 0;
  if (r === 90) return 1;
  if (r === 270) return -1;
  if (r === 30 || r === 150) return 0.5;
  if (r === 210 || r === 330) return -0.5;
  return Math.sin((r * Math.PI) / 180);
}
export function cosDeg(d) {
  return sinDeg(d + 90);
}
export function tanDeg(d) {
  const r = reduceDeg(d) % 180;
  if (r === 0) return 0;
  if (r === 90) return NaN;
  if (r === 45) return 1;
  if (r === 135) return -1;
  return Math.tan((r * Math.PI) / 180);
}
export function cotDeg(d) {
  return reduceDeg(d) % 180 === 90 ? 0 : 1 / tanDeg(d);
}

// round(x, n): to n decimal places (n may be negative: round(1234, −2) = 1200), halves
// away from zero as on handhelds and spreadsheets (round(−2.5) = −3), and decimally
// correct: the shift by 10ⁿ is made in the number's shortest decimal text, so 1.005
// (what was typed) rounds to 1.01, where 1.005·100 would give 100.49999999999999 (11a).
export function roundHalfAway(x, n = 0) {
  if (!Number.isFinite(x) || !Number.isFinite(n)) return NaN;
  n = n < 0 ? -Math.round(-n) : Math.round(n);
  if (Math.abs(n) > 400) return n > 0 ? x : 0 * x;
  const shift = (v, k) => {
    if (k === 0 || v === 0) return v;
    const [mant, exp = '0'] = String(v).split('e');
    return Number(`${mant}e${Number(exp) + k}`);
  };
  const a = shift(Math.abs(x), n);
  if (!Number.isFinite(a) || a >= 2 ** 52) return x; // already whole at this place
  let r = Math.floor(a);
  if (a - r >= 0.5) r += 1;
  const out = shift(r, -n);
  return x < 0 && out !== 0 ? -out : out + 0;
}

// log(x, b): base 10 and 2 use Math.log10 / log2, and a result within rounding of a
// whole number k is k when b^k is exactly x, so log(1000, 10) = 3 and
// floor(log(1000, 10)) = 3 rather than 2 (11a). Base e takes the same path (ln e is
// exactly 1), so log(e^(−8), e) is −8 like log(3^(−8), 3), not −7.999999999999999 (13a).
export function logBase(x, b) {
  if (b === undefined || b === 10) return Math.log10(x);
  if (b === 2) return Math.log2(x);
  const r = Math.log(x) / Math.log(b) + 0; // + 0: log(1, ½) is 0, not −0
  if (Number.isFinite(r)) {
    const k = Math.round(r);
    if (k !== r && Math.abs(r - k) <= 1e-12 * Math.max(1, Math.abs(r)) && b ** k === x) return k;
  }
  return r;
}

