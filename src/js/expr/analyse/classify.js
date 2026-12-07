// Stages 3 and 4 of analyse (Phase 14a): classify and compile every row, then give
// friendlier errors for names that aren't defined (and every missing name, for sliders).
// Pure module – no DOM access. The kinds of result are listed at the top of model.js.
//
// Adds to the scope (see shared.js):
//   classify(ast, row)       one parsed row without lists -> its result
//   classifyRow(ast, row)    the same, expanding its lists first (a family, list or points)
//   defineRow(def), startRow(st)   a definition's or starting value's result
//   discreteIn(node, v)      does it use a discrete distribution of v?
// and exports classifyRows(scope) and explainMissing(scope), the two stages.
// Uses from other stages: makeCtx, lazyDerivative, resolveVariable, resolveFunction,
// varCache, fnCache (resolve.js); cobwebOf (sequences.js); listEnv, withWarnings, warningOf
// (expand.js); evaluate (api.js, for a polar or parametric row's domain).
import { ExprError } from '../errors.js';
import { isDyDx } from '../parser.js';
import { compile, referencedNames } from '../compile.js';
import { isConstantName, isFunctionName } from '../builtins.js';
import { DISCRETE_FUNCTIONS } from '../../numerics/distributions.js';
import { expandParts, MAX_CURVES } from '../lists.js';
import { newWorkAccount, withWork, workMessage } from '../work.js';
import {
  PLOT_VARS, errorOf, unary, binary, defaultDomain, explainUnknown,
} from './shared.js';

// Results whose numbers are worked out by analyse itself (curves are worked out as they
// are drawn, and say there when Σ/Π work runs out – Phase 12a).
const VALUE_KINDS = new Set(['value', 'point', 'points', 'list']);

// Kinds of graph a list can make a family of (Phase 9a), and those it can't yet.
const FAMILY_KINDS = new Set(['cartesian', 'cartesian-x', 'polar', 'parametric']);
const KIND_WORDS = {
  implicit: 'implicit curves', inequality: 'inequalities', slope: 'slope fields',
};

const STRICT = new Set(['<', '>']);
const FLIP = { '<': '>', '>': '<', '<=': '>=', '>=': '<=' };
const holds = (op, a, b) => (op === '<' ? a < b : op === '>' ? a > b : op === '<=' ? a <= b : a >= b);

function mentions(node, v) {
  return referencedNames(node).names.has(v);
}

function mentionsXY(node) {
  return mentions(node, 'x') || mentions(node, 'y');
}

function bothSides(v) {
  return (n, where) => {
    if (n === v) throw new ExprError(`Equations with ${v} on both sides aren't supported yet`, where.start, where.end);
  };
}

