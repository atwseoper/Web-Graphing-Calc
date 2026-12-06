import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brent, findRoots } from '../src/js/numerics/roots.js';
import { brentMin } from '../src/js/numerics/minimise.js';
import { findExtrema, pointsOfInterest } from '../src/js/numerics/analysis.js';
import { integrate } from '../src/js/numerics/integrate.js';
import { polyRoots } from '../src/js/numerics/poly.js';
import { solveLinearSystem } from '../src/js/numerics/linalg.js';
import { toPolynomial } from '../src/js/expr/polynomial.js';
import { parseExpression } from '../src/js/expr/parser.js';

const close = (a, b, tol = 1e-12) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const xs = (roots) => roots.map((r) => r.x);

test('brent: converges to full precision and refuses bad brackets', () => {
  const r = brent((x) => x * x - 2, 0, 2);
  assert.ok(close(r.x, Math.SQRT2, 1e-15));
  assert.ok(r.iterations < 20);
  assert.equal(brent((x) => x * x + 1, -1, 1), null);
  const cos = brent(Math.cos, 0, 3);
  assert.ok(close(cos.x, Math.PI / 2, 1e-15));
  // the classic hard case: very flat near the root
  const flat = brent((x) => (x - 1) ** 3, 0, 3);
  assert.ok(Math.abs(flat.x - 1) < 1e-5);
});

test('findRoots: sign changes, touching roots, close pairs', () => {
  assert.deepEqual(xs(findRoots((x) => x * x - 4, -10, 10)).map((x) => Math.round(x * 1e9) / 1e9), [-2, 2]);
  const sin = findRoots(Math.sin, -10, 10);
  assert.equal(sin.length, 7);
  sin.forEach((r, i) => assert.ok(close(r.x, (i - 3) * Math.PI, 1e-14)));
  // touching root (x - 1)² and a double root of x³ - 3x + 2 at 1
  const t = findRoots((x) => (x - 1) ** 2, -5.13, 5);
  assert.equal(t.length, 1);
  assert.ok(Math.abs(t[0].x - 1) < 1e-7 && t[0].tangential);
  const cubic = findRoots((x) => x ** 3 - 3 * x + 2, -5.13, 5);
  assert.equal(cubic.length, 2);
  assert.ok(close(cubic[0].x, -2, 1e-12) && Math.abs(cubic[1].x - 1) < 1e-7);
  // two roots closer than the sample spacing
  const pair = findRoots((x) => (x - 1) * (x - 1.001), -10.07, 10, { samples: 100 });
  assert.equal(pair.length, 2);
  assert.ok(close(pair[0].x, 1, 1e-12) && close(pair[1].x, 1.001, 1e-12));
});

test('findRoots: poles and jumps are not roots', () => {
  assert.equal(findRoots((x) => 1 / x, -5, 5).length, 0);
  assert.equal(findRoots((x) => Math.floor(x) - 0.5, -3, 3).length, 0);
  const tan = findRoots(Math.tan, -5, 5);
  assert.deepEqual(tan.map((r) => Math.round(r.x / Math.PI)), [-1, 0, 1]);
  // undefined regions are skipped: sqrt(x) - 1
  const sq = findRoots((x) => Math.sqrt(x) - 1, -5, 5);
  assert.equal(sq.length, 1);
  assert.ok(close(sq[0].x, 1, 1e-14));
});

test('findRoots: Newton polishing with a derivative', () => {
  const f = (x) => x ** 3 - 2 * x - 5;
  const r = findRoots(f, -10, 10, { df: (x) => 3 * x * x - 2 });
  assert.equal(r.length, 1);
  assert.ok(close(r[0].x, 2.0945514815423265, 1e-15));
});

test('brentMin and findExtrema', () => {
  const m = brentMin((x) => (x - 0.3) ** 2 + 1, -2, 2);
  assert.ok(Math.abs(m.x - 0.3) < 1e-7 && close(m.fx, 1));
  const ext = findExtrema((x) => x ** 3 - 3 * x, -3, 3, { df: (x) => 3 * x * x - 3 });
  assert.deepEqual(ext.map((e) => [e.kind, Math.round(e.x * 1e12) / 1e12, Math.round(e.y * 1e12) / 1e12]), [['max', -1, 2], ['min', 1, -2]]);
  // without a derivative the minimiser is used
  const s = findExtrema(Math.sin, 0, 7);
  assert.deepEqual(s.map((e) => e.kind), ['max', 'min']);
  assert.ok(Math.abs(s[0].x - Math.PI / 2) < 1e-7);
  // cusp |x| is a minimum; 1/x² and tan have none
  const cusp = findExtrema(Math.abs, -2, 2.1, { df: Math.sign });
  assert.equal(cusp.length, 1);
  assert.ok(Math.abs(cusp[0].x) < 1e-12 && cusp[0].kind === 'min');
  assert.equal(findExtrema((x) => 1 / x ** 2, -2, 2.1, { df: (x) => -2 / x ** 3 }).length, 0);
  assert.equal(findExtrema((x) => 1 / x, -2, 2.1).length, 0);
  assert.equal(findExtrema(Math.tan, -4, 4).length, 0);
});

