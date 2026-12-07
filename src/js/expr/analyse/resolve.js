// Stage 2 of analyse (Phase 14a): definitions are resolved lazily, on first use, into
// values (a = …) and compiled functions (f(x) = …), with loop detection and errors cached
// per name. Pure module – no DOM access.
//
// Adds to the scope (see shared.js):
//   varCache, fnCache, derivCache       name -> { value } | { error, loop, loopError }
//   resolveVariable(name, node)         a number, or { list } for a list variable (9a)
//   listValues(name)                    a list variable's elements, or undefined
//   resolveFunction(name, node)         { arity, call, ast } | { arity, listy, … } | a sequence
//   functionInfo(name)                  the same, or undefined on any error (for lists)
//   resolveFunctionDerivative(name, order, node)   f'(x) …
//   makeCtx(options)                    a compile context that sees the definitions
//   deriveEnv                           user functions for symbolic differentiation
//   lazyDerivative(ast, v)              () => { f, text, numeric, ast } | null, worked out once
// Uses from other stages: expandNode, withWarnings, warnRow (expand.js), buildSequence
// (sequences.js).
import { ExprError } from '../errors.js';
import { compile, referencedNames } from '../compile.js';
import { derive } from '../derive.js';
import { toText } from '../print.js';
import { newWorkAccount, withWork, workMessage } from '../work.js';
import {
  PLOT_VARS, HINTS, MAX_DERIVATIVE_TEXT, errorOf, unary, at, loopMessage, hasNumericDerivative,
} from './shared.js';

