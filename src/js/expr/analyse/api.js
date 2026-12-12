// The object analyse returns (Phase 14a): evaluating, compiling and differentiating with
// the user's definitions, for the Graph, Calc and Solve tabs, fits and Taylor series.
// Pure module – no DOM access.
//
// installApi adds evaluate(text, extraVars, options) to the scope (classify.js uses it for
// a polar or parametric row's domain); apiOf(scope) gives the returned object.
// Uses from other stages: makeCtx, deriveEnv (resolve.js); listEnv, expandNode,
// withWarnings (expand.js).
import { ExprError } from '../errors.js';
import { parseExpression } from '../parser.js';
import { compile, referencedNames } from '../compile.js';
import { derive } from '../derive.js';
import { isConstantName, isFunctionName, LIST_FUNCTIONS } from '../builtins.js';
import { expand, undefinedListMessage } from '../lists.js';
import { newWorkAccount, withWork, workMessage } from '../work.js';
import { errorOf, explainUnknown } from './shared.js';

export function installApi(scope) {
  // Evaluate a constant expression using the user's definitions.
  // extraVars, e.g. { Ans: 3 }, are extra named values.
  // With { allowList: true } a list gives { list: [numbers], warning? } (the Calc tab);
  // elsewhere a list is an error, since a single number is needed. With { calc: true },
  // errors say where things are defined (the Graph tab), since Calc only works out values.
  function evaluate(text, extraVars, { allowList = false, calc = false } = {}) {
    const r = evaluateIn(text, extraVars, allowList);
    return calc && r.error ? { error: calcHint(r.error, text) } : r;
  }

  function evaluateIn(text, extraVars, allowList) {
    const { listEnv } = scope;
    const warnings = new Set();
    const savedWarn = listEnv.warn;
    listEnv.warn = (m) => warnings.add(m);
    try {
      const ast = parseExpression(text);
      if (ast.type === 'tuple') throw new ExprError('Expected a single number', ast.start, ast.end);
      const ctx = scope.makeCtx({
        extraVars,
        unknown(n, where) {
          if (n === 'x' || n === 'y') throw new ExprError(`${n} has no value here`, where.start, where.end);
        },
      });
      // One round of Σ/Π work per answer (Phase 12a).
      const acct = newWorkAccount();
      const out = withWork(acct, () => {
        const ex = scope.withWarnings(null, () => expand(ast, listEnv));
        if (ex.list) {
          if (!allowList) throw new ExprError('This gives a list – a single number is needed here', 0, text.length);
          return { list: ex.list.map((item) => (item.type === 'num' ? item.value : compile(item, ctx)([]))) };
        }
        return { value: compile(ex.node, ctx)([]) };
      });
      if (acct.exceeded) return { error: { message: workMessage(acct, 'answer'), start: 0, end: text.length } };
      if (acct.tooMany) warnings.add(workMessage(acct, 'answer'));
      const warning = warnings.size ? [...warnings].join('. ') : undefined;
      return { ...out, warning };
    } catch (e) {
      return { error: explainUnknown(errorOf(e), text) };
    } finally {
      listEnv.warn = savedWarn;
    }
  }

  scope.evaluate = evaluate;
}

// Calc tab errors that point to where things are defined.
export function calcHint(error, text) {
  const m = /^\s*([A-Za-zα-ωΑ-Ω](?:_[\p{L}\d]+)?)\s*(\([^)]*\))?\s*=/u.exec(text);
  if (m && /'=' isn't allowed here/.test(error.message)) {
    const what = m[2] ? `the function ${m[1]}` : m[1];
    return { ...error, message: `Calc works out values, so it can't define ${what}. Add the row ${text.trim()} in the Graph tab, then use ${m[1]} here` };
  }
  if (/^(x|y) has no value here$/.test(error.message)) {
    const v = error.message[0];
    return { ...error, message: `${v} has no value in Calc. Define a function such as f(${v}) = … in the Graph tab, then work out f(2) here` };
  }
  if (error.missing && error.missing.length && / is not defined/.test(error.message)) {
    const n = error.missing[0];
    return { ...error, message: `${error.message} – define it in the Graph tab first, e.g. ${n} = 3, or ${n}(x) = … for a function` };
  }
  return error;
}

// A string that changes exactly when something `text` can depend on changes: the
// angle unit and the text of every definition it uses, directly or through other
// definitions, with a sequence's starting values (u(0) = 1, Phase 9b). Lets callers keep
// results across edits to unrelated rows.
export function dependencyKey(defs, rows, angle, text, starts = null) {
  let ast;
  try {
    ast = parseExpression(String(text || ''));
  } catch {
    return `${angle}|`;
  }
  return keyOfNodes(defs, rows, angle, [ast], starts);
}

