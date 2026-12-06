import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyse } from '../src/js/expr/model.js';
import {
  solveEquation, solvePolynomial, solveSystem, polynomialText, polynomialRootLines, polynomialNote, rootDigits, complexText,
} from '../src/js/expr/solve.js';
import { serialize, deserialize } from '../src/js/state/persist.js';
import { defaultState } from '../src/js/state/defaults.js';

const close = (a, b, tol = 1e-12) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const A = analyse([{ text: 'k = 2' }, { text: 'f(x) = x^2' }]);

test('solveEquation: one unknown, with residuals and graph rows', () => {
  const r = solveEquation(A, 'x^3 - 2x = 5');
  assert.equal(r.roots.length, 1);
  assert.ok(close(r.roots[0].x, 2.0945514815423265, 1e-15));
  assert.ok(r.roots[0].residual < 1e-14);
  assert.deepEqual(r.graph, ['y = x^3 - 2x', 'y = 5']);
  assert.ok(r.frame[0] < 2.09 && r.frame[1] > 2.1);

  const dottie = solveEquation(A, 'cos x = x');
  assert.ok(close(dottie.roots[0].x, 0.7390851332151607, 1e-15));

  // Graph definitions can be used
  const fk = solveEquation(A, 'f(x) = k');
  assert.deepEqual(fk.roots.map((z) => Math.round(z.x * 1e12) / 1e12), [-1.414213562373, 1.414213562373]);

  // Nothing in [-10, 10]: the search widens automatically
  const far = solveEquation(A, 'x = 123.5');
  assert.ok(close(far.roots[0].x, 123.5));
  assert.deepEqual(far.range, [-1000, 1000]);

  // a user range
  const sin = solveEquation(A, 'sin(x) = 0.5', { from: '0', to: '2π' });
  assert.equal(sin.roots.length, 2);
  assert.ok(close(sin.roots[0].x, Math.PI / 6, 1e-14) && close(sin.roots[1].x, (5 * Math.PI) / 6, 1e-14));
  assert.equal(sin.auto, false);

  // touching root
  const touch = solveEquation(A, '(x - 3.3)^2', { from: '-9.87', to: '10' });
  assert.equal(touch.roots.length, 1);
  assert.ok(touch.roots[0].tangential && Math.abs(touch.roots[0].x - 3.3) < 1e-7);

  assert.equal(solveEquation(A, 'x^2 + 1 = 0').roots.length, 0);
  assert.equal(solveEquation(A, '   ').empty, true);
});

test('touching roots to full precision (11b)', () => {
  const A = analyse([]);
  // sin(x) = 1 was 1.57079632733 (wrong in the 10th figure).
  const r = solveEquation(A, 'sin(x) = 1', { from: '0', to: '10' });
  assert.deepEqual(r.roots.map((z) => z.tangential), [true, true]);
  assert.ok(Math.abs(r.roots[0].x - Math.PI / 2) <= 4e-16 * Math.PI, String(r.roots[0].x));
  // (cos snaps to 0 within a few ε·|x| of its zeros, so 15 figures here.)
  assert.ok(Math.abs(r.roots[1].x - 5 * Math.PI / 2) <= 1e-14 * 5 * Math.PI, String(r.roots[1].x));
  const sq = solveEquation(A, '(x - 1/3)^2 = 0', { from: '-2', to: '2' });
  assert.ok(Math.abs(sq.roots[0].x - 1 / 3) < 1e-15);
  const c2 = solveEquation(A, 'cos(x)^2 = 0', { from: '0', to: '7' });
  assert.ok(c2.roots.every((z, k) => Math.abs(z.x - (2 * k + 1) * Math.PI / 2) < 1e-14));
});

test('solveEquation: solving a formula for any unknown', () => {
  const r = solveEquation(A, 'v = u + a t', { solveFor: 't', given: { v: '20', u: '5', a: '9.8' } });
  assert.equal(r.solveFor, 't');
  assert.ok(close(r.roots[0].x, 15 / 9.8));
  assert.equal(r.renamed, 't');
  assert.deepEqual(r.graph, ['y = 20', 'y = 5 + 9.8x']);
  const needs = solveEquation(A, 'v = u + a t', { solveFor: 'a', given: { v: '1' } });
  assert.deepEqual(needs.needs, ['u', 't']);
  assert.equal(needs.roots, undefined);
  const bad = solveEquation(A, 'v = u + a t', { solveFor: 'a', given: { v: '1', u: 'q', t: '2' } });
  assert.match(bad.givenErrors.u, /'q' is not defined/);
  assert.match(solveEquation(A, 'k = 2').error.message, /no unknown/);
  assert.match(solveEquation(A, 'x^2 = ').error.message, /Expected an expression/);
});