export function installResolver(scope) {
  const { defs, angle } = scope;
  const varCache = new Map();
  const fnCache = new Map();
  const derivCache = new Map();
  const stack = []; // names being resolved, for loop detection

  function dependencyError(name, node) {
    return new ExprError(`'${name}' has an error – fix its definition first`, ...at(node));
  }

  function loopError(name, node) {
    const names = [...new Set(stack.slice(stack.indexOf(name)))].sort();
    const e = new ExprError(loopMessage(names), ...at(node));
    e.loop = names;
    return e;
  }

  // Resolve a definition with loop detection and caching of errors.
  function resolve(cache, name, node, build) {
    if (cache.has(name)) {
      const c = cache.get(name);
      if (c.error) throw c.loop && c.loop.includes(stack[stack.length - 1]) ? c.loopError : dependencyError(name, node);
      return c.value;
    }
    if (stack.includes(name)) throw loopError(name, node);
    stack.push(name);
    try {
      const value = build();
      cache.set(name, { value });
      return value;
    } catch (e) {
      const inLoop = !!e.loop && e.loop.includes(name);
      cache.set(name, { error: errorOf(e), loop: inLoop ? e.loop : null, loopError: inLoop ? e : null });
      // Pass a loop error on only to callers inside the same loop; anything outside it
      // is told which definition to fix.
      const caller = stack[stack.length - 2];
      throw inLoop && e.loop.includes(caller) ? e : dependencyError(name, node);
    } finally {
      stack.pop();
    }
  }

  function definition(name, kind, node) {
    const def = defs.get(name);
    if (!def || def.kind !== kind) return undefined;
    if (def.duplicate) throw new ExprError(`'${name}' is defined more than once`, ...at(node));
    return def;
  }

  // A variable's value: a number, or { list: [numbers] } for a list variable (Phase 9a).
  function resolveVariable(name, node) {
    const def = definition(name, 'variable', node);
    if (!def) return undefined;
    return resolve(varCache, name, node, () => {
      const ctx = makeCtx({
        unknown(n, where) {
          if (PLOT_VARS.has(n)) {
            // "R = cos(θ)", "Y = 2x": a capital where the graph letter was meant
            const lower = name.toLowerCase();
            const partner = { r: 'θ', y: 'x', x: 'y' }[lower];
            if (name !== lower && partner === n) {
              const kind = { r: 'polar graph', y: 'graph', x: 'graph' }[lower] || 'graph';
              throw new ExprError(`For a ${kind}, use a lowercase ${lower}: ${lower} = …`, def.node.start, def.node.end);
            }
            throw new ExprError(`'${name}' can't depend on ${n}. To make a function, write ${name}(${n}) = …`, where.start, where.end);
          }
        },
      });
      // A round of Σ/Π work of its own (Phase 12a), so the value doesn't depend on which row
      // needed it first; running out leaves it undefined, with a warning on its row.
      const acct = newWorkAccount();
      const value = withWork(acct, () => {
        const ex = scope.withWarnings(def.index, () => scope.expandNode(def.body));
        if (ex.list) {
          return { list: ex.list.map((item) => (item.type === 'num' ? item.value : compile(item, ctx)([]))) };
        }
        return compile(ex.node, ctx)([]);
      });
      scope.warnRow(def.index, workMessage(acct, 'value'));
      return value;
    });
  }

  // The elements of a list variable, or undefined (not a list, not defined, or an error –
  // which is reported where the name is compiled).
  function listValues(name) {
    try {
      const v = resolveVariable(name, null);
      return v && typeof v === 'object' ? v.list : undefined;
    } catch {
      return undefined;
    }
  }

  // { arity, call, ast } for a function giving a number (ast: its body with any lists used
  // up), or { arity, listy: true, params, body } for one giving a list, which is inlined
  // where it is used (Phase 9a).
  function resolveFunction(name, node) {
    const def = definition(name, 'function', node);
    if (!def) return undefined;
    if (def.sequence) return resolve(fnCache, name, node, () => scope.buildSequence(def));
    if (def.params.length === 1 && referencedNames(def.body).calls.has(name) && !stack.includes(name)) {
      // u(n) = 2u(n − 1) with no starting value yet.
      return resolve(fnCache, name, node, () => {
        throw new ExprError(`${name} refers to itself, so it needs a starting value too, such as ${name}(0) = 1`, ...at(def.node));
      });
    }
    return resolve(fnCache, name, node, () => {
      const slots = {};
      def.params.forEach((p, k) => { slots[p.name] = k; });
      const params = def.params.map((p) => p.name);
      const ex = scope.withWarnings(def.index, () => scope.expandNode(def.body, params));
      if (ex.list) return { arity: params.length, listy: true, params, body: def.body, members: ex.list, labels: ex.labels };
      const body = compile(ex.node, makeCtx({
        slots,
        unknown(n, where) {
          // f(x) = x + y: a graph letter that isn't a parameter has no value here.
          if (PLOT_VARS.has(n)) {
            const names = [...def.params.map((p) => p.name), n].join(', ');
            throw new ExprError(`'${n}' isn't a parameter of ${name}. To use it, write ${name}(${names}) = …`, where.start, where.end);
          }
        },
      }));
      return { arity: def.params.length, call: (args) => body(args), ast: ex.node };
    });
  }

  // For lists.js: a user function, or undefined.
  function functionInfo(name) {
    try {
      return resolveFunction(name, null);
    } catch {
      return undefined;
    }
  }

  // User functions as { params, body } for symbolic differentiation (inlining).
  const deriveEnv = {
    angle,
    func(name) {
      const def = defs.get(name);
      if (!def || def.kind !== 'function' || def.duplicate) return undefined;
      // The body with any lists used up (mean(L), L[2]); none for a function giving a list.
      const info = functionInfo(name);
      if (info && (info.listy || info.sequence)) return undefined;
      return { params: def.params.map((p) => p.name), body: info && info.ast ? info.ast : def.body };
    },
  };

  // f'(x), f''(x) …: the derivative AST of a one-parameter function, compiled.
  function resolveFunctionDerivative(name, order, node) {
    const base = resolveFunction(name, node); // reports errors in the definition itself
    if (!base) return undefined;
    const def = defs.get(name);
    if (def.params.length !== 1) {
      throw new ExprError(`${name}${"'".repeat(order)} needs a function of one variable`, ...at(node));
    }
    const key = `${name}:${order}`;
    if (derivCache.has(key)) return derivCache.get(key);
    const param = def.params[0].name;
    let ast = def.body;
    for (let k = 0; k < order; k++) ast = derive(ast, param, deriveEnv);
    const body = compile(ast, makeCtx({ slots: { [param]: 0 } }));
    const value = { arity: 1, call: (args) => body(args), ast, param };
    derivCache.set(key, value);
    return value;
  }

  // A compile context that sees the user's definitions. slots: names given by the frame;
  // unknown(name, node): called for a name with no definition, to throw a better error;
  // extraVars: extra named values ({ Ans: 3 }); self: a sequence's own earlier terms.
  function makeCtx({
    slots = {}, unknown, extraVars, self = null,
  } = {}) {
    return {
      slots,
      angle,
      used: new Set(),
      variable(name, node) {
        if (extraVars && Object.prototype.hasOwnProperty.call(extraVars, name)) return extraVars[name];
        const v = resolveVariable(name, node);
        if (v && typeof v === 'object') {
          throw new ExprError(`'${name}' is a list – this needs a single number, such as ${name}[1] or mean(${name})`, ...at(node));
        }
        return v;
      },
      func(name, node) {
        if (self && name === self.name) return self.fn; // a sequence's own earlier terms
        const f = resolveFunction(name, node);
        if (f && f.listy) throw new ExprError(`${name} gives a list – this needs a single number`, ...at(node));
        return f;
      },
      funcDeriv(name, order, node) {
        return resolveFunctionDerivative(name, order, node);
      },
      unknown(name, node) {
        if (unknown) unknown(name, node);
        if (HINTS[name]) throw new ExprError(HINTS[name], node.start, node.end);
      },
    };
  }

  // A lazily computed derivative of an expression in x: { f, text, numeric }.
  function lazyDerivative(ast, v = 'x') {
    let done = false;
    let value = null;
    return () => {
      if (done) return value;
      done = true;
      try {
        const d = derive(ast, v, deriveEnv);
        const fn = compile(d, makeCtx({ slots: { [v]: 0 } }));
        const numeric = hasNumericDerivative(d);
        let text = numeric ? null : toText(d);
        if (text && text.length > MAX_DERIVATIVE_TEXT) text = null;
        value = { f: unary(fn), text, numeric, ast: d };
      } catch {
        value = null;
      }
      return value;
    };
  }

  Object.assign(scope, {
    varCache, fnCache, derivCache, deriveEnv,
    resolveVariable, listValues, resolveFunction, functionInfo, resolveFunctionDerivative, makeCtx, lazyDerivative,
  });
}
