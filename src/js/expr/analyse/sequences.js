// Recursive sequences for analyse (Phase 9b, split out in Phase 14a). Pure module – no DOM
// access.
//
// u(n) = … referring to u(n − 1) (or any earlier term), with starting values: the terms
// are worked out in order and remembered, so u(n) for n up to MAX_SEQUENCE_N is quick.
// A term that needs one not yet worked out (u(n + 1)) is undefined.
//
// Adds to the scope (see shared.js):
//   buildSequence(def)     { arity: 1, call, sequence: true, lowest, param, rule, given }
//   cobwebOf(def, info)    { g, u0, start, gAst } for u(n) = g(u(n − 1)), or null
// Uses from other stages: makeCtx (resolve.js), expandNode, withWarnings, warnRow (expand.js).
import { ExprError } from '../errors.js';
import { compile, referencedNames } from '../compile.js';
import {
  newWorkAccount, withWork, workExceeded, workMessage,
} from '../work.js';
import {
  PLOT_VARS, MAX_SEQUENCE_N, unary, at,
} from './shared.js';

export function installSequences(scope) {
  function buildSequence(def) {
    const name = def.name;
    const param = def.params[0].name;
    if (def.params[0].type !== 'sym') throw new ExprError('Sequences have one variable, such as u(n)', ...at(def.node));
    const startCtx = scope.makeCtx({
      unknown(n, where) {
        if (PLOT_VARS.has(n)) throw new ExprError(`A starting value is a number: it can't depend on ${n}`, where.start, where.end);
      },
    });
    const given = new Map();
    for (const st of def.sequence.starts) {
      if (referencedNames(st.body).calls.has(name)) {
        throw new ExprError(`A starting value can't use ${name} itself`, st.body.start, st.body.end);
      }
      const ex = scope.withWarnings(st.index, () => scope.expandNode(st.body));
      if (ex.list) throw new ExprError('A starting value is a single number, not a list', st.body.start, st.body.end);
      const acct = newWorkAccount();
      given.set(st.at, withWork(acct, () => compile(ex.node, startCtx)([])));
      scope.warnRow(st.index, workMessage(acct, 'value'));
    }
    const lowest = Math.min(...given.keys());
    const memo = []; // memo[k - lowest]
    let done = lowest - 1; // terms worked out so far: lowest … done
    let working = false;
    function term(m) {
      if (!Number.isInteger(m) || m < lowest || m > MAX_SEQUENCE_N) return NaN;
      if (m <= done) return memo[m - lowest];
      if (working) return NaN; // needs a term after the one being worked out
      working = true;
      try {
        for (let k = done + 1; k <= m; k++) {
          const v = given.has(k) ? given.get(k) : body([k]);
          // A term worked out after the round's Σ/Π budget ran out is NaN for that reason
          // only: it isn't remembered, so a later round works it out again (Phase 12a).
          if (workExceeded()) return NaN;
          memo[k - lowest] = v;
          done = k;
        }
      } finally {
        working = false;
      }
      return memo[m - lowest];
    }
    const self = { arity: 1, call: (args) => term(args[0]) };
    const ex = scope.withWarnings(def.index, () => scope.expandNode(def.body, [param]));
    if (ex.list) throw new ExprError('A sequence’s rule must give a single number, not a list', ...at(def.node));
    const body = compile(ex.node, scope.makeCtx({
      slots: { [param]: 0 },
      self: { name, fn: self },
      unknown(n, where) {
        if (n === 'r' || n === 'θ' || n === 't') {
          throw new ExprError(`${n} is kept for ${n === 't' ? 'parametric curves' : 'polar graphs'}, so use another letter here, such as a (with a = 3)`, where.start, where.end);
        }
        if (PLOT_VARS.has(n) && n !== param) {
          throw new ExprError(`'${n}' isn't the variable of ${name}. Write the rule in terms of ${param}`, where.start, where.end);
        }
      },
    }));
    return {
      ...self, sequence: true, lowest, param, rule: ex.node, given,
    };
  }

  // u(n) = g(u(n − 1)) with one starting value and nothing else in n: g as a function of
  // x, for a cobweb diagram (Phase 9b). Null otherwise.
  function cobwebOf(def, info) {
    if (info.given.size !== 1) return null;
    const { name } = def;
    const param = info.param;
    let ok = true;
    const isPrev = (a) => a.type === 'bin' && a.op === '-' && a.left.type === 'sym' && a.left.name === param
      && a.right.type === 'num' && a.right.value === 1;
    function swap(node) {
      if (!node || typeof node !== 'object') return node;
      if (Array.isArray(node)) return node.map(swap);
      if (node.type === 'apply' && node.name === name) {
        if (node.args.length !== 1 || !isPrev(node.args[0])) ok = false;
        return { type: 'sym', name: 'x', start: node.start, end: node.end };
      }
      if (node.type === 'sym' && node.name === param) ok = false;
      const out = {};
      for (const [k, v] of Object.entries(node)) out[k] = v && typeof v === 'object' ? swap(v) : v;
      return out;
    }
    const g = swap(info.rule);
    if (!ok) return null;
    try {
      const fn = compile(g, scope.makeCtx({ slots: { x: 0 } }));
      return { g: unary(fn), u0: [...info.given.values()][0], start: info.lowest, gAst: g };
    } catch {
      return null;
    }
  }

  Object.assign(scope, { buildSequence, cobwebOf });
}