// The same for a parsed row (an equation, an inequality or an expression; Phase 16 keeps
// the pictures of rows across edits to rows they don't use).
export function rowDependencyKey(defs, rows, angle, parsedRow, starts = null) {
  const ast = parsedRow && parsedRow.ast;
  if (!ast) return `${angle}|`;
  let nodes = [];
  if (ast.type === 'eq') nodes = [ast.lhs, ast.rhs];
  else if (ast.type === 'ineq') nodes = ast.items;
  else if (ast.type === 'expr') nodes = [ast.expr];
  return keyOfNodes(defs, rows, angle, nodes, starts);
}

function keyOfNodes(defs, rows, angle, nodes, starts) {
  const seen = new Set();
  const queue = (node) => {
    const refs = referencedNames(node);
    return [...refs.names, ...refs.calls];
  };
  const todo = nodes.flatMap(queue);
  while (todo.length) {
    const n = todo.pop();
    if (seen.has(n)) continue;
    seen.add(n);
    const def = defs.get(n);
    if (!def) continue;
    for (const d of [def, ...(def.others || [])]) todo.push(...queue(d.body));
  }
  const parts = [];
  for (const n of [...seen].sort()) {
    const def = defs.get(n);
    const own = starts && starts.get(n);
    if (def) parts.push([def, ...(def.others || [])].map((d) => rows[d.index].text).join('\u0001'));
    if (def && own) parts.push(own.map((st) => rows[st.index].text).join('\u0001'));
  }
  return `${angle}|${parts.join('\u0000')}`;
}

// Every name the definition of `name` uses, directly or through other definitions
// (function parameters excluded), or null if `name` isn't defined.
export function dependencies(defs, name) {
  if (!defs.has(name)) return null;
  const seen = new Set();
  const todo = [name];
  while (todo.length) {
    const def = defs.get(todo.pop());
    if (!def) continue;
    for (const d of [def, ...(def.others || [])]) {
      const own = new Set(d.kind === 'function' ? d.params.map((p) => p.name) : []);
      const refs = referencedNames(d.body);
      for (const m of [...refs.names, ...refs.calls]) {
        if (own.has(m) && !refs.calls.has(m)) continue;
        if (!seen.has(m)) {
          seen.add(m);
          todo.push(m);
        }
      }
    }
  }
  return seen;
}

// Names in an AST that have no definition (the unknowns of an equation), in order.
export function unknownsOf(defs, node) {
  const refs = referencedNames(node);
  const out = [];
  for (const n of refs.names) {
    if (defs.has(n) || isConstantName(n) || isFunctionName(n) || n === 'Ans') continue;
    out.push(n);
  }
  for (const n of refs.calls) {
    if (!defs.has(n) && !out.includes(n)) out.push(n);
  }
  return out;
}

// For the Solve tab: a name used as a list (L[2], mean(L)) that isn't defined. It
// can't be an unknown, so it's reported instead of being asked for. Null if none.
export function listUseError(defs, node) {
  let found = null;
  const bare = (n) => n && n.type === 'sym' && !defs.has(n.name) && !isConstantName(n.name);
  (function walk(n) {
    if (found || !n || typeof n !== 'object') return;
    if (Array.isArray(n)) {
      n.forEach(walk);
      return;
    }
    if (n.type === 'index' && bare(n.target)) found = n.target;
    else if (n.type === 'call' && n.args.length === 1 && bare(n.args[0]) && LIST_FUNCTIONS.has(n.name)) found = n.args[0];
    for (const [k, v] of Object.entries(n)) if (k !== 'type' && v && typeof v === 'object') walk(v);
  }(node));
  return found ? { message: undefinedListMessage(found.name), start: found.start, end: found.end } : null;
}

// The object analyse returns.
export function apiOf(scope) {
  const {
    defs, rows, results, angle, starts, parsed,
  } = scope;

  // Compile an AST with the given names as frame slots and extra fixed values.
  // Returns (frame) => number, or throws an ExprError.
  function compileIn(node, slotNames = [], extraVars) {
    const slots = {};
    slotNames.forEach((n, k) => { slots[n] = k; });
    const ex = scope.expandNode(node, slotNames);
    if (ex.list) throw new ExprError('A list can’t be used here – this needs a single number', node.start ?? -1, node.end ?? -1);
    return compile(ex.node, scope.makeCtx({ slots, extraVars }));
  }

  return {
    rows: results,
    angle,
    evaluate: scope.evaluate,
    unknownsOf: (node) => unknownsOf(defs, node),
    listUseError: (node) => listUseError(defs, node),
    compileIn,
    // d node / d v as an AST (user functions inlined).
    derivativeAst: (node, v) => derive(node, v, scope.deriveEnv),
    dependencyKey: (text) => dependencyKey(defs, rows, angle, text, starts),
    rowDependencyKey: (index) => rowDependencyKey(defs, rows, angle, parsed[index], starts),
    dependencies: (name) => dependencies(defs, name),
    isDefined: (name) => defs.has(name),
    functionDef: scope.deriveEnv.func,
    // The body of a variable definition (a = …), or undefined (exact Taylor
    // coefficients follow slider values through it, Phase 6c).
    variableDef(name) {
      const def = defs.get(name);
      if (!def || def.kind !== 'variable' || def.duplicate) return undefined;
      return { body: def.body };
    },
  };
}