export function installClassify(scope) {
  const { defs, rows, results, angle } = scope;

  // A sequence's starting value, u(0) = 0.2 (Phase 9b).
  function startRow(st) {
    const i = st.index;
    if (st.error) {
      results[i] = { kind: 'error', error: { message: st.error, start: st.node.start, end: st.node.end } };
      return;
    }
    try {
      const info = scope.resolveFunction(st.name, st.node);
      results[i] = { kind: 'start', name: st.name, at: st.at, value: info.given.get(st.at) };
    } catch (e) {
      const cached = scope.fnCache.get(st.name);
      results[i] = { kind: 'error', error: cached && cached.error ? cached.error : errorOf(e) };
    }
  }

  // Resolve a definition row and record its result.
  function defineRow(def) {
    const i = def.index;
    if (def.duplicate) {
      results[i] = { kind: 'error', error: { message: `'${def.name}' is defined more than once`, start: def.node.start, end: def.node.end } };
      return;
    }
    try {
      if (def.kind === 'variable') {
        const value = scope.resolveVariable(def.name, null);
        if (value && typeof value === 'object') {
          results[i] = { kind: 'list', name: def.name, values: value.list };
        } else {
          const b = def.body;
          const slider = b.type === 'num' || (b.type === 'neg' && b.arg.type === 'num');
          results[i] = { kind: 'variable', name: def.name, value, slider };
        }
      } else {
        const fn = scope.resolveFunction(def.name, null);
        const r = { kind: 'function', name: def.name, params: def.params.map((p) => p.name) };
        if (fn.sequence) {
          results[i] = {
            kind: 'sequence', name: def.name, param: fn.param, f: unary(fn.call), lowest: fn.lowest, asSequence: true,
            cobweb: scope.cobwebOf(def, fn),
          };
          const w = scope.warningOf(i);
          if (w) results[i].warning = w;
          return;
        }
        if (fn.listy) {
          // f(x) = a·x with a list: a family of curves; otherwise just a definition.
          results[i] = def.params.length === 1 && def.params[0].name === 'x'
            ? familyOf(fn.members.map((m) => ({ type: 'eq', lhs: { type: 'sym', name: 'y' }, rhs: m })), fn.labels, rows[i], { type: 'eq' })
            : { ...r, listy: true };
          const w = scope.warningOf(i);
          if (w) results[i].warning = w;
          return;
        }
        if (def.params.length === 1 && def.params[0].name === 'x') {
          r.f = unary(fn.call);
          r.body = { type: 'apply', name: def.name, args: [{ type: 'sym', name: 'x' }] };
          r.derivative = scope.lazyDerivative(r.body);
          r.discrete = discreteIn(def.body, 'x');
        }
        // "Plot as sequence" (Q18): u(n) = 1/n drawn as points (n, u(n)) at whole numbers.
        if (def.params.length === 1 && rows[i].sequence) {
          r.f = r.f || unary(fn.call);
          r.asSequence = true;
        }
        results[i] = r;
      }
      const w = scope.warningOf(i);
      if (w) results[i].warning = w;
    } catch (e) {
      const cache = def.kind === 'variable' ? scope.varCache : scope.fnCache;
      const cached = cache.get(def.name);
      results[i] = { kind: 'error', error: cached && cached.error ? cached.error : errorOf(e) };
    }
  }

  function compileWith(node, slotName, unknown) {
    const ctx = scope.makeCtx({ slots: slotName ? { [slotName]: 0 } : {}, unknown });
    const fn = compile(node, ctx);
    return { fn, uses: ctx.used.has(slotName) };
  }

  // Compile an expression in x and y: (x, y) => number.
  function compileXY(node, what) {
    const ctx = scope.makeCtx({
      slots: { x: 0, y: 1 },
      unknown(n, where) {
        if (n === 'r' || n === 'θ' || n === 't') throw new ExprError(`${what} use x and y, not ${n}`, where.start, where.end);
      },
    });
    return binary(compile(node, ctx));
  }

  // Does y = f(x) involve a discrete distribution of x (binompdf(10, 0.3, x)…), directly
  // or through user functions? Such graphs are drawn as stems at whole numbers (Phase 7b).
  function discreteIn(node, v, seen = new Set()) {
    if (!node || typeof node !== 'object') return false;
    if (Array.isArray(node)) return node.some((n) => discreteIn(n, v, seen));
    if (node.type === 'call' && DISCRETE_FUNCTIONS.has(node.name)) {
      // Only the counting arguments: x in binompdf(n, p, x), a and b in binomcdf(n, p, a, b).
      const from = node.name.startsWith('binom') ? 2 : 1;
      if (node.args.slice(from).some((a) => mentions(a, v))) return true;
    }
    if (node.type === 'apply' && !seen.has(node.name)) {
      const def = defs.get(node.name);
      if (def && def.kind === 'function' && node.args.some((a) => mentions(a, v))) {
        seen.add(node.name);
        if (def.params.some((prm) => discreteIn(def.body, prm.name, seen))) return true;
      }
    }
    return Object.entries(node).some(([k, c]) => k !== 'type' && c && typeof c === 'object' && discreteIn(c, v, seen));
  }

  function classifyInequality(ast) {
    const { ops, items } = ast;
    if (!items.some(mentionsXY)) {
      throw new ExprError('An inequality to graph needs x or y in it, e.g. y < x^2', ast.start, ast.end);
    }
    // y < f(x) and x ≥ g(y): shade exactly between the curve and the edge of the graph.
    if (items.length === 2) {
      for (const v of ['y', 'x']) {
        const isV = (n) => n.type === 'sym' && n.name === v && !n.parens;
        let side = null;
        let op = ops[0];
        if (isV(items[0]) && !mentions(items[1], v)) side = items[1];
        else if (isV(items[1]) && !mentions(items[0], v)) {
          side = items[0];
          op = FLIP[op];
        }
        if (!side) continue;
        const other = v === 'y' ? 'x' : 'y';
        const { fn } = compileWith(side, other, (n, where) => {
          if (n === 'r' || n === 'θ' || n === 't') throw new ExprError(`Inequalities use x and y, not ${n}`, where.start, where.end);
        });
        return { kind: 'inequality', form: v, f: unary(fn), above: op === '>' || op === '>=', strict: STRICT.has(op) };
      }
    }
    // Anything else: test every comparison at each point of a grid.
    const fs = items.map((n) => compileXY(n, 'Inequalities'));
    const edges = [];
    for (let k = 0; k < ops.length; k++) {
      const a = fs[k];
      const b = fs[k + 1];
      edges.push({ F: (x, y) => a(x, y) - b(x, y), strict: STRICT.has(ops[k]) });
    }
    // Every comparison holds, except (optionally) number `skip`.
    const testExcept = (skip, x, y) => {
      let prev = fs[0](x, y);
      for (let k = 0; k < ops.length; k++) {
        const next = fs[k + 1](x, y);
        if (k !== skip && !holds(ops[k], prev, next)) return false;
        prev = next;
      }
      return true;
    };
    const test = (x, y) => testExcept(-1, x, y);
    return { kind: 'inequality', form: 'general', test, testExcept, edges };
  }

  function implicitOf(lhs, rhs) {
    const F = compileXY({ type: 'bin', op: '-', left: lhs, right: rhs, start: lhs.start, end: rhs.end }, 'Equations like this');
    return { kind: 'implicit', F };
  }

  // ---- rows with lists (Phase 9a) ------------------------------------------------------------
  // Expand the lists in a row: either one ordinary row, or one row per element.
  function classifyRow(ast, row) {
    const { listEnv } = scope;
    let ex;
    if (ast.type === 'ineq') {
      ex = expandParts(ast.items, listEnv);
      if (ex.members) return familyOf(ex.members.map((items) => ({ ...ast, items })), ex.labels, row, ast);
      return classify(ex.parts === ast.items ? ast : { ...ast, items: ex.parts }, row);
    }
    if (ast.type === 'eq') {
      if (ast.lhs.type === 'yprime' || isDyDx(ast.lhs)) {
        ex = expandParts([ast.rhs], listEnv);
        if (ex.members) return familyOf(ex.members.map(([rhs]) => ({ ...ast, rhs })), ex.labels, row, ast);
        return classify(ex.parts[0] === ast.rhs ? ast : { ...ast, rhs: ex.parts[0] }, row);
      }
      ex = expandParts([ast.lhs, ast.rhs], listEnv);
      if (ex.members) return familyOf(ex.members.map(([lhs, rhs]) => ({ ...ast, lhs, rhs })), ex.labels, row, ast);
      const [lhs, rhs] = ex.parts;
      return classify(lhs === ast.lhs && rhs === ast.rhs ? ast : { ...ast, lhs, rhs }, row);
    }
    ex = expandParts([ast.expr], listEnv);
    if (ex.members) return familyOf(ex.members.map(([expr]) => ({ type: 'expr', expr })), ex.labels, row, ast);
    return classify(ex.parts[0] === ast.expr ? ast : { type: 'expr', expr: ex.parts[0] }, row);
  }

  // One result for a row whose lists give several members (each an ordinary parsed row).
  function familyOf(members, labels, row, ast) {
    const n = members.length;
    const isExpr = ast.type === 'expr';
    if (!n) {
      // An empty list: nothing to draw (or the empty list itself).
      const mentionsPlot = isExpr && [...referencedNames(ast.expr).names].some((v) => PLOT_VARS.has(v));
      return isExpr && !mentionsPlot ? { kind: 'list', values: [] } : { kind: 'family', of: 'cartesian', members: [], labels: [], total: 0 };
    }
    const num = (m) => m.type === 'num';
    // Fast paths: lists of numbers and of points, up to 10,000 elements.
    if (isExpr && members.every((m) => num(m.expr))) return { kind: 'list', values: members.map((m) => m.expr.value) };
    if (isExpr && members.every((m) => m.expr.type === 'tuple' && m.expr.items.length === 2 && m.expr.items.every(num))) {
      return { kind: 'points', xs: members.map((m) => m.expr.items[0].value), ys: members.map((m) => m.expr.items[1].value) };
    }
    const first = classify(members[0], row);
    if (first.kind === 'value' || first.kind === 'point') {
      const all = members.map((m, k) => (k ? classify(m, row) : first));
      if (all.every((r) => r.kind === 'value')) return { kind: 'list', values: all.map((r) => r.value) };
      if (all.every((r) => r.kind === 'point')) return { kind: 'points', xs: all.map((r) => r.x), ys: all.map((r) => r.y) };
    }
    if (KIND_WORDS[first.kind]) {
      throw new ExprError(`Lists can't be used in ${KIND_WORDS[first.kind]} yet – only in y = …, x = …, r = …, parametric curves and points`, ast.start ?? -1, ast.end ?? -1);
    }
    const shown = Math.min(n, MAX_CURVES);
    const out = [];
    let of = null;
    for (let k = 0; k < shown; k++) {
      let r = k ? classify(members[k], row) : first;
      // y = [x, 2]: a number among curves is a horizontal line.
      if (r.kind === 'value' && isExpr) {
        const v = r.value;
        r = { kind: 'cartesian', f: () => v, body: { type: 'num', value: v }, derivative: () => null };
      }
      if (r.kind === 'function' && r.f) r = { ...r, kind: 'cartesian' };
      if (!FAMILY_KINDS.has(r.kind) || (of && r.kind !== of)) {
        throw new ExprError('Every element of the list must give the same kind of graph', ast.start ?? -1, ast.end ?? -1);
      }
      of = r.kind;
      out.push(r);
    }
    const result = { kind: 'family', of, members: out, labels: labels.slice(0, shown), total: n };
    if (out[0].domainError) result.domainError = out[0].domainError;
    if (n > shown) scope.listEnv.warn(`Showing the first ${MAX_CURVES} of ${n.toLocaleString('en')} curves`);
    return result;
  }

  function classify(ast, row) {
    if (ast.type === 'ineq') return classifyInequality(ast);
    if (ast.type === 'eq' && (ast.lhs.type === 'yprime' || isDyDx(ast.lhs))) {
      return { kind: 'slope', f: compileXY(ast.rhs, 'Slope fields') };
    }
    if (ast.type === 'eq') {
      let { lhs, rhs } = ast;
      // Allow "expr = y" as well as "y = expr".
      if (!(lhs.type === 'sym' && PLOT_VARS.has(lhs.name)) && rhs.type === 'sym' && ['x', 'y', 'r'].includes(rhs.name)) {
        [lhs, rhs] = [rhs, lhs];
      }
      if (lhs.type === 'sym' && !lhs.parens) {
        if ((lhs.name === 'y' && mentions(rhs, 'y')) || (lhs.name === 'x' && mentions(rhs, 'x'))) {
          return implicitOf(lhs, rhs);
        }
        if (lhs.name === 'y') {
          const { fn } = compileWith(rhs, 'x', bothSides('y'));
          return { kind: 'cartesian', f: unary(fn), body: rhs, derivative: scope.lazyDerivative(rhs), discrete: discreteIn(rhs, 'x') };
        }
        if (lhs.name === 'x') {
          const { fn } = compileWith(rhs, 'y', bothSides('x'));
          return { kind: 'cartesian-x', f: unary(fn) };
        }
        if (lhs.name === 'r') {
          const { fn } = compileWith(rhs, 'θ', (n, where) => {
            if (n === 'r') throw new ExprError("Equations with r on both sides aren't supported yet", where.start, where.end);
            if (n === 'x') throw new ExprError('Use θ (not x) in polar equations', where.start, where.end);
          });
          return { kind: 'polar', f: unary(fn), ...domainOf(row) };
        }
        if (lhs.name === 'θ' || lhs.name === 't') {
          throw new ExprError(`${lhs.name} can't be given a value`, lhs.start, lhs.end);
        }
      }
      if (lhs.type === 'apply' && lhs.primes) {
        throw new ExprError(`${lhs.name}${"'".repeat(lhs.primes)} is worked out from ${lhs.name} – define ${lhs.name}(x) instead`, lhs.start, lhs.end);
      }
      if (mentionsXY(lhs) || mentionsXY(rhs)) {
        if (mentions(lhs, 'r') || mentions(rhs, 'r') || mentions(lhs, 'θ') || mentions(rhs, 'θ')) {
          throw new ExprError('Polar equations need r alone on one side: r = …', lhs.start, rhs.end);
        }
        return implicitOf(lhs, rhs);
      }
      throw new ExprError("This kind of equation isn't supported. Try y = …, x = …, r = …, x^2 + y^2 = 4 or a(x) = …", lhs.start, rhs.end);
    }

    const expr = ast.expr;
    if (expr.type === 'tuple') {
      if (expr.items.length !== 2) {
        throw new ExprError('A point needs exactly two coordinates, e.g. (1, 2)', expr.start, expr.end);
      }
      const unknownT = (n, where) => {
        if (n === 'x' || n === 'y') throw new ExprError(`Use t (not ${n}) in parametric curves, e.g. (cos(t), sin(t))`, where.start, where.end);
      };
      const cx = compileWith(expr.items[0], 't', unknownT);
      const cy = compileWith(expr.items[1], 't', unknownT);
      if (cx.uses || cy.uses) {
        return { kind: 'parametric', fx: unary(cx.fn), fy: unary(cy.fn), ...domainOf(row) };
      }
      return { kind: 'point', x: cx.fn([0]), y: cy.fn([0]), expr };
    }

    const { fn, uses } = compileWith(expr, 'x', (n, where) => {
      if (n === 'y') throw new ExprError('To graph a function, write y = …', where.start, where.end);
    });
    if (uses) return { kind: 'cartesian', f: unary(fn), body: expr, derivative: scope.lazyDerivative(expr), discrete: discreteIn(expr, 'x') };
    return { kind: 'value', value: fn([0]) };
  }

  // A polar or parametric row's range of θ or t: its own start and end, or one turn.
  function domainOf(row) {
    const def = defaultDomain(angle);
    const out = { domain: { min: def.min, max: def.max } };
    for (const which of ['min', 'max']) {
      const text = (which === 'min' ? row.domainMin : row.domainMax) || '';
      if (!text.trim()) continue;
      const r = scope.evaluate(text);
      if (r.error) {
        out.domainError = { which, message: r.error.message };
        return out;
      }
      if (!Number.isFinite(r.value)) {
        out.domainError = { which, message: 'Must be a finite number' };
        return out;
      }
      out.domain[which] = r.value;
    }
    if (!(out.domain.max > out.domain.min)) {
      out.domainError = { which: 'max', message: 'The end must be greater than the start' };
    }
    return out;
  }

  Object.assign(scope, {
    classify, classifyRow, defineRow, startRow, discreteIn,
  });
}

