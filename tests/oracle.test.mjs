// Oracle and property tests (Phase 13a, D67, D78). Each test compares the app's answer
// with an independent one over many seeded random cases, rather than with a few fixed
// examples: every finding of the code review passed the 285 tests of the time.
//
// The cases are repeatable (the seed is fixed and printed with any failure); set
// TEST_SEED to try other seeds locally: TEST_SEED=7 node --test tests/oracle.test.mjs
// Problems these tests found that need more than a small fix are kept here as todo
// tests, pointing to the phase that will fix them (DESIGN.md 7.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rng, SEED, randomExpression, exactPolynomial } from './helpers/random.mjs';
import { analyse } from '../src/js/expr/model.js';
import { parseExpression } from '../src/js/expr/parser.js';
import { toText } from '../src/js/expr/print.js';
import { taylor } from '../src/js/expr/taylor.js';
import { Rational } from '../src/js/numerics/rational.js';
import { polyRoots, polyEval } from '../src/js/numerics/poly.js';
import { integrate } from '../src/js/numerics/integrate.js';
import {
  gamma, lnGamma, roundHalfAway, logBase, sinExact, cosExact, tanExact, cotExact, sinDeg, cosDeg, tanDeg, cotDeg,
} from '../src/js/numerics/special.js';

const EPS = 2.220446049250313e-16;
const seedNote = () => `(seed ${SEED}; rerun with TEST_SEED=${SEED})`;

// ---- derivatives ------------------------------------------------------------------------

function rowOf(text, angle) {
  const a = analyse([{ id: 1, text: 'a = 1.3' }, { id: 2, text: `y = ${text}` }], { angle });
  return a.rows[1];
}

// What the parts of the expression are at x: the largest |value|, and whether one is
// exactly 0. Points where they matter prove nothing either way:
// - a numeric slope through a part of 10⁴ or more (81³ inside cot, cosh of a large angle
//   in degrees) has lost the digits it would be compared on;
// - derivative rules divide by a part that is 0 there: √u has slope u′/(2√u), which is
//   0/0 where u = 0. √(x + |x|) is 0 for every x < 0, so its slope there is 0, but √(x²)
//   has none at 0, and the rule can't tell them apart, so it says undefined.
function partsAt(text, x, angle) {
  let big = 0;
  let zero = false;
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (n.type) {
      const row = rowOf(toText(n), angle);
      const v = row.f ? row.f(x) : NaN;
      if (!Number.isNaN(v)) big = Math.max(big, Math.abs(v));
      if (v === 0) zero = true;
    }
    for (const k of Object.keys(n)) if (n[k] && typeof n[k] === 'object') walk(n[k]);
  };
  walk(parseExpression(text));
  return { big, zero };
}

// Compares the symbolic derivative with Richardson-extrapolated central differences at x.
// Returns null when the point can't be judged (f undefined nearby, or the numeric slope
// isn't stable), else { ok, sym, num }.
function slopeCheck(row, d, text, x, angle) {
  const f = row.f;
  const scale = Math.max(1, Math.abs(x));
  const h = 1e-5 * scale;
  const D = (s) => (f(x + s) - f(x - s)) / (2 * s);
  const R = (s) => (4 * D(s / 2) - D(s)) / 3;
  const r1 = R(h);
  const r2 = R(h / 2);
  if (!Number.isFinite(r1) || !Number.isFinite(r2)) return null;
  const e = Math.abs(r1 - r2); // error estimate of the numeric slope
  if (e > 1e-4 * Math.max(Math.abs(r2), 1)) return null; // not smooth here
  const fmax = Math.max(Math.abs(f(x - h)), Math.abs(f(x)), Math.abs(f(x + h)));
  const sym = d.f(x);
  // The numeric slope also carries f's own rounding, ε|f|/h.
  const tol = 10 * e + 1e-7 * Math.max(Math.abs(r2), 1) + (1e3 * EPS * fmax) / h;
  if (Math.abs(sym - r2) <= tol) return { ok: true };
  const parts = partsAt(text, x, angle);
  if (parts.big >= 1e4 || (Number.isNaN(sym) && parts.zero)) return null;
  return { ok: false, sym, num: r2 };
}

test('derivatives match central differences across the function library, in both angle modes', () => {
  const r = rng(SEED);
  const library = [
    ['sin(3x) + cos(x)^2', -3, 3], ['tan(x)', -1.4, 1.4], ['sec(x) + csc(x) + cot(x)', 0.1, 1.5],
    ['asin(x/2) + acos(x/3) + atan(x)', -1.9, 1.9], ['sinh(x) cosh(x) tanh(x)', -3, 3],
    ['asinh(x) + acosh(x + 2) + atanh(x/2)', -0.9, 1.9], ['exp(-x^2)', -3, 3], ['ln(x^2 + 1)', -5, 5],
    ['log(x)', 0.1, 50], ['log(x, 2)', 0.1, 50], ['cbrt(x)', 0.1, 9], ['2^x·3^(-x)', -4, 4], ['x^x', 0.1, 3],
    ['min(x, 1 - x)', -2, 0.4], ['max(x^2, 2)', 1.5, 3], ['x^(1/3)', 0.5, 8], ['sum(x^k/k!, k, 0, 6)', -2, 2],
    ['gamma(x)', 0.5, 6], ['x!', 0.2, 5], ['nCr(x, 2)', 2.5, 9], ['asec(x) + acsc(x) + acot(x)', 1.2, 5],
    ['acot(x^2)', -2, 2], ['sec^-1(x + 3)', -1.5, 2], ['sqrt(x^2 + a)', -4, 4], ['x·e^(-a x)·sin(5x)', -2, 2],
    ['atan(1/x)', 0.2, 4], ['abs(x)^1.5', 0.1, 3], ['ln(abs(sin(x)))', 0.2, 3],
  ];
  let checks = 0;
  for (const angle of ['rad', 'deg']) {
    const k = angle === 'deg' ? 180 / Math.PI : 1;
    for (const [text, lo, hi] of library) {
      const row = rowOf(text, angle);
      assert.ok(row.derivative, `${text}: ${JSON.stringify(row.error)}`);
      const d = row.derivative();
      // In degrees, trig arguments are scaled; stretch the interval so the same values are hit.
      const trig = /sin|cos|tan|sec|csc|cot/.test(text);
      for (let i = 0; i < 12; i++) {
        const x = r.uniform(lo, hi) * (trig ? k : 1);
        const c = slopeCheck(row, d, text, x, angle);
        if (!c) continue;
        checks++;
        assert.ok(c.ok, `${text} (${angle}) at x = ${x}: symbolic ${c.sym}, numeric ${c.num} ${seedNote(SEED)}`);
      }
    }
  }
  assert.ok(checks > 400, `only ${checks} points could be checked`);
});

