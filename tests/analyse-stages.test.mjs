// Tests for the stages of analyse, each on its own (Phase 14a): collecting definitions,
// lazy resolution with loop detection, recursive sequences and cobwebs, lists and data
// columns with their warnings, classifying rows, the friendlier errors for undefined names,
// and the API helpers. The behaviour of analyse as a whole is tested elsewhere (expr,
// lists, sequences, solve … tests); these pin down each stage's contract.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analysisScope, parseRows } from '../src/js/expr/model.js';
import { collectDefinitions, checkDefinableName } from '../src/js/expr/analyse/definitions.js';
import {
  errorOf, loopMessage, explainUnknown, defaultDomain, unary, binary, hasNumericDerivative, at,
} from '../src/js/expr/analyse/shared.js';
import { missingNames } from '../src/js/expr/analyse/classify.js';
import {
  calcHint, dependencyKey, dependencies, unknownsOf, listUseError,
} from '../src/js/expr/analyse/api.js';
import { parse, parseExpression } from '../src/js/expr/parser.js';
import { ExprError } from '../src/js/expr/errors.js';

const rowsOf = (texts) => texts.map((text, i) => ({ id: i + 1, text }));
const defsOf = (texts) => collectDefinitions(parseRows(rowsOf(texts)));
const scopeOf = (texts, settings, data) => analysisScope(rowsOf(texts), settings, data);

// ---- shared ---------------------------------------------------------------------------------

test('shared: errors, loop messages, domains and frame wrappers', () => {
  const e = new ExprError('bad', 2, 5);
  e.missing = 'k';
  assert.deepEqual(errorOf(e), { message: 'bad', start: 2, end: 5, missing: ['k'] });
  assert.deepEqual(errorOf(new Error('boom')), { message: 'boom', start: -1, end: -1 });
  assert.deepEqual(errorOf('plain'), { message: 'plain', start: -1, end: -1 });
  assert.equal(loopMessage(['a']), "'a' is defined in terms of itself");
  assert.equal(loopMessage(['a', 'b']), "'a' and 'b' depend on each other");
  assert.equal(loopMessage(['a', 'b', 'c']), "'a', 'b' and 'c' depend on each other in a loop");
  assert.deepEqual(defaultDomain('deg'), { min: 0, max: 360, minText: '0', maxText: '360' });
  assert.equal(defaultDomain('rad').max, 2 * Math.PI);
  assert.equal(unary((f) => f[0] * 2)(4), 8);
  assert.equal(binary((f) => f[0] - f[1])(5, 2), 3);
  assert.deepEqual(at(null), [-1, -1]);
  assert.deepEqual(at({ start: 3, end: 7 }), [3, 7]);
  // derive.js falls back to a numerical derivative node where it has no rule.
  assert.equal(hasNumericDerivative({ type: 'bin', op: '+', left: { type: 'num', value: 1 }, right: { type: 'nderiv' } }), true);
  assert.equal(hasNumericDerivative(parseExpression('x^2')), false);
});

test('shared: explainUnknown rewords letters that run into a word', () => {
  const missing = (start, name) => ({ message: `'${name}' is not defined`, start, end: start + 1, missing: [name] });
  assert.deepEqual(explainUnknown(missing(0, 'a'), 'abc(2)'), { message: "Unknown function 'abc'", start: 0, end: 3 });
  assert.match(explainUnknown(missing(0, 'k'), 'kgm + 1').message, /'kgm' means k·g·m/);
  // Two letters aren't reworded (ab is a·b, which is usual), nor an error with no position.
  assert.equal(explainUnknown(missing(0, 'a'), 'ab').message, "'a' is not defined");
  const none = { message: 'x', start: -1, end: -1, missing: ['q'] };
  assert.equal(explainUnknown(none, 'q'), none);
});

// ---- 1. definitions ------------------------------------------------------------------------

test('definitions: variables, functions and the rows they come from', () => {
  const { defs, defsByIndex, nameErrors } = defsOf(['a = 2', 'f(x, k) = k x', 'y = a x', '', 'b = a + 1']);
  assert.deepEqual([...defs.keys()], ['a', 'f', 'b']);
  assert.equal(defs.get('a').kind, 'variable');
  assert.equal(defs.get('f').kind, 'function');
  assert.deepEqual(defs.get('f').params.map((p) => p.name), ['x', 'k']);
  assert.deepEqual([...defsByIndex.keys()], [0, 1, 4]);
  assert.equal(nameErrors.size, 0);
});