// ---- 3. Classify and compile every row --------------------------------------------------------
export function classifyRows(scope) {
  const {
    parsed, results, rows, defsByIndex, startsByIndex,
  } = scope;
  parsed.forEach((p, i) => {
    if (results[i]) return;
    if (p.empty) { results[i] = { kind: 'empty' }; return; }
    if (p.error) { results[i] = { kind: 'error', error: p.error }; return; }
    // Each row is a round of Σ/Π work of its own (Phase 12a), which bounds what compiling it
    // can cost too (compile.js works out fixed sums once). Variables and starting values
    // have rounds of their own as well (resolveVariable, buildSequence).
    const acct = newWorkAccount();
    if (defsByIndex.has(i)) { withWork(acct, () => scope.defineRow(defsByIndex.get(i))); return; }
    if (startsByIndex.has(i)) { withWork(acct, () => scope.startRow(startsByIndex.get(i))); return; }
    try {
      results[i] = withWork(acct, () => scope.withWarnings(i, () => scope.classifyRow(p.ast, rows[i])));
      // "Plot as sequence" on y = f(x): points at whole x (Q18).
      if (rows[i].sequence && results[i].kind === 'cartesian') results[i].asSequence = true;
      const w = scope.warningOf(i);
      if (w && results[i].kind !== 'error') results[i].warning = results[i].warning || w;
      // Values worked out here say when the work ran out (curves say so as they are drawn).
      const work = VALUE_KINDS.has(results[i].kind) ? workMessage(acct, 'value') : '';
      if (work && !(results[i].warning || '').includes(work)) {
        results[i].warning = results[i].warning ? `${results[i].warning}. ${work}` : work;
      }
    } catch (e) {
      results[i] = { kind: 'error', error: errorOf(e) };
    }
  });
}