test('solvePolynomial: all roots, complex and repeated', () => {
  const r = solvePolynomial(A, 'x^3 - 6x^2 + 11x = 6');
  assert.deepEqual(r.coefficients, [-6, 11, -6, 1]);
  assert.deepEqual(r.roots.map((z) => [Math.round(z.re * 1e12) / 1e12, z.im]), [[1, 0], [2, 0], [3, 0]]);
  assert.deepEqual(r.graph, ['y = x^3 - 6x^2 + 11x - 6']);
  const z = solvePolynomial(A, 'z^2 + 2z + 5');
  assert.equal(z.variable, 'z');
  assert.deepEqual(z.roots.map((w) => [w.re, w.im]), [[-1, 2], [-1, -2]]);
  const rep = solvePolynomial(A, '(x - 2)^2 (x + 1)');
  assert.deepEqual(rep.roots.map((w) => [Math.round(w.re * 1e12) / 1e12, w.multiplicity]), [[-1, 1], [2, 2]]);
  const withDefs = solvePolynomial(A, 'f(x) - k');
  assert.deepEqual(withDefs.coefficients, [-2, 0, 1]);
  assert.match(solvePolynomial(A, 'sin(x)').error.message, /isn't a polynomial/);
  assert.match(solvePolynomial(A, 'x y').error.message, /one unknown/);
  assert.match(solvePolynomial(A, 'x - x + 3').error.message, /no solution/);
  assert.match(solvePolynomial(A, 'x - x').error.message, /true for every x/);
});

test('solveSystem: unique, none, infinite and non-linear', () => {
  const r = solveSystem(A, ['2x + 3y = 5', 'x - y = 1']);
  assert.equal(r.status, 'unique');
  assert.ok(close(r.values[0], 1.6) && close(r.values[1], 0.6));
  assert.deepEqual(r.graph, ['y = (5 - 2x)/3', 'y = x - 1', '(1.6, 0.6)']);
  const three = solveSystem(A, ['a + b + c = 6', 'a - b = 0', 'a + c = 5', '']);
  assert.equal(three.status, 'unique');
  three.values.forEach((v, i) => assert.ok(close(v, [1, 1, 4][i], 1e-14)));
  assert.equal(solveSystem(A, ['x + y = 1', 'x + y = 3']).status, 'none');
  const inf = solveSystem(A, ['x + y = 1', '2x + 2y = 2']);
  assert.equal(inf.status, 'infinite');
  assert.deepEqual(inf.free, ['y']);
  assert.deepEqual(inf.relations[0], { unknown: 'x', constant: 1, terms: [{ unknown: 'y', coef: -1 }] });
  // Non-linear: solved numerically (D44). x + y = 3, xy = 1 -> x = (3 ± √5)/2.
  const nl = solveSystem(A, ['x + y = 3', 'x y = 1']);
  assert.equal(nl.status, 'nonlinear');
  assert.equal(nl.solutions.length, 2);
  assert.ok(close(nl.solutions[0].values[0], (3 - Math.sqrt(5)) / 2));
  assert.ok(close(nl.solutions[1].values[0], (3 + Math.sqrt(5)) / 2));
  // Graph definitions are constants here
  const kk = solveSystem(A, ['k x = 4']);
  assert.ok(close(kk.values[0], 2));
});

test('polynomialText and solve state persistence', () => {
  assert.equal(polynomialText([-6, 11, -6, 1], 'x', String), 'x³ − 6x² + 11x − 6');
  assert.equal(polynomialText([0, -1, 0.5], 't', String), '0.5t² − t');
  const s = defaultState();
  s.solve = { ...s.solve, mode: 'system', system: ['x + y = 1', 'x - y = 0'], given: { a: '2' } };
  s.rows[0] = { ...s.rows[0], showAnalysis: true, atX: '1', intFrom: '0', intTo: 'π', sliderMin: '-5' };
  const back = deserialize(serialize(s));
  assert.equal(back.solve.mode, 'system');
  assert.deepEqual(back.solve.system, ['x + y = 1', 'x - y = 0']);
  assert.deepEqual(back.solve.given, { a: '2' });
  assert.equal(back.rows[0].showAnalysis, true);
  assert.equal(back.rows[0].intTo, 'π');
  assert.equal(back.rows[0].sliderMin, '-5');
  // old saves without the new fields still load
  const old = JSON.parse(serialize(defaultState()));
  delete old.solve;
  const fromOld = deserialize(JSON.stringify(old));
  assert.equal(fromOld.solve.mode, 'equation');
});

test('solvePolynomial: terms that cancel in floating point are dropped', () => {
  const r = solvePolynomial(A, '0.1x^2 + 0.2x^2 = 0.3x^2 + x');
  assert.equal(r.degree, 1);
  assert.deepEqual(r.roots.map((z) => z.re), [0]);
  const cubic = solvePolynomial(A, '(x + 0.1)^3 - x^3');
  assert.equal(cubic.degree, 2);
  const none = solvePolynomial(A, '0.1x + 0.2x - 0.3x = 1');
  assert.match(none.error.message, /no solution/i);
  assert.match(solvePolynomial(A, 'x/0 = 1').error.message, /Division by zero/);
  // A genuinely tiny leading coefficient is kept.
  assert.equal(solvePolynomial(A, '1e-20 x^2 + x - 1').degree, 2);
});

test('solveSystem keeps x and y on their own axes for "Show on graph"', () => {
  const lin = solveSystem(A, ['y = 2x + 1', 'x + y = 4']);
  assert.deepEqual(lin.unknowns, ['x', 'y']);
  assert.ok(close(lin.values[0], 1) && close(lin.values[1], 3));
  assert.equal(lin.renamed, undefined);
  assert.deepEqual(lin.graph, ['y = 2x + 1', 'y = -x + 4', '(1, 3)']);

  const non = solveSystem(A, ['y = x^2 - 1', 'x^2 + y^2 = 4']);
  assert.deepEqual(non.unknowns, ['x', 'y']);
  assert.equal(non.renamed, undefined);
  assert.equal(non.graph[0], 'y = x^2 - 1');
  assert.deepEqual(non.graph.slice(2), ['(-1.51748991355, 1.30277563773)', '(1.51748991355, 1.30277563773)']);

  // Only y and another letter: y stays vertical.
  const ay = solveSystem(A, ['y = 2a', 'a + y = 3']);
  assert.deepEqual(ay.unknowns, ['a', 'y']);
  assert.deepEqual(ay.renamed, { a: 'x', y: 'y' });
});

test('solveEquation: a range with only one end given', () => {
  const from = solveEquation(A, 'x^2 = 400', { from: '15' });
  assert.equal(from.error, undefined);
  assert.deepEqual(from.range, [15, 35]);
  assert.deepEqual(from.roots.map((z) => z.x), [20]);
  const to = solveEquation(A, 'x^2 = 400', { to: '-15' });
  assert.deepEqual(to.range, [-35, -15]);
  assert.deepEqual(solveEquation(A, 'x = 1', { from: '-3' }).range, [-3, 10]);
  assert.match(solveEquation(A, 'x = 1', { from: '5', to: '2' }).error.message, /empty/);
});

test('polynomial roots: sensitive and spread-out roots are shown as such (15a)', () => {
  const lines = (text) => {
    const r = solvePolynomial(A, text);
    return { r, cards: r.roots.map((z) => polynomialRootLines(z, r.variable)), note: polynomialNote(r) };
  };
  // Ordinary polynomials read as before.
  const cubic = lines('(x - 1)^3 (x + 2)');
  assert.deepEqual(cubic.cards.map((c) => c.main), ['x = −2', 'x = 1  (×3)']);
  assert.deepEqual(cubic.cards.map((c) => c.detail), ['residual 0', 'residual 0']);
  assert.doesNotMatch(cubic.note, /sensitive|Rounding/);
  assert.deepEqual(lines('x^3 - 2x - 5').cards.map((c) => c.main), ['x = 2.09455148154', 'x = −1.04727574077 + 1.13593988909i', 'x = −1.04727574077 − 1.13593988909i']);
  // Wilkinson's polynomial: from 3 on, each root to the figures its uncertainty allows.
  const w = lines(Array.from({ length: 20 }, (_, i) => `(x - ${i + 1})`).join(''));
  assert.equal(w.cards[0].main, 'x = 1');
  assert.equal(w.cards[14].main, 'x ≈ 15');
  assert.match(w.cards[14].detail, /^± 0\.\d+ · residual/);
  assert.match(w.note, /Roots marked ≈ are sensitive: rounding in the coefficients alone could move them by the ± shown/);
  // 13 roots 0.05 apart: every one is sensitive, and some may be real though shown complex.
  const close = lines(Array.from({ length: 13 }, (_, i) => `(x - ${(1 + 0.05 * i).toFixed(2)})`).join(''));
  assert.ok(close.cards.every((c) => c.sensitive && c.main.startsWith('x ≈ ')));
  assert.match(close.note, /These roots are sensitive.*Some of the complex ones may really be real\./);
  // (x − 0.1)⁴: one root, but the rounded coefficients spread it out, and the card says so.
  const tenth = lines('(x - 0.1)^4');
  assert.equal(tenth.cards.length, 1);
  assert.equal(tenth.cards[0].main, 'x = 0.1  (×4)');
  assert.match(tenth.cards[0].detail, /^or 4 roots within ± 0\.0000\d+ · residual/);
  assert.match(tenth.note, /Rounding in the coefficients splits a repeated root/);
});

test('rootDigits and complexText', () => {
  assert.equal(rootDigits(10, 4.5e-9), 11);
  assert.equal(rootDigits(1.27, 0.004), 4); // 1.270 ± 0.004
  assert.equal(rootDigits(0.02, 0.4), 1);
  assert.equal(rootDigits(5, 0), 12);
  assert.equal(rootDigits(5, 1e-20), 12);
  assert.equal(rootDigits(0, 0.1), 1);
  assert.equal(rootDigits(3, Infinity), 1);
  assert.equal(complexText(1.2714, 0.0214, 3, 1), '1.27 + 0.02i');
  assert.equal(complexText(0, -1), '−i');
  assert.equal(complexText(-2, 0), '−2');
});