test('pointsOfInterest: roots, extrema, intercept and intersections', () => {
  const pois = pointsOfInterest({ f: (x) => x * x - 1, df: (x) => 2 * x }, -3, 3, { others: [{ id: 7, f: (x) => x + 1 }] });
  const kinds = pois.map((p) => p.kind).sort();
  assert.deepEqual(kinds, ['intersection', 'intersection', 'min', 'root', 'root', 'y-intercept']);
  const inter = pois.filter((p) => p.kind === 'intersection').map((p) => [Math.round(p.x * 1e9) / 1e9, Math.round(p.y * 1e9) / 1e9]);
  assert.deepEqual(inter, [[-1, 0], [2, 3]]);
  assert.equal(pois.find((p) => p.kind === 'intersection').with, 7);
});

test('integrate: accurate with error estimates', () => {
  const p = integrate((x) => x ** 5 - 3 * x, 0, 2);
  assert.ok(close(p.value, 64 / 6 - 6, 1e-14) && p.ok);
  const s = integrate(Math.sin, 0, Math.PI);
  assert.ok(close(s.value, 2, 1e-14));
  assert.ok(s.error < 1e-10);
  const g = integrate((x) => Math.exp(-x * x), -10, 10);
  assert.ok(close(g.value, Math.sqrt(Math.PI), 1e-12));
  // integrable endpoint singularity
  const sing = integrate((x) => 1 / Math.sqrt(x), 0, 1);
  assert.ok(Math.abs(sing.value - 2) < 1e-6, String(sing.value));
  // oscillatory
  const osc = integrate((x) => Math.cos(50 * x), 0, 1);
  assert.ok(close(osc.value, Math.sin(50) / 50, 1e-12));
  // reversed limits, and undefined inside the range
  assert.ok(close(integrate((x) => x, 1, 0).value, -0.5));
  const bad = integrate((x) => Math.sqrt(x), -1, 1);
  assert.equal(bad.ok, false);
  assert.match(bad.message, /undefined or infinite for some x between −1 and 0/);
  const pole = integrate((x) => 1 / x, -1, 1);
  assert.equal(pole.ok, false);
  assert.match(pole.message, /doesn't converge: the function goes to infinity near x = 0$/);
  const divergent = integrate((x) => 1 / x, 0, 1);
  assert.equal(divergent.ok, false);
  assert.match(divergent.message, /converge/);
  const hit = integrate((x) => 1 / (x - 0.5), 0, 1);
  assert.equal(hit.ok, false);
  assert.match(hit.message, /near x = 0.5/);
});

test('integrate: review cases (11a) – narrow peaks, single bad points, endpoint singularities', () => {
  // A narrow peak in a wide range was missed by the first panel and accepted as 0.
  const wide = integrate((x) => Math.exp(-x * x), -1e4, 1e4);
  assert.ok(wide.ok && !wide.message && close(wide.value, Math.sqrt(Math.PI), 1e-12), String(wide.value));
  const off = integrate((x) => Math.exp(-0.5 * (x - 30) ** 2) / Math.sqrt(2 * Math.PI), -100, 100);
  assert.ok(off.ok && !off.message && close(off.value, 1, 1e-12), String(off.value));
  // A peak away from any "nice" point, seen only by the scan check.
  const peak = integrate((x) => 1 / (1 + ((x - 123.4) / 0.5) ** 2), -1000, 1000);
  const peakExact = 0.5 * (Math.atan(1123.4 / 0.5) + Math.atan(876.6 / 0.5));
  assert.ok(peak.ok && close(peak.value, peakExact, 1e-10), String(peak.value));
  // One undefined point inside the range splits it.
  const sinc = integrate((x) => Math.sin(x) / x, -1, 1);
  assert.ok(sinc.ok && !sinc.message && close(sinc.value, 1.8921661407343662, 1e-14), String(sinc.value));
  const root = integrate((x) => 1 / Math.sqrt(Math.abs(x)), -1, 1);
  assert.ok(root.ok && !root.message && close(root.value, 4, 1e-12), String(root.value));
  const log = integrate((x) => Math.log(Math.abs(x)), -1, 1);
  assert.ok(log.ok && !log.message && close(log.value, -2, 1e-9), String(log.value));
  // Si(0.7) + Si(1.3), from its series
  const offGrid = integrate((x) => Math.sin(x - 0.3) / (x - 0.3), -1, 1);
  assert.ok(offGrid.ok && close(offGrid.value, 1.8651802481926745, 1e-12), String(offGrid.value));
  // Endpoint singularities that bisection alone can't reach.
  const steep = integrate((x) => x ** -0.9, 0, 1);
  assert.ok(steep.ok && !steep.message && close(steep.value, 10, 1e-12), String(steep.value));
  const sqrt0 = integrate((x) => 1 / Math.sqrt(x), 0, 1);
  assert.ok(sqrt0.ok && !sqrt0.message && close(sqrt0.value, 2, 1e-13), String(sqrt0.value));
  // Near 1, x can only get within 1e−16 of the end, so part of the area is out of reach:
  // it was flagged; now f is modelled near the end (15b), and the answer is right.
  const far = integrate((x) => (1 - x) ** -0.9, 0, 1);
  assert.ok(far.ok && !far.message && close(far.value, 10, 1e-12), JSON.stringify(far));
  // Real gaps and divergence still say so.
  assert.match(integrate((x) => 1 / (x * x), -1, 1).message, /goes to infinity near x = 0/);
  assert.equal(integrate((x) => Math.log(x), -1, 1).ok, false);
  assert.match(integrate(Math.tan, 0, 3).message, /converge/);
  // Fast oscillation over many periods converges.
  const osc = integrate((x) => Math.sin(300 * x), 0, 10);
  assert.ok(osc.ok && !osc.message && close(osc.value, (1 - Math.cos(3000)) / 300, 1e-9), String(osc.value));
});

test('polyRoots: close distinct roots stay separate; scaled quadratics (11a)', () => {
  const fromRoots = (rs) => {
    let c = [1];
    for (const r of rs) {
      const n = Array(c.length + 1).fill(0);
      for (let i = 0; i < c.length; i++) {
        n[i + 1] += c[i];
        n[i] -= r * c[i];
      }
      c = n;
    }
    return c;
  };
  // x^80 − 1: 80 simple roots on the unit circle (was 11 roots, multiplicities up to 24).
  const c80 = Array(81).fill(0);
  c80[0] = -1;
  c80[80] = 1;
  const r80 = polyRoots(c80);
  assert.equal(r80.roots.length, 80);
  assert.ok(r80.roots.every((z) => z.multiplicity === 1 && z.residual < 1e-13 && Math.abs(Math.hypot(z.re, z.im) - 1) < 1e-12));
  // 13 roots 0.05 apart are badly conditioned, but they are 13 roots, not one ×13. The
  // polynomial is within rounding of one with a double or triple root, but nothing in
  // its roots singles one out (15a), and each root says how far off it can be.
  const r13 = polyRoots(fromRoots(Array.from({ length: 13 }, (_, i) => 1 + 0.05 * i)));
  assert.equal(r13.roots.length, 13);
  assert.ok(r13.roots.every((z) => z.multiplicity === 1 && z.residual < 1e-13 && z.uncertainty > 1e-4));
  for (let i = 0; i < 13; i++) {
    const v = 1 + 0.05 * i;
    assert.ok(r13.roots.some((z) => Math.hypot(z.re - v, z.im) <= z.uncertainty), `${v} beyond every root's uncertainty`);
  }
  // Exact repeated roots are still grouped, and the group's centre is refined.
  const r10 = polyRoots(fromRoots(Array(10).fill(3)));
  assert.deepEqual(r10.roots.map((z) => [z.re, z.im, z.multiplicity, z.spread]), [[3, 0, 10, 0]]);
  // (x − 1)³⁰ was ten roots, up to ×21 (15a).
  assert.deepEqual(polyRoots(fromRoots(Array(30).fill(1))).roots.map((z) => [z.re, z.im, z.multiplicity, z.spread]), [[1, 0, 30, 0]]);
  const mixed = polyRoots(fromRoots([0.1, 0.1, 0.1, 0.1, 0.1, -2]));
  assert.deepEqual(mixed.roots.map((z) => [Math.round(z.re * 1e9) / 1e9, z.im, z.multiplicity]), [[-2, 0, 1], [0.1, 0, 5]]);
  const zeros = polyRoots(fromRoots([0, 0, 0, 1, 1]));
  assert.deepEqual(zeros.roots.map((z) => [z.re, z.multiplicity]), [[0, 3], [1, 2]]);
  // Well-separated roots are accurate.
  const w = polyRoots(fromRoots([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
  assert.ok(w.roots.every((z, i) => Math.abs(z.re - (i + 1)) < 1e-9 && z.im === 0));
  // Quadratics with huge coefficients (b² overflowed).
  const big = polyRoots([1e200, 3e200, 1e200]);
  assert.ok(close(big.roots[0].re, -(3 + Math.sqrt(5)) / 2, 1e-15) && close(big.roots[1].re, -(3 - Math.sqrt(5)) / 2, 1e-15));
  const spread = polyRoots([1, -1e200, 1]);
  assert.deepEqual(spread.roots.map((z) => z.re), [1e-200, 1e200]);
  const cplx = polyRoots([1e200, 0, 1e200]);
  assert.deepEqual(cplx.roots.map((z) => [z.re, z.im]), [[0, 1], [0, -1]]);
});

test('polyRoots: real, complex and repeated roots', () => {
  const r9 = (v) => Math.round(v * 1e9) / 1e9 + 0; // + 0 turns −0 into 0
  const sorted = (r) => r.roots.map((z) => [r9(z.re), r9(z.im), z.multiplicity]);
  // (x-1)(x-2)(x-3) = x³ - 6x² + 11x - 6
  assert.deepEqual(sorted(polyRoots([-6, 11, -6, 1])), [[1, 0, 1], [2, 0, 1], [3, 0, 1]]);
  assert.deepEqual(sorted(polyRoots([1, 0, 1])), [[0, 1, 1], [0, -1, 1]]);
  // (x − 2)²(x² + 1): exact zeros for the real parts of ±i, not rounding noise
  const pure = polyRoots([4, -4, 5, -4, 1]).roots.filter((z) => z.im !== 0);
  assert.deepEqual(pure.map((z) => [z.re, z.im]), [[0, 1], [0, -1]]);
  assert.deepEqual(sorted(polyRoots([-1, 3, -3, 1])), [[1, 0, 3]]);
  assert.deepEqual(sorted(polyRoots([0, 0, 2, 1])), [[-2, 0, 1], [0, 0, 2]]);
  // x⁵ − 1: one real root and two conjugate pairs on the unit circle
  const five = polyRoots([-1, 0, 0, 0, 0, 1]);
  assert.equal(five.roots.length, 5);
  assert.equal(five.roots.filter((z) => z.im === 0).length, 1);
  for (const z of five.roots) assert.ok(close(Math.hypot(z.re, z.im), 1, 1e-13));
  // Wilkinson-style: roots 1..10
  let c = [1];
  for (let k = 1; k <= 10; k++) {
    const next = new Array(c.length + 1).fill(0);
    c.forEach((v, i) => { next[i + 1] += v; next[i] -= k * v; });
    c = next;
  }
  const w = polyRoots(c);
  assert.equal(w.roots.length, 10);
  w.roots.forEach((z, i) => assert.ok(Math.abs(z.re - (i + 1)) < 1e-8 && z.im === 0, JSON.stringify(z)));
  // quadratic without cancellation: x² − 1e8 x + 1
  const q = polyRoots([1, -1e8, 1]);
  assert.ok(close(q.roots[0].re, 1e-8, 1e-12));
});

test('solveLinearSystem: unique, none and infinitely many', () => {
  const u = solveLinearSystem([[2, 3], [1, -1]], [5, 1]);
  assert.equal(u.status, 'unique');
  assert.ok(close(u.x[0], 1.6) && close(u.x[1], 0.6));
  assert.equal(solveLinearSystem([[1, 1], [2, 2]], [1, 3]).status, 'none');
  const inf = solveLinearSystem([[1, 1], [2, 2]], [1, 2]);
  assert.equal(inf.status, 'infinite');
  assert.deepEqual(inf.free, [1]);
  // 3×3 needing pivoting (zero in the top-left)
  const p = solveLinearSystem([[0, 2, 1], [1, 1, 1], [2, 1, 3]], [7, 6, 13]);
  assert.equal(p.status, 'unique');
  p.x.forEach((v, i) => assert.ok(close(v, [1, 2, 3][i], 1e-14)));
  // Hilbert 4×4 with x = (1,1,1,1)
  const H = [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => 1 / (i + j + 1)));
  const h = solveLinearSystem(H, H.map((r) => r.reduce((s, v) => s + v, 0)));
  h.x.forEach((v) => assert.ok(Math.abs(v - 1) < 1e-10));
});

test('toPolynomial: expansion and refusal', () => {
  const env = { value: (n) => (n.type === 'num' ? n.value : NaN), func: () => undefined };
  const P = (s) => toPolynomial(parseExpression(s), 'x', env);
  assert.deepEqual(P('(x - 1)(x + 1)'), [-1, 0, 1]);
  assert.deepEqual(P('(x + 1)^3'), [1, 3, 3, 1]);
  assert.deepEqual(P('x^2/2 - 3'), [-3, 0, 0.5]);
  assert.equal(P('sin(x)'), null);
  assert.equal(P('1/x'), null);
  assert.equal(P('x^0.5'), null);
  const withFn = toPolynomial(parseExpression("f'(x) + f(2x)"), 'x', {
    ...env, func: (n) => (n === 'f' ? { params: ['t'], body: parseExpression('t^2 + t') } : undefined),
  });
  assert.deepEqual(withFn, [1, 4, 4]); // (2x + 1) + (4x² + 2x)
});

import { sinExact, cosExact, tanExact } from '../src/js/numerics/special.js';

test('exact trig zeros never swallow real values at large x', () => {
  assert.equal(sinExact(Math.PI), 0);
  assert.equal(sinExact(1e6 * Math.PI), 0);
  assert.equal(cosExact(Math.PI / 2), 0);
  assert.equal(sinExact(1e-20), 1e-20);
  for (const x of [1e15 + 0.5, 2e14 + 1, 7e16]) {
    assert.equal(sinExact(x), Math.sin(x));
    assert.equal(cosExact(x), Math.cos(x));
    assert.equal(tanExact(x), Math.tan(x));
  }
});

test('polyRoots: repeated roots with others close by, and how far roots can be off (15a)', () => {
  const fromRoots = (rs) => {
    let c = [1];
    for (const r of rs) {
      const n = Array(c.length + 1).fill(0);
      for (let i = 0; i < c.length; i++) {
        n[i + 1] += c[i];
        n[i] -= r * c[i];
      }
      c = n;
    }
    return c;
  };
  const groups = (rs) => polyRoots(fromRoots(rs)).roots.map((z) => [z.re, z.im, z.multiplicity]);
  // (x + 2.5)²(x + 1.75)⁵ came back with the five-fold root as five roots ~0.005 apart.
  assert.deepEqual(groups([-2.5, -2.5, ...Array(5).fill(-1.75)]), [[-2.5, 0, 2], [-1.75, 0, 5]]);
  // Three six-fold roots, exactly, and complex repeated roots: (x² + 1)³(x − 2).
  assert.deepEqual(groups([...Array(6).fill(-2.25), ...Array(6).fill(-1.5), ...Array(6).fill(-0.625)]), [[-2.25, 0, 6], [-1.5, 0, 6], [-0.625, 0, 6]]);
  let c = [-2, 1];
  for (let k = 0; k < 3; k++) c = c.flatMap((v, i) => [v]).reduce((acc, v, i) => { acc[i] += v; acc[i + 2] += v; return acc; }, Array(c.length + 2).fill(0));
  assert.deepEqual(polyRoots(c).roots.map((z) => [z.re, z.im, z.multiplicity]), [[2, 0, 1], [0, 1, 3], [0, -1, 3]]);
  // Rounding the coefficients of (x + 2.875)⁶(x + 1.875)⁶(x + 1)⁶ spreads each root over
  // ±0.1: still grouped, the centres as accurate as the coefficients allow (the middle
  // one moves 2.4·10⁻⁷ by rounding alone), and each says how spread it is.
  const spread = polyRoots(fromRoots([...Array(6).fill(-2.875), ...Array(6).fill(-1.875), ...Array(6).fill(-1)]));
  assert.deepEqual(spread.roots.map((z) => z.multiplicity), [6, 6, 6]);
  for (const [z, v] of spread.roots.map((w, i) => [w, [-2.875, -1.875, -1][i]])) {
    assert.ok(Math.abs(z.re - v) <= z.uncertainty && z.uncertainty < 1e-3 && z.spread > 0.01 && z.spread < 0.2, JSON.stringify(z));
  }
  // Exact repeated roots have no spread; (x − 0.1)⁴'s coefficients are rounded.
  assert.equal(polyRoots(fromRoots([1, 1, 1, -2])).roots[1].spread, 0);
  const tenth = polyRoots(fromRoots([0.1, 0.1, 0.1, 0.1])).roots;
  assert.ok(tenth.length === 1 && tenth[0].multiplicity === 4 && Math.abs(tenth[0].re - 0.1) < 1e-15 && tenth[0].spread > 1e-6, JSON.stringify(tenth));
  // Wilkinson's roots 1…20: right to within the uncertainty each one gives, which grows
  // from rounding level at 1 to about 0.7 at 15.
  const w = polyRoots(fromRoots(Array.from({ length: 20 }, (_, i) => i + 1)));
  assert.equal(w.roots.length, 20);
  for (let k = 1; k <= 20; k++) {
    const z = w.roots.find((q) => Math.abs(q.re - k) < 0.5);
    assert.ok(z && Math.hypot(z.re - k, z.im) <= z.uncertainty, `${k}: ${JSON.stringify(z)}`);
  }
  assert.ok(w.roots[0].uncertainty < 1e-12 && Math.max(...w.roots.map((z) => z.uncertainty)) > 0.1);
  // Well-separated roots are not sensitive.
  assert.ok(polyRoots([-6, 11, -6, 1]).roots.every((z) => z.uncertainty < 1e-12));
});

test('integrate: narrow features, singularities away from 0, and the error allowed (15b)', () => {
  // Decays and peaks the scan misses: found by probes towards the ends and 0.
  const decay = integrate((x) => Math.exp(-x), 0, 1e6);
  assert.ok(decay.ok && !decay.message && close(decay.value, 1, 1e-12), JSON.stringify(decay)); // was 3.7·10⁻⁵⁶
  const gauss = integrate((x) => Math.exp(-x * x), -1e6, 1e6);
  assert.ok(gauss.ok && !gauss.message && close(gauss.value, Math.sqrt(Math.PI), 1e-12), JSON.stringify(gauss)); // was 10⁻¹¹⁹
  // A Lorentzian narrower than the scan's steps, between them: its tail shows in the scan,
  // and the peak is searched for.
  const c = 123.456789;
  const lor = integrate((x) => 1 / (1 + ((x - c) / 1e-4) ** 2), -1000, 1000);
  const lorExact = 1e-4 * (Math.atan((1000 - c) / 1e-4) + Math.atan((1000 + c) / 1e-4));
  assert.ok(lor.ok && !lor.message && close(lor.value, lorExact, 1e-9), JSON.stringify(lor));
  // A function that is 0 wherever it is sampled: 0, but it says what could be missed.
  const zero = integrate((x) => x - Math.abs(x), 0, 5);
  assert.equal(zero.value, 0);
  assert.match(zero.message, /0 at every point sampled/);
  // Singularities away from 0: found between the scan's points, and modelled near them,
  // where doubles are 10⁻¹⁶ apart.
  const pow = integrate((x) => Math.abs(x - 0.3) ** -0.9, -1, 1);
  assert.ok(pow.ok && !pow.message && close(pow.value, (1.3 ** 0.1 + 0.7 ** 0.1) / 0.1, 1e-12), JSON.stringify(pow));
  const G = (x) => (x - 0.1) * Math.log(Math.abs(x - 0.1)) - (x - 0.1);
  const ln = integrate((x) => Math.log(Math.abs(x - 0.1)), -1, 1);
  assert.ok(ln.ok && !ln.message && close(ln.value, G(1) - G(-1), 1e-12), JSON.stringify(ln));
  const cheb = integrate((x) => 1 / Math.sqrt(1 - x * x), -1, 1);
  assert.ok(cheb.ok && !cheb.message && close(cheb.value, Math.PI, 1e-10), JSON.stringify(cheb));
  // Poles away from 0 are named.
  assert.match(integrate((x) => 1 / (x - 0.3), 0, 1).message, /goes to infinity near x = 0\.3$/);
  assert.match(integrate(Math.tan, 0, 3).message, /goes to infinity near x = 1\.5708/);
  // The error allowed scales with the integral: 10⁻¹² used to be allowed whatever its size.
  const tiny = integrate((x) => 1e-15 * Math.exp(-x * x), -3, 3);
  assert.ok(tiny.ok && close(tiny.value, 1e-15 * 1.7724146965190428, 1e-10), JSON.stringify(tiny)); // √π·erf(3)
});