test('derivatives of random expressions match central differences', () => {
  const r = rng(SEED + 1);
  let checks = 0;
  for (let i = 0; i < 350; i++) {
    const text = randomExpression(r, 4, { letters: ['x', 'x', 'a'] });
    for (const angle of ['rad', 'deg']) {
      const row = rowOf(text, angle);
      if (!row.f || row.error) continue;
      assert.ok(row.derivative, `no derivative for ${text}`);
      const d = row.derivative();
      for (let j = 0; j < 3; j++) {
        const x = r.uniform(-4, 4) * (angle === 'deg' ? 40 : 1);
        const c = slopeCheck(row, d, text, x, angle);
        if (!c) continue;
        checks++;
        assert.ok(c.ok, `y = ${text} (${angle}) at x = ${x}: symbolic ${c.sym}, numeric ${c.num} ${seedNote(SEED + 1)}`);
      }
    }
  }
  assert.ok(checks > 1000, `only ${checks} points could be checked`);
});

// ---- parse → print → parse ----------------------------------------------------------------

// A canonical form of a tree in which + and · chains are flattened, with signs and
// divisions carried by their terms and factors: a + (b − c) and (a + b) − c are the same,
// as are a·(b/c) and a·b/c. Printing may regroup those (it drops brackets that only
// re-associate), but nothing else.
function canon(node) {
  const terms = [];
  sumTerms(node, 1, terms);
  return terms.length === 1 && terms[0][0] === 1 ? terms[0][1] : { sum: terms };
}
function sumTerms(n, sign, out) {
  if (n.type === 'bin' && (n.op === '+' || n.op === '-')) {
    sumTerms(n.left, sign, out);
    sumTerms(n.right, n.op === '-' ? -sign : sign, out);
  } else if (n.type === 'neg') {
    sumTerms(n.arg, -sign, out);
  } else {
    const [s, p] = product(n);
    out.push([sign * s, p]);
  }
}
function product(n) {
  let sign = 1;
  const factors = [];
  const walk = (m, e) => {
    if (m.type === 'bin' && (m.op === '*' || m.op === '/')) {
      walk(m.left, e);
      walk(m.right, m.op === '/' ? -e : e);
    } else if (m.type === 'neg') {
      sign = -sign;
      walk(m.arg, e);
    } else if (m.type === 'num' && m.value < 0) {
      sign = -sign;
      factors.push([e, { num: -m.value }]);
    } else {
      factors.push([e, m.type === 'bin' && (m.op === '+' || m.op === '-') ? canon(m) : atom(m)]);
    }
  };
  walk(n, 1);
  return [sign, factors.length === 1 && factors[0][0] === 1 ? factors[0][1] : { prod: factors }];
}
function atom(m) {
  switch (m.type) {
    case 'num': return { num: m.value };
    case 'sym': return { sym: m.name };
    case 'bin': return { op: m.op, left: canon(m.left), right: canon(m.right) };
    case 'call': return { call: m.name, args: m.args.map(canon) };
    default: throw new Error(`no canonical form for ${m.type}`);
  }
}

test('printing random expressions and parsing them back gives the same expression', () => {
  const r = rng(SEED + 2);
  const functions = ['sin', 'cos', 'tan', 'atan', 'exp', 'ln', 'sqrt', 'abs', 'cbrt', 'sinh', 'acot', 'floor'];
  for (let i = 0; i < 1500; i++) {
    const text = randomExpression(r, r.int(1, 5), { letters: ['x', 'a', 'b', 'k'], functions });
    const ast = parseExpression(text);
    const once = toText(ast);
    const again = parseExpression(once);
    const twice = toText(again);
    const where = `${text} → ${once} ${seedNote(SEED + 2)}`;
    assert.equal(twice, once, `not a fixed point: ${where} → ${twice}`);
    assert.deepEqual(canon(again), canon(ast), `structure changed: ${where}`);
  }
});

// ---- polynomial roots ---------------------------------------------------------------------

