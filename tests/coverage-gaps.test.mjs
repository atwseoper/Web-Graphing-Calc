// Tests for the least-covered pure code (Phase 13c, D80): the exact Taylor series
// (taylor-exact.js) for the functions and branches the earlier tests didn't reach, checked
// against known fractions and against the decimal series; and the list functions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyse } from '../src/js/expr/model.js';
import { taylor } from '../src/js/expr/taylor.js';
import { exactConstant } from '../src/js/expr/taylor-exact.js';
import { Rational } from '../src/js/numerics/rational.js';
import {
  listLength, listSum, listProd, listMean, listMedian, listStdev, listStdevp,
} from '../src/js/numerics/listfns.js';

const R = (p, q = 1) => new Rational(BigInt(p), BigInt(q));

// The exact series of the last row about x0 (a fraction text), or null, with the
// decimal series alongside.
function exactOf(texts, x0Text, n) {
  const a = analyse(texts.map((text, i) => ({ id: i, text })));
  const r = a.rows.findLast((x) => x.body);
  const x0Exact = exactConstant(x0Text, a);
  const s = taylor(r.body, a, x0Exact.toNumber(), n, { x0Exact });
  return { ok: s.ok, exact: s.exact, coeffs: s.coeffs };
}
const fracs = (s) => s.exact.map(String);
// No exact coefficients: either no series at all, or decimals only.
const notExact = (s) => !s.ok || s.exact === null;
// Every exact coefficient agrees with its decimal one (two independent routes).
function agree(s, label) {
  assert.ok(s.exact, `${label}: exact`);
  const big = Math.max(...s.exact.map((q) => Math.abs(q.toNumber())), 1e-300);
  s.exact.forEach((q, k) => {
    const e = q.toNumber();
    assert.ok(Math.abs(s.coeffs[k] - e) <= 1e-12 * Math.abs(e) + 1e-14 * big, `${label} c${k}: ${s.coeffs[k]} vs ${q}`);
  });
}

test('exact series of the hyperbolic functions and their inverses', () => {
  assert.deepEqual(fracs(exactOf(['y = sinh(x)'], '0', 7)), ['0', '1', '0', '1/6', '0', '1/120', '0', '1/5040']);
  assert.deepEqual(fracs(exactOf(['y = cosh(2x)'], '0', 4)), ['1', '0', '2', '0', '2/3']);
  assert.deepEqual(fracs(exactOf(['y = tanh(x)'], '0', 7)), ['0', '1', '0', '-1/3', '0', '2/15', '0', '-17/315']);
  assert.deepEqual(fracs(exactOf(['y = atanh(x)'], '0', 7)), ['0', '1', '0', '1/3', '0', '1/5', '0', '1/7']);
  assert.deepEqual(fracs(exactOf(['y = asinh(x)'], '0', 7)), ['0', '1', '0', '-1/6', '0', '3/40', '0', '-5/112']);
  assert.deepEqual(fracs(exactOf(['y = asin(x)'], '0', 7)), ['0', '1', '0', '1/6', '0', '3/40', '0', '5/112']);
  for (const t of ['sinh(x)·cosh(x)', 'tanh(x/2)', 'atanh(x/3)', 'asinh(2x)', 'asin(x/2)', 'cosh(x^2)']) agree(exactOf([`y = ${t}`], '0', 20), t);
  // Only where the argument is 0 at x0 is the value certainly rational.
  assert.equal(exactOf(['y = sinh(x)'], '1', 3).exact, null);
  assert.equal(exactOf(['y = atanh(x)'], '1/2', 3).exact, null);
  assert.equal(exactOf(['y = asinh(x)'], '1/2', 3).exact, null);
});

test('exact series of sec, csc and cot, where they are rational', () => {
  assert.deepEqual(fracs(exactOf(['y = sec(x)'], '0', 6)), ['1', '0', '1/2', '0', '5/24', '0', '61/720']);
  assert.deepEqual(fracs(exactOf(['y = sec(2x)'], '0', 6)), ['1', '0', '2', '0', '10/3', '0', '244/45']);
  agree(exactOf(['y = sec(x)·cos(x)'], '0', 12), 'sec·cos');
  agree(exactOf(['y = 1/sec(x/2)'], '0', 12), '1/sec');
  // At 0, csc and cot have a pole: no series at all. At 1, sin 1 isn't rational.
  assert.equal(exactOf(['y = cot(x)'], '0', 3).ok, false);
  assert.equal(exactOf(['y = csc(x)'], '1', 2).exact, null);
  assert.equal(exactOf(['y = cot(x)'], '1', 2).exact, null);
});