// ---- 4. Friendlier errors for undefined names, and every missing name for sliders ----------
export function explainMissing(scope) {
  const { results, rows, parsed, defs } = scope;
  const isKnownName = (n) => defs.has(n) || isConstantName(n) || isFunctionName(n) || PLOT_VARS.has(n) || n === 'Ans';
  results.forEach((r, i) => {
    if (r.kind !== 'error' || !r.error.missing) return;
    const explained = explainUnknown(r.error, rows[i].text || '');
    if (!explained.missing) {
      results[i] = { kind: 'error', error: explained };
      return;
    }
    const ast = parsed[i].ast;
    // Never offer a slider for a graph letter (x, y, r, θ, t) or Ans: "y = 1" would be a
    // graph, not a value.
    const offerable = (n) => !PLOT_VARS.has(n) && n !== 'Ans';
    const fromAst = ast ? missingNames(ast, isKnownName) : [];
    const missing = fromAst.length ? fromAst : explained.missing.filter(offerable);
    const error = { ...explained, missing };
    if (!missing.length) delete error.missing;
    results[i] = { kind: 'error', error };
  });
}

// Undefined names in a row, in order of appearance (definitions' own parameters excluded).
export function missingNames(ast, isKnownName) {
  let node = ast;
  const local = new Set();
  if (ast.type === 'eq') {
    if (ast.lhs.type === 'apply') ast.lhs.args.forEach((a) => a.type === 'sym' && local.add(a.name));
    if (ast.lhs.type === 'yprime' || isDyDx(ast.lhs)) node = ast.rhs;
    else node = { type: 'tuple', items: ast.lhs.type === 'sym' || ast.lhs.type === 'apply' ? [ast.rhs] : [ast.lhs, ast.rhs] };
  } else if (ast.type === 'ineq') {
    node = { type: 'tuple', items: ast.items };
  } else {
    node = ast.expr;
  }
  const refs = referencedNames(node);
  const out = [];
  for (const n of refs.names) if (!isKnownName(n) && !local.has(n)) out.push(n);
  return out.filter((n) => /^[A-Za-z](_\w+)?$/.test(n));
}