const snap = (v, bits) => Math.round(v * 2 ** bits) / 2 ** bits;
const sizeAt = (c, re, im) => {
  const m = Math.hypot(re, im);
  let s = 0;
  for (let i = c.length - 1; i >= 0; i--) s = s * m + Math.abs(c[i]);
  return s;
};
// How far rounding the coefficients can move a simple root z: Σ|c_k||z|^k / |p′(z)|, ε.
const kappa = (c, re, im) => {
  const d = c.slice(1).map((v, i) => v * (i + 1));
  const { pr, pi } = polyEval(d, re, im);
  return sizeAt(c, re, im) / Math.hypot(pr, pi);
};
const nearest = (roots, re, im) => Math.min(...roots.map((w) => Math.hypot(w.re - re, w.im - im)));
const closest = (roots, re, im) => roots.reduce((b, w) => (Math.hypot(w.re - re, w.im - im) < Math.hypot(b.re - re, b.im - im) ? w : b));

test('polynomial roots from random known roots: spread, close to the unit circle, degrees 3–100', () => {
  const r = rng(SEED + 3);
  for (let t = 0; t < 60; t++) {
    const degree = r.int(3, 100);
    const bits = 6;
    const half = Math.floor(degree / 2);
    const complex = [];
    for (let k = 0; k < half; k++) {
      const th = (Math.PI * (k + r.uniform(0.25, 0.75))) / half;
      const rad = r.uniform(0.85, 1.2);
      complex.push([snap(rad * Math.cos(th), bits), snap(rad * Math.sin(th), bits)]);
    }
    const reals = complex.filter(([, im]) => im === 0).flatMap(([re]) => [re, re]);
    const pairs = complex.filter(([, im]) => im > 0);
    if (degree % 2) reals.push(snap(r.pick([-1, 1]) * r.uniform(0.85, 1.2), bits));
    if (new Set(reals).size !== reals.length) continue; // a double root by chance
    const c = exactPolynomial(reals, pairs, bits);
    const res = polyRoots(c);
    const where = `degree ${c.length - 1} ${seedNote(SEED + 3)}`;
    assert.ok(res.converged, `not converged: ${where}`);
    assert.equal(res.roots.length, c.length - 1, `roots grouped: ${where}`);
    for (const [re, im] of [...reals.map((v) => [v, 0]), ...pairs.flatMap(([a, b]) => [[a, b], [a, -b]])]) {
      const err = nearest(res.roots, re, im);
      // Rounding the coefficients once moves a root by up to ε/2·κ, to first order: with
      // p evaluated in double-double, that is all the error left (15a; it was 16·n·ε·κ).
      assert.ok(err <= EPS * kappa(c, re, im), `${re} + ${im}i found only to ${err}: ${where}`);
      assert.ok(err <= closest(res.roots, re, im).uncertainty + 4 * EPS, `${re} + ${im}i: error ${err} beyond the uncertainty shown: ${where}`);
    }
  }
});

test('polynomial roots from random known roots: separated real roots, degrees 2–20', () => {
  const r = rng(SEED + 4);
  for (let t = 0; t < 150; t++) {
    const bits = 4;
    const reals = [];
    let x = snap(r.uniform(-5, -3), bits);
    for (let k = r.int(2, 20); k > 0; k--) {
      reals.push(x);
      x = snap(x + r.uniform(0.3, 1), bits);
    }
    const c = exactPolynomial(reals, [], bits);
    const res = polyRoots(c);
    const where = `roots ${reals.join(', ')} ${seedNote(SEED + 4)}`;
    assert.ok(res.converged, `not converged: ${where}`);
    assert.equal(res.roots.length, reals.length, `roots grouped: ${where}`);
    for (const v of reals) {
      const err = nearest(res.roots, v, 0);
      assert.ok(err <= EPS * kappa(c, v, 0), `${v} found only to ${err}: ${where}`);
      assert.ok(err <= closest(res.roots, v, 0).uncertainty + 4 * EPS * Math.abs(v), `${v}: error ${err} beyond the uncertainty shown: ${where}`);
    }
    assert.ok(res.roots.every((z) => z.im === 0), `complex roots: ${where}`);
  }
});

// Roots of multiplicity m are expected with that multiplicity, real, and to 1e−9 (the
// group's centre is refined, 11a) or, where rounding the coefficients once has moved the
// root further than that, within the uncertainty reported for it, which must still be
// small (15a: in (x + 2.875)⁶(x + 1.875)⁶(x + 1)⁶ rounding alone moves the middle root by
// 2.4·10⁻⁷).
function checkMultiplicities(groups, bits, label, seed) {
  const reals = groups.flatMap(([v, m]) => Array(m).fill(v));
  const res = polyRoots(exactPolynomial(reals, [], bits));
  const got = res.roots.map((z) => [z.re, z.im, z.multiplicity, z.uncertainty]);
  const ok = got.length === groups.length
    && groups.every(([v, m]) => got.some(([re, im, mm, u]) => mm === m && im === 0
      && Math.abs(re - v) <= Math.max(1e-9 * Math.max(1, Math.abs(v)), u) && u <= 1e-3 * Math.max(1, Math.abs(v))));
  return { ok, message: `${label}: want ${JSON.stringify(groups)}, got ${JSON.stringify(got)} ${seedNote(seed)}` };
}

test('polynomial roots: one double root among simple roots', () => {
  const r = rng(SEED + 5);
  for (let t = 0; t < 150; t++) {
    const bits = 3;
    let x = snap(r.uniform(-3, -1), bits);
    const groups = [];
    const repeated = r.int(0, 3);
    for (let k = 0; k < 4; k++) {
      groups.push([x, k === repeated ? 2 : 1]);
      x = snap(x + r.uniform(0.75, 1.5), bits);
    }
    const { ok, message } = checkMultiplicities(groups, bits, 'repeated root', SEED + 5);
    assert.ok(ok, message);
  }
});