test('exact series of steps, rounding, min, max, mod and gamma', () => {
  // abs, sign, floor and ceil are constant or ±x near a point that isn't a jump.
  assert.deepEqual(fracs(exactOf(['y = abs(x)'], '-1/2', 2)), ['1/2', '-1', '0']);
  assert.deepEqual(fracs(exactOf(['y = sign(x) + floor(x) + ceil(x)'], '-3/2', 1)), ['-4', '0']);
  // round halves away from zero, to a number of places.
  assert.deepEqual(fracs(exactOf(['y = round(x)'], '-12/5', 1)), ['-2', '0']);
  assert.deepEqual(fracs(exactOf(['y = round(x)'], '-13/5', 1)), ['-3', '0']);
  assert.deepEqual(fracs(exactOf(['y = round(x, 1)'], '6/25', 1)), ['1/5', '0']);
  assert.deepEqual(fracs(exactOf(['y = round(x, -1)'], '25', 0)), ['30']); // a half: away from zero
  assert.equal(exactOf(['y = round(x)'], '-5/2', 1).ok, false, 'a jump: no series');
  assert.ok(notExact(exactOf(['y = round(2, x)'], '1', 1)), 'places must be a fixed whole number');
  // min and max pick the series that is smaller (larger) at x0.
  assert.deepEqual(fracs(exactOf(['y = min(x^2, 1 - x)'], '1/4', 2)), ['1/16', '1/2', '1']);
  assert.deepEqual(fracs(exactOf(['y = max(x^2, 1 - x, 0)'], '1/4', 2)), ['3/4', '-1', '0']);
  // mod(u, w) = u − w·floor(u/w)
  assert.deepEqual(fracs(exactOf(['y = mod(x, 2)'], '7/2', 1)), ['3/2', '1']);
  assert.deepEqual(fracs(exactOf(['y = mod(3x, -2)'], '1', 1)), ['-1', '3']);
  assert.equal(exactOf(['y = mod(x, 0)'], '1', 1).ok, false);
  // gamma of a whole number is a factorial; anything else isn't certainly rational.
  assert.deepEqual(fracs(exactOf(['y = gamma(6) + x'], '0', 1)), ['120', '1']);
  assert.equal(exactOf(['y = gamma(x)'], '1/2', 1).ok, false); // no exact derivatives: no series (D52)
  assert.equal(exactOf(['y = gamma(0) + x'], '0', 1).ok, false); // a pole
});

test('exact series through piecewise rows, including at a boundary', () => {
  // Away from the boundary, the branch that holds.
  assert.deepEqual(fracs(exactOf(['y = {x < 1: x^2, 2x - 1}'], '1/2', 2)), ['1/4', '1', '1']);
  assert.deepEqual(fracs(exactOf(['y = {x < 1: x^2, 2x - 1}'], '2', 2)), ['3', '2', '0']);
  // On the boundary the two sides must agree to the degree asked, or it isn't exact.
  assert.deepEqual(fracs(exactOf(['y = {x < 0: x, x}'], '0', 2)), ['0', '1', '0']);
  assert.deepEqual(fracs(exactOf(['y = {x <= 1: x^2, 2x - 1}'], '1', 1)), ['1', '2']); // they agree this far
  assert.deepEqual(fracs(exactOf(['y = {x < 1: 2x - 1, x^2}'], '1', 1)), ['1', '2']);
  assert.ok(notExact(exactOf(['y = {x <= 1: x^2, 2x - 1}'], '1', 2))); // they part at x²
  // A condition with no otherwise branch: outside it nothing is defined.
  assert.equal(exactOf(['y = {x < 0: x}'], '1', 1).ok, false);
  // A condition alone (a restriction) is 1 where it holds.
  assert.deepEqual(fracs(exactOf(['y = x^2{0 < x < 2}'], '1', 2)), ['1', '2', '1']);
});

test('exactConstant reads only fields that are certainly rational', () => {
  const a = analyse([{ id: 1, text: 'a = 1/4' }]);
  assert.equal(String(exactConstant('a + 1/2', a)), '3/4');
  assert.equal(exactConstant('', a), null);
  assert.equal(exactConstant('  ', a), null);
  assert.equal(exactConstant('1 +', a), null, 'doesn\'t parse');
  assert.equal(exactConstant('x = 1', a), null, 'an equation');
  assert.equal(exactConstant('π', a), null);
  assert.equal(String(exactConstant('round(1.25, 1)', a)), '13/10');
  assert.ok(R(1, 2).equals(exactConstant('0.5', a)));
});

test('list functions: empty lists, odd and even medians, NaN and spread', () => {
  assert.equal(listLength(), 0);
  assert.equal(listLength(1, 2, 3), 3);
  assert.equal(listSum(), 0);
  assert.equal(listSum(1, 2, 3.5), 6.5);
  assert.equal(listProd(), 1);
  assert.equal(listProd(2, 3, -4), -24);
  assert.ok(Number.isNaN(listMean()));
  assert.equal(listMean(1, 2, 3, 6), 3);
  assert.ok(Number.isNaN(listMedian()));
  assert.equal(listMedian(5, 1, 3), 3);
  assert.equal(listMedian(4, 1, 3, 2), 2.5);
  assert.ok(Number.isNaN(listMedian(1, NaN, 3)), 'NaN never sorts into the middle');
  assert.equal(listMedian(-0, 0), 0);
  // Sample (n − 1) and population (n) standard deviations.
  assert.ok(Number.isNaN(listStdev(4)), 'a sample of one has no spread');
  assert.equal(listStdevp(4), 0);
  assert.ok(Number.isNaN(listStdevp()));
  assert.ok(Math.abs(listStdev(2, 4, 4, 4, 5, 5, 7, 9) - Math.sqrt(32 / 7)) < 1e-15);
  assert.equal(listStdevp(2, 4, 4, 4, 5, 5, 7, 9), 2);
});