test('definitions: duplicates are marked on every copy, the first listing the others', () => {
  const { defs, defsByIndex } = defsOf(['a = 1', 'a = 2', 'a = 3']);
  const first = defs.get('a');
  assert.equal(first.duplicate, true);
  assert.equal(first.index, 0);
  assert.deepEqual(first.others.map((d) => d.index), [1, 2]);
  assert.ok([...defsByIndex.values()].every((d) => d.duplicate));
});

test('definitions: names that cannot be defined are errors, not definitions', () => {
  const { defs, nameErrors } = defsOf(['pi = 3', 'Ans = 1', "f'(x) = 2", 'g(x, x) = 1', 'h(2x) = 1']);
  assert.equal(defs.size, 0);
  assert.match(nameErrors.get(0).message, /is a built-in constant/);
  assert.match(nameErrors.get(1).message, /'Ans' can't be redefined/);
  assert.match(nameErrors.get(2).message, /f' is worked out from f/);
  assert.match(nameErrors.get(3).message, /Parameter 'x' is repeated/);
  assert.match(nameErrors.get(4).message, /parameters must be single letters/);
  const ok = parse('k(t) = t', { graph: true }).lhs;
  assert.equal(checkDefinableName({ kind: 'function', name: 'k', node: ok, params: ok.args }), null);
});

test('definitions: starting values link to a rule that refers to itself', () => {
  const linked = defsOf(['u(n) = 2u(n - 1)', 'u(0) = 1', 'u(1) = 3']);
  assert.deepEqual(linked.defs.get('u').sequence.starts.map((s) => s.at), [0, 1]);
  assert.deepEqual([...linked.startsByIndex.keys()], [1, 2]);

  const err = (texts, row) => defsOf(texts).startsByIndex.get(row).error;
  assert.match(err(['v(0) = 1'], 0), /needs a rule such as v\(n\) = 2v\(n - 1\)/);
  assert.match(err(['w(n) = n^2', 'w(0) = 1'], 1), /only works for a sequence that refers to itself/);
  assert.match(err(['u(n) = u(n - 1) + 1', 'u(0) = 1', 'u(0) = 2'], 1), /u\(0\) is given more than once/);
  assert.match(err(['u(n) = u(n - 1)', 'u(0.5) = 1'], 1), /whole number n ≥ 0/);
  assert.match(err(['u(n) = u(n - 1)', 'u(0, 1) = 1'], 1), /sequences of one variable/);
  assert.equal(defsOf(['u(n) = u(n - 1) + 1', 'u(0) = 1', 'u(0) = 2']).defs.get('u').sequence.starts.length, 0);
});

// ---- 2. resolution -------------------------------------------------------------------------

test('resolution is lazy and remembers values and errors', () => {
  const s = scopeOf(['a = 2', 'b = a + 1', 'c = q']);
  assert.equal(s.varCache.size, 0, 'nothing is resolved before it is used');
  assert.equal(s.resolveVariable('b', null), 3);
  assert.deepEqual([...s.varCache.keys()].sort(), ['a', 'b']);
  assert.throws(() => s.resolveVariable('c', null), /'c' has an error – fix its definition first/);
  assert.match(s.varCache.get('c').error.message, /'q'/);
  assert.equal(s.resolveVariable('zz', null), undefined);
});

test('resolution: loops are reported to rows inside them, others are told what to fix', () => {
  const s = scopeOf(['a = b + 1', 'b = c', 'c = a', 'd = a']);
  // Asked for from outside the loop, a is just an error; its row shows the loop, cached.
  assert.throws(() => s.resolveVariable('a', null), /'a' has an error/);
  for (const n of ['a', 'b', 'c']) assert.equal(s.varCache.get(n).error.message, "'a', 'b' and 'c' depend on each other in a loop");
  assert.throws(() => s.resolveVariable('d', null), /'d' has an error/);
  assert.equal(s.varCache.get('d').error.message, "'a' has an error – fix its definition first");
  const self = scopeOf(['k = k + 1']);
  assert.throws(() => self.resolveVariable('k', null), /has an error/);
  assert.equal(self.varCache.get('k').error.message, "'k' is defined in terms of itself");
});

test('resolution: functions, list functions, derivatives and duplicates', () => {
  const s = scopeOf(['f(x) = x^2', 'g(x) = [1, 2]x', 'h(x, y) = x + y', 'w = 1', 'w = 2']);
  const f = s.resolveFunction('f', null);
  assert.equal(f.arity, 1);
  assert.equal(f.call([3]), 9);
  assert.equal(s.resolveFunction('g', null).listy, true);
  assert.equal(s.functionInfo('nope'), undefined);
  assert.equal(s.resolveFunctionDerivative('f', 1, null).call([3]), 6);
  assert.equal(s.resolveFunctionDerivative('f', 2, null).call([3]), 2);
  assert.throws(() => s.resolveFunctionDerivative('h', 1, null), /h' needs a function of one variable/);
  assert.throws(() => s.resolveVariable('w', null), /'w' is defined more than once/);
  assert.deepEqual(s.deriveEnv.func('f').params, ['x']);
  assert.equal(s.deriveEnv.func('g'), undefined, 'a function giving a list has no symbolic body');
  const d = s.lazyDerivative(parseExpression('f(x) + 3x'))();
  assert.equal(d.f(2), 7);
  assert.equal(d.numeric, false);
});

test('resolution: compile contexts see definitions, extra values and hints', () => {
  const s = scopeOf(['a = 5', 'L = [1, 2]']);
  const ctx = s.makeCtx({ extraVars: { Ans: 7 } });
  assert.equal(ctx.variable('a', null), 5);
  assert.equal(ctx.variable('Ans', null), 7);
  assert.throws(() => ctx.variable('L', null), /'L' is a list – this needs a single number/);
  assert.throws(() => ctx.unknown('θ', { start: 0, end: 1 }), /θ is used in polar graphs/);
  assert.deepEqual(s.listValues('L'), [1, 2]);
  assert.equal(s.listValues('a'), undefined);
});

// ---- recursive sequences --------------------------------------------------------------------

test('sequences: terms are worked out in order, and cobwebs for first-order rules', () => {
  const s = scopeOf(['u(n) = 2u(n - 1)(1 - u(n - 1))', 'u(0) = 0.2']);
  const def = s.defs.get('u');
  const info = s.buildSequence(def);
  assert.equal(info.sequence, true);
  assert.equal(info.lowest, 0);
  assert.equal(info.call([0]), 0.2);
  assert.ok(Math.abs(info.call([1]) - 0.32) < 1e-15);
  assert.ok(Number.isNaN(info.call([-1])));
  assert.ok(Number.isNaN(info.call([1.5])));
  const web = s.cobwebOf(def, info);
  assert.equal(web.u0, 0.2);
  assert.equal(web.g(0.5), 0.5);

  // A rule using n itself, or u(n − 2), has no cobweb.
  const t = scopeOf(['v(n) = v(n - 1) + n', 'v(0) = 0']);
  assert.equal(t.cobwebOf(t.defs.get('v'), t.buildSequence(t.defs.get('v'))), null);
  const fib = scopeOf(['F(n) = F(n - 1) + F(n - 2)', 'F(0) = 0', 'F(1) = 1']);
  const fi = fib.buildSequence(fib.defs.get('F'));
  assert.equal(fi.call([30]), 832040);
  assert.equal(fib.cobwebOf(fib.defs.get('F'), fi), null);
});

test('sequences: starting values must be numbers that don’t use the sequence', () => {
  const s = scopeOf(['u(n) = u(n - 1) + 1', 'u(0) = u(1)']);
  assert.throws(() => s.buildSequence(s.defs.get('u')), /A starting value can't use u itself/);
  const t = scopeOf(['u(n) = u(n - 1) + 1', 'u(0) = x']);
  assert.throws(() => t.buildSequence(t.defs.get('u')), /A starting value is a number: it can't depend on x/);
});

// ---- lists ----------------------------------------------------------------------------------

test('lists: warnings go to the row being worked on', () => {
  const s = scopeOf(['L = [1, 2, 3]', 'M = [1, 2]']);
  s.warnRow(1, 'first');
  s.warnRow(1, 'second');
  s.warnRow(1, 'first');
  s.warnRow(null, 'nowhere');
  s.warnRow(2, '');
  assert.equal(s.warningOf(1), 'first. second');
  assert.equal(s.warningOf(2), undefined);
  // Expanding L + M (lengths 3 and 2) warns the row given to withWarnings, and only it.
  const ex = s.withWarnings(5, () => s.expandNode(parseExpression('L + M')));
  assert.equal(ex.list.length, 2);
  assert.match(s.warningOf(5), /different lengths/);
  s.expandNode(parseExpression('L + M'));
  assert.equal(s.warningOf(0), undefined, 'outside withWarnings no row is warned');
});

test('lists: data-set columns, with errors that say what to write', () => {
  const sets = [{ id: 1, points: [{ x: 1, y: 2 }, { x: 3, y: 4 }], cols: null }, { id: 4, points: [{ x: 5, y: 6 }] }];
  const s = scopeOf([], {}, { sets });
  const node = { start: 0, end: 3 };
  assert.deepEqual(s.dataColumn('D_1', 'x', node), [1, 3]);
  assert.deepEqual(s.dataColumn('D_4', 'y', node), [6]);
  assert.throws(() => s.dataColumn('D', 'x', node), /There are 2 data sets, so say which: D_1.x, D_4.x/);
  assert.throws(() => s.dataColumn('D_2', 'x', node), /There's no data set D_2 \(there are D_1, D_4\)/);
  assert.throws(() => s.dataColumn('E_1', 'x', node), /Data sets are numbered/);
  const none = scopeOf([], {}, () => ({ sets: [] }));
  assert.throws(() => none.dataColumn('D', 'x', node), /There are no data sets yet/);
  assert.throws(() => none.dataColumn('D_1', 'x', node), /add one in the Data tab/);
});

// ---- 3. classifying rows -------------------------------------------------------------------

test('classify: each kind of row without lists', () => {
  const s = scopeOf([]);
  const kind = (text) => s.classify(parse(text, { graph: true }), { text }).kind;
  assert.equal(kind('y = x^2'), 'cartesian');
  assert.equal(kind('x^2 = y'), 'cartesian');
  assert.equal(kind('x = sin(y)'), 'cartesian-x');
  assert.equal(kind('r = 2θ'), 'polar');
  assert.equal(kind('(cos(t), sin(t))'), 'parametric');
  assert.equal(kind('(1, 2)'), 'point');
  assert.equal(kind('x^2 + y^2 = 4'), 'implicit');
  assert.equal(kind('y = y^2 + x'), 'implicit');
  assert.equal(kind('y < x'), 'inequality');
  assert.equal(kind("y' = x y"), 'slope');
  assert.equal(kind('2 + 3'), 'value');
  assert.throws(() => kind('r = r + 1'), /r on both sides/);
  assert.throws(() => kind('θ = 1'), /θ can't be given a value/);
  assert.throws(() => kind('(1, 2, 3)'), /exactly two coordinates/);
  assert.throws(() => kind('2 = 3'), /This kind of equation isn't supported/);
});

test('classify: inequalities shade a side, or test a grid', () => {
  const s = scopeOf([]);
  const c = (text) => s.classify(parse(text, { graph: true }), { text });
  const below = c('y < x^2');
  assert.deepEqual([below.form, below.above, below.strict], ['y', false, true]);
  assert.equal(below.f(3), 9);
  const flipped = c('x^2 <= y');
  assert.deepEqual([flipped.form, flipped.above, flipped.strict], ['y', true, false]);
  const right = c('x >= y + 1');
  assert.deepEqual([right.form, right.above], ['x', true]);
  const chain = c('0 < x + y < 1');
  assert.equal(chain.form, 'general');
  assert.equal(chain.test(0.2, 0.3), true);
  assert.equal(chain.test(1, 1), false);
  assert.equal(chain.testExcept(1, 1, 1), true, 'only x + y < 1 fails there');
  assert.equal(chain.edges.length, 2);
  assert.throws(() => c('1 < 2'), /needs x or y in it/);
});

test('classify: rows with lists become lists, points or families', () => {
  const s = scopeOf(['L = [1, 2, 3]']);
  const c = (text) => s.withWarnings(9, () => s.classifyRow(parse(text, { graph: true }), { text }));
  assert.deepEqual(c('L^2'), { kind: 'list', values: [1, 4, 9] });
  assert.deepEqual(c('(L, 2L)'), { kind: 'points', xs: [1, 2, 3], ys: [2, 4, 6] });
  const fam = c('y = L x');
  assert.equal(fam.kind, 'family');
  assert.equal(fam.of, 'cartesian');
  assert.deepEqual(fam.labels, ['L = 1', 'L = 2', 'L = 3']);
  assert.equal(fam.members[1].f(5), 10);
  assert.throws(() => c('x^2 + y^2 = L'), /Lists can't be used in implicit curves yet/);
  const many = c('y = [1...60] x');
  assert.equal(many.members.length, 50);
  assert.equal(many.total, 60);
  assert.match(s.warningOf(9), /Showing the first 50 of 60 curves/);
});

test('classify: polar and parametric domains are worked out with the definitions', () => {
  const s = scopeOf(['a = 3']);
  const c = (row) => s.classify(parse(row.text, { graph: true }), row);
  assert.deepEqual(c({ text: 'r = θ', domainMin: '1', domainMax: 'a' }).domain, { min: 1, max: 3 });
  assert.deepEqual(c({ text: 'r = θ', domainMin: 'a', domainMax: '1' }).domainError, { which: 'max', message: 'The end must be greater than the start' });
  assert.match(c({ text: 'r = θ', domainMax: 'q' }).domainError.message, /'q'/);
  assert.deepEqual(c({ text: 'r = θ', domainMax: '1/0' }).domainError, { which: 'max', message: 'Must be a finite number' });
  const deg = analysisScope(rowsOf([]), { angle: 'deg' });
  assert.deepEqual(deg.classify(parse('r = 1', { graph: true }), { text: 'r = 1' }).domain, { min: 0, max: 360 });
});

test('classify: discrete distributions are spotted through user functions', () => {
  const s = scopeOf(['p(k) = binompdf(10, 0.3, k)']);
  assert.equal(s.discreteIn(parseExpression('p(x)'), 'x'), true);
  assert.equal(s.discreteIn(parseExpression('binompdf(x, 0.3, 2)'), 'x'), false, 'only the counting argument counts');
  assert.equal(s.discreteIn(parseExpression('normpdf(x, 0, 1)'), 'x'), false);
});

// ---- 4. missing names -------------------------------------------------------------------------

test('missing names: in order, without parameters, graph letters or long names', () => {
  const known = (n) => ['x', 'y', 'sin', 'a'].includes(n);
  const names = (text) => missingNames(parse(text, { graph: true }), known);
  assert.deepEqual(names('y = k x + m + a'), ['k', 'm']);
  assert.deepEqual(names('f(x, q) = q + w'), ['w']);
  assert.deepEqual(names("y' = c y"), ['c']);
  assert.deepEqual(names('y < b x'), ['b']);
  assert.deepEqual(names('(p, s)'), ['p', 's']);
});

// ---- the API ----------------------------------------------------------------------------------

test('api: dependency keys, dependencies and unknowns from the definitions alone', () => {
  const texts = ['a = b + 1', 'b = 2', 'c = 5', 'f(x) = a x', 'f(x) = 2'];
  const rows = rowsOf(texts);
  const { defs } = collectDefinitions(parseRows(rows));
  const key = (t) => dependencyKey(defs, rows, 'rad', t);
  assert.equal(key('a + 1'), 'rad|a = b + 1\u0000b = 2');
  assert.equal(key('c'), 'rad|c = 5');
  assert.equal(key('f(1)'), 'rad|a = b + 1\u0000b = 2\u0000f(x) = a x\u0001f(x) = 2', 'both definitions of a duplicate count');
  assert.equal(key('2 +'), 'rad|');
  assert.deepEqual([...dependencies(defs, 'a')], ['b']);
  assert.deepEqual([...dependencies(defs, 'f')].sort(), ['a', 'b']);
  assert.equal(dependencies(defs, 'zz'), null);
  assert.deepEqual(unknownsOf(defs, parseExpression('a + k + sin(m) + g(2) + pi')), ['k', 'm', 'g']);
  assert.equal(listUseError(defs, parseExpression('a + 1')), null);
  assert.match(listUseError(defs, parseExpression('mean(Q) + 1')).message, /Q/);
  assert.match(listUseError(defs, parseExpression('Z[2]')).message, /Z/);
});

test('api: Calc hints point to the Graph tab', () => {
  assert.match(calcHint({ message: "'=' isn't allowed here" }, 'a = 3').message, /can't define a\. Add the row a = 3 in the Graph tab/);
  assert.match(calcHint({ message: "'=' isn't allowed here" }, 'f(x) = 3').message, /can't define the function f/);
  assert.match(calcHint({ message: 'x has no value here' }, 'x + 1').message, /x has no value in Calc/);
  assert.match(calcHint({ message: "'k' is not defined", missing: ['k'] }, 'k').message, /define it in the Graph tab first, e.g. k = 3/);
  const other = { message: 'Something else' };
  assert.equal(calcHint(other, '1 +'), other);
});

test('api: evaluate collects its own warnings, and the scope is shared by every stage', () => {
  const s = scopeOf(['L = [1, 2, 3]', 'M = [1, 2]']);
  const r = s.evaluate('L + M', undefined, { allowList: true });
  assert.deepEqual(r.list, [2, 4]);
  assert.match(r.warning, /different lengths/);
  assert.match(s.evaluate('L').error.message, /a single number is needed/);
  for (const fn of ['expandNode', 'resolveVariable', 'buildSequence', 'evaluate', 'classify', 'defineRow']) {
    assert.equal(typeof s[fn], 'function', fn);
  }
});