// Phase 15a (D78): the cluster test was too narrow from multiplicity 3 on, and for several
// repeated roots; checked over 30 seeds.
test('polynomial roots: higher multiplicities, and several repeated roots in one polynomial', () => {
  const r = rng(SEED + 6);
  let failed = 0;
  for (let t = 0; t < 100; t++) {
    const bits = 3;
    let x = snap(r.uniform(-3, -1), bits);
    const groups = [];
    for (let k = r.int(1, 4); k > 0; k--) {
      groups.push([x, r.int(3, 6)]);
      x = snap(x + r.uniform(0.75, 1.5), bits);
    }
    if (!checkMultiplicities(groups, bits, 'repeated roots', SEED + 6).ok) failed++;
  }
  // For example (x + 2.5)²(x + 1.75)⁵: the five-fold root came back as five roots
  // about 0.005 apart, slightly complex.
  assert.equal(failed, 0, `${failed} of 100 polynomials`);
});

test('polynomial roots: ill-conditioned polynomials give roots of the polynomial, and say how far off they can be', () => {
  // Many real roots crowded into [−2, 2] at high degree: no algorithm in double
  // precision can place them (the coefficients don't determine them), but every root
  // must be counted, and when the result says it has converged, every root reported must
  // be a root of the polynomial to rounding level. (When it hasn't, the Solve tab says
  // so.) They were also stated to 12 figures, and clusters of them called roots of
  // multiplicity up to 24 (D78); now every true root must lie within what is reported
  // for the nearest root: its uncertainty, or for a repeated root its spread (15a).
  const r = rng(SEED + 7);
  let converged = 0;
  for (let t = 0; t < 30; t++) {
    const bits = 5;
    const reals = Array.from({ length: r.int(20, 60) }, () => snap(r.uniform(-2, 2), bits));
    const c = exactPolynomial(reals, [], bits);
    const res = polyRoots(c);
    const where = `degree ${reals.length} ${seedNote(SEED + 7)}`;
    assert.equal(res.roots.reduce((s, z) => s + z.multiplicity, 0), reals.length, `count: ${where}`);
    assert.ok(res.roots.every((z) => Number.isFinite(z.re) && Number.isFinite(z.im)), where);
    for (const v of reals) {
      const z = closest(res.roots, v, 0);
      const off = Math.hypot(z.re - v, z.im);
      assert.ok(off <= 1.25 * Math.max(z.uncertainty, z.spread) + 4 * EPS, `${v} is ${off} from ${z.re} + ${z.im}i (×${z.multiplicity}, ± ${z.uncertainty}, spread ${z.spread}): ${where}`);
    }
    if (!res.converged) continue;
    converged++;
    for (const z of res.roots) {
      const { pr, pi } = polyEval(c, z.re, z.im);
      const p = Math.hypot(pr, pi);
      const back = p === 0 ? 0 : p / sizeAt(c, z.re, z.im);
      assert.ok(back <= 1e-8, `${z.re} + ${z.im}i (×${z.multiplicity}) is not a root (${back}): ${where}`);
    }
  }
  assert.ok(converged >= 20, `only ${converged} of 30 converged`);
});

test('polynomial roots: huge and tiny coefficients (scaling doesn\'t move roots)', () => {
  const r = rng(SEED + 8);
  for (let t = 0; t < 40; t++) {
    const bits = 4;
    const reals = [];
    let x = snap(r.uniform(-3, -1), bits);
    for (let k = r.int(3, 12); k > 0; k--) {
      reals.push(x);
      x = snap(x + r.uniform(0.5, 1), bits);
    }
    const c = exactPolynomial(reals, [], bits);
    for (const s of [2 ** 500, 1e150, 1e-150, 2 ** -500]) {
      const res = polyRoots(c.map((v) => v * s));
      const where = `×${s}, roots ${reals.join(', ')} ${seedNote(SEED + 8)}`;
      assert.ok(res.converged, where);
      assert.equal(res.roots.length, reals.length, where);
      for (const v of reals) assert.ok(nearest(res.roots, v, 0) <= 1e-6 * Math.max(1, Math.abs(v)), where);
    }
  }
  // The convergence flag: these said they hadn't converged (the Solve tab warned so),
  // though their roots are right to 10 digits and more.
  for (const n of [6, 10]) {
    const res = polyRoots(exactPolynomial(Array.from({ length: n }, (_, i) => i + 1), [], 0));
    assert.ok(res.converged, `(x − 1)…(x − ${n})`);
    res.roots.forEach((z, i) => assert.ok(Math.abs(z.re - (i + 1)) < 1e-9 && z.im === 0, `(x − 1)…(x − ${n}): ${z.re}`));
  }
});

// ---- Taylor coefficients --------------------------------------------------------------------

const N = 30;
function series(text, x0, { angle = 'rad', x0Exact = null } = {}) {
  const a = analyse([{ id: 1, text: `y = ${text}` }], { angle });
  const row = a.rows[0];
  assert.ok(row.body, `${text}: ${JSON.stringify(row.error)}`);
  const s = taylor(row.body, a, x0, N, x0Exact ? { x0Exact } : {});
  assert.ok(s.ok, `${text} about ${x0}: no series`);
  return s;
}
const fact = (k) => (k < 2 ? 1 : k * fact(k - 1));
// sin(θ + kπ/2) with the quarter turns exact.
const quarter = (theta, k) => [Math.sin(theta), Math.cos(theta), -Math.sin(theta), -Math.cos(theta)][((k % 4) + 4) % 4];

test('Taylor coefficients to degree 30 match closed forms', () => {
  const r = rng(SEED + 9);
  for (let t = 0; t < 60; t++) {
    const a = r.pick([1, 2, -1.5, 0.5, 3]);
    const b = r.pick([0, 1, -0.4, 2.5]);
    const c = r.pick([2, 3.5, 5, 1.25]);
    const p = r.pick([0.5, -1, -2.5, 1 / 3, 3, -0.25, 2.5]);
    const x0 = r.pick([0, 0.3, -0.8, 1.7, -1.1]);
    const u = x0 + c;
    // [text, coefficient k, a bound on |coefficient k| for the tolerance]
    const entire = (k) => Math.abs(a) ** k * Math.exp(Math.abs(a * x0 + b)) / fact(k);
    const cases = [
      [`e^(${a}x + ${b})`, (k) => (Math.exp(a * x0 + b) * a ** k) / fact(k), entire],
      [`sin(${a}x + ${b})`, (k) => (a ** k * quarter(a * x0 + b, k)) / fact(k), entire],
      [`cos(${a}x + ${b})`, (k) => (a ** k * quarter(a * x0 + b, k + 1)) / fact(k), entire],
      [`sinh(${a}x)`, (k) => (a ** k * (k % 2 ? Math.cosh(a * x0) : Math.sinh(a * x0))) / fact(k), entire],
      [`ln(x + ${c})`, (k) => (k === 0 ? Math.log(u) : (-1) ** (k + 1) / (k * u ** k)), (k) => (k === 0 ? 1 : 1 / u ** k)],
      [`1/(x + ${c})`, (k) => (-1) ** k / u ** (k + 1), (k) => 1 / u ** (k + 1)],
      [`(x + ${c})^(${p})`, (k) => {
        let v = u ** p;
        for (let j = 0; j < k; j++) v *= (p - j) / (j + 1) / u;
        return v;
      }, (k) => u ** p * (k + 1) ** Math.abs(p + 1) / u ** k],
      [`${c}^x`, (k) => (c ** x0 * Math.log(c) ** k) / fact(k), (k) => (c ** x0 * Math.log(c) ** k) / fact(k)],
    ];
    for (const [text, want, bound] of cases) {
      const s = series(text, x0);
      for (let k = 0; k <= N; k++) {
        const w = want(k);
        assert.ok(Math.abs(s.coeffs[k] - w) <= 1e-12 * Math.abs(w) + 1e-14 * bound(k),
          `${text} about ${x0}, c${k}: ${s.coeffs[k]} vs ${w} ${seedNote(SEED + 9)}`);
      }
    }
  }
  // Degrees mode: sin x° = sin(πx/180).
  const d = Math.PI / 180;
  for (const x0 of [0, 30, 45, 90, 17.5, -120]) {
    const s = series('sin(x)', x0, { angle: 'deg' });
    for (let k = 0; k <= N; k++) {
      const w = (d ** k * quarter(d * x0, k)) / fact(k);
      assert.ok(Math.abs(s.coeffs[k] - w) <= 1e-12 * Math.abs(w) + 1e-15 * d ** k / fact(k), `sin x° about ${x0}, c${k}`);
    }
  }
});

const cauchy = (u, v, abs = false) => u.map((_, k) => {
  let s = 0;
  for (let i = 0; i <= k; i++) s += abs ? Math.abs(u[i] * v[k - i]) : u[i] * v[k - i];
  return s;
});

test('Taylor coefficients of products and quotients agree with multiplying the series', () => {
  const r = rng(SEED + 10);
  const parts = ['sin(x)', 'cos(x)', 'e^x', 'ln(x + 3)', 'sqrt(x + 4)', 'atan(x)', '1/(x + 5)', 'tanh(x)',
    'cosh(x)', 'x^3 - 2x + 1', '(1 + x^2)^(-1)', 'asinh(x)', 'e^(-x^2)', 'cbrt(x + 9)', 'sin(2x + 1)',
    'tan(x/3)', 'acos(x/4)'];
  for (let t = 0; t < 150; t++) {
    const g = r.pick(parts);
    const h = r.pick(parts);
    const x0 = r.pick([0, 0.5, -0.7, 1.3, 2, -1.9, 0.25]);
    const cg = series(g, x0).coeffs;
    const ch = series(h, x0).coeffs;
    const where = `(${g}), (${h}) about ${x0} ${seedNote(SEED + 10)}`;
    // (g·h)ₖ = Σ gᵢhₖ₋ᵢ
    const prod = series(`(${g})·(${h})`, x0).coeffs;
    const want = cauchy(cg, ch);
    const scale = cauchy(cg, ch, true);
    prod.forEach((v, k) => assert.ok(Math.abs(v - want[k]) <= 1e-12 * scale[k] + 1e-300, `product c${k}: ${where}`));
    // (g/h)·h = g
    if (Math.abs(ch[0]) > 1e-3) {
      const quot = series(`(${g})/(${h})`, x0).coeffs;
      const back = cauchy(quot, ch);
      const s = cauchy(quot, ch, true);
      back.forEach((v, k) => assert.ok(Math.abs(v - cg[k]) <= 1e-12 * s[k] + 1e-300, `quotient c${k}: ${where}`));
    }
  }
});

test('Taylor decimals agree with the exact fractions of the BigInt series', () => {
  const r = rng(SEED + 11);
  const texts = ['1/(1 + x^2)', 'sqrt(1 + x)', 'x^3/(2 - x)', '(3x + 1)^4/(x + 2)', '(1 + x)^(-3/2)', 'e^(x - x0)',
    'sin(x - x0)·cos(2(x - x0))', 'ln(x - x0 + 1)', 'atan(x - x0)', '(x^2 + 1)^(1/3)·(1 - x)'];
  const x0s = [['0', 0n, 1n], ['1/2', 1n, 2n], ['-1/3', -1n, 3n], ['1/4', 1n, 4n]];
  for (let t = 0; t < 40; t++) {
    const [x0Text, p, q] = r.pick(x0s);
    const x0Exact = new Rational(p, q);
    const x0 = x0Exact.toNumber();
    const text = r.pick(texts).replaceAll('x0', `(${x0Text})`);
    const s = series(text, x0, { x0Exact });
    if (!s.exact) continue; // not certainly rational, e.g. ln 1.5
    const big = Math.max(...s.exact.map((q) => Math.abs(q.toNumber())));
    s.exact.forEach((q, k) => {
      const e = q.toNumber();
      assert.ok(Math.abs(s.coeffs[k] - e) <= 1e-13 * Math.abs(e) + 1e-15 * big,
        `${text} about ${x0Text}, c${k}: ${s.coeffs[k]} vs ${q} ${seedNote(SEED + 11)}`);
    });
  }
});

// ---- integrals ------------------------------------------------------------------------------

// A random integral with a closed form. width is the size of its finest feature as a
// fraction of the range, for the families that have one (peaks, a decay from an end).
function randomIntegral(r, width) {
  const L = r.logUniform(1, 1e6);
  const a = -L * r.uniform(0.1, 1);
  const b = L * r.uniform(0.1, 1);
  const s = width * (b - a);
  switch (r.int(0, 3)) {
    case 0: {
      const c = r.uniform(a + 0.3 * (b - a), b - 0.3 * (b - a));
      return { name: `Gaussian at ${c}, width ${s}`, a, b, f: (x) => Math.exp(-0.5 * ((x - c) / s) ** 2), exact: s * Math.sqrt(2 * Math.PI) };
    }
    case 1: {
      const c = r.uniform(a, b);
      return { name: `Lorentzian at ${c}, width ${s}`, a, b, f: (x) => 1 / (1 + ((x - c) / s) ** 2), exact: s * (Math.atan((b - c) / s) - Math.atan((a - c) / s)) };
    }
    case 2:
      return { name: `decay from the left end, scale ${s}`, a, b, f: (x) => Math.exp(-(x - a) / s), exact: -s * Math.expm1(-(b - a) / s) };
    default:
      return { name: `decay from the right end, scale ${s}`, a, b, f: (x) => Math.exp(-(b - x) / s), exact: -s * Math.expm1(-(b - a) / s) };
  }
}

test('integrals match closed forms: peaks and decays down to 1/10,000 of a wide range', () => {
  const r = rng(SEED + 12);
  for (let t = 0; t < 120; t++) {
    const q = randomIntegral(r, r.logUniform(1e-4, 0.01));
    const res = integrate(q.f, q.a, q.b);
    const where = `${q.name} over [${q.a}, ${q.b}] ${seedNote(SEED + 12)}`;
    assert.ok(res.ok && !res.message, `${res.message}: ${where}`);
    assert.ok(Math.abs(res.value - q.exact) <= 1e-9 * q.exact, `${res.value} vs ${q.exact}: ${where}`);
  }
});

// Phase 15b (D78): these were missed, and 0 given with no warning. Right or flagged now
// over 30 seeds; flagged only where f underflows to 0 at every point sampled.
test('integrals of features finer than 1/30,000 of the range', () => {
  // For example ∫ e^(−x) from 0 to 10⁶ gave 3.7·10⁻⁵⁶, and ∫ e^(−x²) over ±10⁶ gave
  // 10⁻¹¹⁹, both without a warning.
  const r = rng(SEED + 13);
  let wrong = 0;
  for (let t = 0; t < 100; t++) {
    const q = randomIntegral(r, r.logUniform(1e-8, 3e-5));
    const res = integrate(q.f, q.a, q.b);
    if (res.ok && !res.message && !(Math.abs(res.value - q.exact) <= 1e-8 * q.exact)) wrong++;
  }
  assert.equal(wrong, 0, `${wrong} of 100 silently wrong`);
});

// Phase 15b (D78): these were flagged as possibly inaccurate (3% off for |x|^(−0.9)),
// said not to converge or to be undefined, or (ln) slightly off. Checked over 30 seeds.
test('integrals with an integrable singularity inside the range, away from the scan\'s points or away from 0', () => {
  // |x|^(−p) where the scan doesn't land on 0, and |x − c|^(−p) where it lands on c ≠ 0
  // but can't get closer to c than 10⁻¹⁶ of it. ln|x − c| away from the scan's points
  // is worse: about 3·10⁻⁷ off with no warning at all.
  const r = rng(SEED + 17);
  let unsolved = 0;
  for (let t = 0; t < 20; t++) {
    const c = r.uniform(-0.5, 0.5);
    const a = c - r.uniform(0.2, 3);
    const b = c + r.uniform(0.2, 3);
    const G = (x) => (x - c) * Math.log(Math.abs(x - c)) - (x - c);
    const res = integrate((x) => Math.log(Math.abs(x - c)), a, b);
    if (!res.ok || res.message || !(Math.abs(res.value - (G(b) - G(a))) <= 1e-9 * Math.abs(G(b) - G(a)))) unsolved++;
  }
  for (let t = 0; t < 50; t++) {
    const p = r.uniform(0.5, 0.95);
    const a = -r.uniform(0.2, 3);
    const b = r.uniform(0.2, 3);
    const c = t % 2 ? 0 : -3 + (3 * r.int(1, 2047)) / 2048;
    const [lo, hi] = t % 2 ? [a, b] : [-3, 0];
    const res = integrate((x) => Math.abs(x - c) ** -p, lo, hi);
    const exact = ((c - lo) ** (1 - p) + (hi - c) ** (1 - p)) / (1 - p);
    if (!res.ok || res.message || !(Math.abs(res.value - exact) <= 1e-8 * exact)) unsolved++;
  }
  assert.equal(unsolved, 0, `${unsolved} of 70 not solved`);
});

test('integrals match closed forms: polynomials, removable and integrable singularities, oscillation', () => {
  const r = rng(SEED + 14);
  const check = (name, f, a, b, exact, { mayFlag = false } = {}) => {
    const res = integrate(f, a, b);
    const where = `${name} over [${a}, ${b}] ${seedNote(SEED + 14)}`;
    const right = Math.abs(res.value - exact) <= 1e-8 * Math.max(1, Math.abs(exact));
    if (mayFlag && (!res.ok || res.message)) return; // flagged as possibly inaccurate: allowed
    assert.ok(res.ok && !res.message, `${res.message}: ${where}`);
    assert.ok(right, `${res.value} vs ${exact}: ${where}`);
  };
  for (let t = 0; t < 40; t++) {
    const deg = r.int(0, 8);
    const cs = Array.from({ length: deg + 1 }, () => r.uniform(-3, 3));
    const pa = r.uniform(-5, 0);
    const pb = r.uniform(0.1, 5);
    const P = (x) => cs.reduce((s, c, i) => s + c * x ** i, 0);
    const Q = (x) => cs.reduce((s, c, i) => s + (c * x ** (i + 1)) / (i + 1), 0);
    check(`polynomial of degree ${deg}`, P, pa, pb, Q(pb) - Q(pa));

    // (x³ − c³)/(x − c) is undefined only at c, which is one of the scan's points.
    const a = r.int(-8, 0);
    const b = a + r.int(1, 8);
    const c = a + ((b - a) * r.int(1, 2047)) / 2048;
    const F = (x) => x ** 3 / 3 + (c * x * x) / 2 + c * c * x;
    check(`(x³ − ${c}³)/(x − ${c})`, (x) => (x ** 3 - c ** 3) / (x - c), a, b, F(b) - F(a));

    // |x|^(−p), integrable at 0 inside the range, where the scan lands on 0 and splits
    // the range (elsewhere, and at other points, see the todo test above).
    const p = r.uniform(0.1, 0.9);
    const span = r.pick([1, 2, 4, 8]);
    const ia = (-span * r.int(1, 2047)) / 2048;
    const ib = ia + span;
    check(`|x|^(−${p})`, (x) => Math.abs(x) ** -p, ia, ib, ((-ia) ** (1 - p) + ib ** (1 - p)) / (1 - p));

    // (x − a)^(−p) at the left end, which can be approached to 10⁻³⁰⁰ when a is 0 …
    const q = r.uniform(0.1, 0.95);
    const la = r.pick([0, 1, -2, 0.5]);
    const lb = la + r.uniform(0.5, 4);
    check(`(x − ${la})^(−${q})`, (x) => (x - la) ** -q, la, lb, (lb - la) ** (1 - q) / (1 - q), { mayFlag: la !== 0 });
    // … and at the right end only to 10⁻¹⁶, so it may be flagged, but never wrong.
    check(`(${lb} − x)^(−${q})`, (x) => (lb - x) ** -q, la, lb, (lb - la) ** (1 - q) / (1 - q), { mayFlag: true });

    // ln|x|, with 0 one of the scan's points (elsewhere, see the todo test above)
    const lc = 0;
    const lspan = r.pick([1, 2, 4]);
    const l0 = (-lspan * r.int(1, 2047)) / 2048;
    const l1 = l0 + lspan;
    const G = (x) => (x - lc) * Math.log(Math.abs(x - lc)) - (x - lc);
    // (Its error estimate stays near 10⁻¹⁰, so a small total may be flagged: allowed.)
    check(`ln|x − ${lc}|`, (x) => Math.log(Math.abs(x - lc)), l0, l1, G(l1) - G(l0), { mayFlag: true });

    // cos(wx) over up to about 500 periods
    const w = r.logUniform(1, 300);
    const oa = r.uniform(-3, 0);
    const ob = r.uniform(0.5, 10);
    check(`cos(${w}x)`, (x) => Math.cos(w * x), oa, ob, (Math.sin(w * ob) - Math.sin(w * oa)) / w);
  }
});

// ---- gamma ----------------------------------------------------------------------------------

const bigFactorial = (n) => {
  let p = 1n;
  for (let i = 2n; i <= n; i++) p *= i;
  return p;
};
// p/q to double precision (both BigInt, q > 0).
const ratioOf = (p, q) => {
  const shift = BigInt(Math.max(0, q.toString(2).length - p.toString(2).length + 64));
  return Number((p << shift) / q) / 2 ** Number(shift);
};

test('gamma agrees with lnGamma, exact factorials and half-integers, and its recurrence', () => {
  const r = rng(SEED + 15);
  for (let i = 0; i < 3000; i++) {
    const x = r.chance(0.5) ? r.uniform(0.001, 171.6) : r.logUniform(1e-6, 171.6);
    const g = gamma(x);
    // ln Γ is the independent route here (one Lanczos sum, no overflow-avoiding split).
    assert.ok(Math.abs(Math.log(g) - lnGamma(x)) <= 5e-13 * Math.max(1, Math.abs(lnGamma(x))), `Γ(${x}) = ${g} ${seedNote(SEED + 15)}`);
    if (x < 170.5) assert.ok(Math.abs(gamma(x + 1) - x * g) <= 3e-13 * gamma(x + 1), `Γ(${x} + 1) ≠ ${x}·Γ(${x})`);
  }
  for (let n = 1; n <= 171; n++) {
    const want = Number(bigFactorial(BigInt(n - 1)));
    assert.ok(Math.abs(gamma(n) - want) <= 1e-13 * want, `Γ(${n}) = ${gamma(n)}, (n − 1)! = ${want}`);
  }
  for (let n = 0; n <= 170; n++) {
    // Γ(n + ½) = (2n)!·√π / (4ⁿ·n!)
    const want = ratioOf(bigFactorial(BigInt(2 * n)), 4n ** BigInt(n) * bigFactorial(BigInt(n))) * Math.sqrt(Math.PI);
    assert.ok(Math.abs(gamma(n + 0.5) - want) <= 2e-13 * want, `Γ(${n} + ½) = ${gamma(n + 0.5)} vs ${want}`);
  }
  // Negative non-integers, against Γ(x + k)/(x(x + 1)…(x + k − 1)) from positive values.
  // Near a pole sin(πx) loses digits in proportion to |x|/distance, as expected.
  for (let i = 0; i < 2000; i++) {
    const x = -r.uniform(0.001, 170);
    const dist = Math.abs(x - Math.round(x));
    if (dist < 1e-3) continue;
    const k = Math.ceil(0.5 - x) + 1;
    let prod = 1;
    for (let j = 0; j < k; j++) prod *= x + j;
    const want = gamma(x + k) / prod;
    if (!Number.isFinite(want) || want === 0) continue;
    assert.ok(Math.abs(gamma(x) - want) <= (1e-14 * Math.abs(x)) / dist * Math.abs(want) + 1e-12 * Math.abs(want),
      `Γ(${x}) = ${gamma(x)} vs ${want} ${seedNote(SEED + 15)}`);
  }
});

// ---- round, log and trig at edge values -----------------------------------------------------

// x rounded to n places, halves away from zero, worked on x's shortest decimal text in
// whole numbers: the meaning of round (D69), independently of roundHalfAway.
function decimalRound(x, n) {
  const [mant, exp = '0'] = String(Math.abs(x)).split('e');
  const [ip, fp = ''] = mant.split('.');
  const D = BigInt(ip + fp);
  const k = Number(exp) - fp.length + n; // |x|·10ⁿ = D·10ᵏ
  let R;
  if (k >= 0) {
    R = D * 10n ** BigInt(k);
  } else {
    const div = 10n ** BigInt(-k);
    R = D / div + (2n * (D % div) >= div ? 1n : 0n);
  }
  const out = Number(`${R}e${-n}`);
  return x < 0 && out !== 0 ? -out : out;
}

test('round, log and trig give exact answers at the edge values', () => {
  const r = rng(SEED + 16);
  for (let i = 0; i < 20000; i++) {
    let m = 0;
    for (let j = r.int(1, 15); j > 0; j--) m = m * 10 + r.int(0, 9);
    const x = (r.chance(0.5) ? -1 : 1) * Number(`${m}e${-r.int(-12, 12)}`);
    const n = r.int(-6, 10);
    assert.equal(roundHalfAway(x, n), decimalRound(x, n), `round(${x}, ${n}) ${seedNote(SEED + 16)}`);
  }
  // Halves exactly: away from zero, both signs.
  for (let k = -50; k <= 50; k++) assert.equal(roundHalfAway(k + 0.5), k + 0.5 >= 0 ? k + 1 : k);
  // log(b^k, b) is k for every base whose power is exactly representable (base e too).
  for (const b of [2, 3, 5, 6, 7, 10, 12, 16, 0.5, 0.1, 1.5, 2.5, Math.E]) {
    for (let k = -40; k <= 60; k++) {
      const x = b ** k;
      if (Number.isFinite(x) && x > 0) assert.equal(logBase(x, b), k, `log(${b}^${k}, ${b})`);
    }
  }
  // Trig: exact zeros at the multiples, and Math's value everywhere else.
  for (let k = -300; k <= 300; k++) {
    assert.equal(sinExact(k * Math.PI), 0, `sin(${k}π)`);
    assert.equal(cosExact(k * Math.PI + Math.PI / 2), 0, `cos(${k}π + π/2)`);
    assert.ok(Number.isNaN(tanExact(k * Math.PI + Math.PI / 2)), `tan(${k}π + π/2)`);
    assert.equal(cotExact(k * Math.PI + Math.PI / 2), 0, `cot(${k}π + π/2)`);
    assert.equal(sinDeg(180 * k), 0);
    assert.equal(cosDeg(90 + 180 * k), 0);
    assert.ok(Number.isNaN(tanDeg(90 + 180 * k)));
    assert.equal(cotDeg(90 + 180 * k), 0);
    assert.equal(tanDeg(45 + 180 * k), 1);
    assert.equal(sinDeg(30 + 360 * k), 0.5);
  }
  for (let i = 0; i < 20000; i++) {
    const x = r.uniform(-1e4, 1e4);
    for (const [exact, plain] of [[sinExact, Math.sin], [cosExact, Math.cos], [tanExact, Math.tan]]) {
      const v = plain(x);
      if (Math.abs(v) > 1e-12 && Math.abs(v) < 1e12) assert.equal(exact(x), v, `${plain.name}(${x}) ${seedNote(SEED + 16)}`);
    }
  }
});
