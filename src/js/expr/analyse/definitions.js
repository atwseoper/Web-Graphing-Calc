// Stage 1 of analyse (Phase 14a): collect the definitions in the parsed rows. Pure module –
// no DOM access.
//
//   a = …        a variable              { kind: 'variable', name, body, index, node }
//   f(x, y) = …  a function              { kind: 'function', name, body, index, node, params }
//   u(0) = 0.2   a sequence's start (9b)  { name, at, body, index, node, error? }
// A name defined more than once marks every definition of it `duplicate` (the first one
// lists the others in `others`). A function that refers to itself and has starting values
// becomes a recursive sequence: def.sequence = { starts }. Starting values that can't be
// used carry an error message instead.
import { referencedNames } from '../compile.js';
import { isConstantName } from '../builtins.js';
import { PLOT_VARS } from './shared.js';

// u(0), u(-1): a starting value's argument is a plain number.
const constantArg = (a) => a.type === 'num' || (a.type === 'neg' && a.arg.type === 'num');

// parsed: one entry per row, { ast } | { error } | { empty }.
// Returns { defs: name -> def, defsByIndex: row -> def, starts: name -> [start],
// startsByIndex: row -> start, nameErrors: row -> error } (nameErrors: definitions of
// names that can't be defined, such as pi = 3, which are left out of defs).
export function collectDefinitions(parsed) {
  const defs = new Map();
  const defsByIndex = new Map();
  const starts = new Map();
  const startsByIndex = new Map();
  const nameErrors = new Map();
  parsed.forEach((p, i) => {
    if (!p.ast || p.ast.type !== 'eq') return;
    const { lhs, rhs } = p.ast;
    if (lhs.type === 'apply' && !lhs.primes && !PLOT_VARS.has(lhs.name) && lhs.args.length && lhs.args.every(constantArg)) {
      const at = lhs.args[0].type === 'num' ? lhs.args[0].value : -lhs.args[0].arg.value;
      const st = { name: lhs.name, at, body: rhs, index: i, node: lhs };
      if (lhs.args.length > 1) st.error = 'Starting values are for sequences of one variable, such as u(0) = 1';
      else if (!Number.isInteger(at) || at < 0) st.error = 'A sequence starts at a whole number n ≥ 0, such as u(0) = 1';
      if (!starts.has(lhs.name)) starts.set(lhs.name, []);
      starts.get(lhs.name).push(st);
      startsByIndex.set(i, st);
      return;
    }
    let def = null;
    if (lhs.type === 'sym' && !lhs.parens && !PLOT_VARS.has(lhs.name)) {
      def = { kind: 'variable', name: lhs.name, body: rhs, index: i, node: lhs };
    } else if (lhs.type === 'apply' && !PLOT_VARS.has(lhs.name)) {
      def = { kind: 'function', name: lhs.name, body: rhs, index: i, node: lhs, params: lhs.args };
    }
    if (!def) return;
    const nameErr = checkDefinableName(def);
    if (nameErr) {
      nameErrors.set(i, nameErr);
      return;
    }
    if (defs.has(def.name)) {
      const first = defs.get(def.name);
      first.duplicate = true;
      def.duplicate = true;
      (first.others ||= []).push(def);
    } else {
      defs.set(def.name, def);
    }
    defsByIndex.set(i, def);
  });
  linkSequences(defs, starts);
  return { defs, defsByIndex, starts, startsByIndex, nameErrors };
}

// A function that refers to itself, with starting values, is a recursive sequence.
function linkSequences(defs, starts) {
  for (const [name, list] of starts) {
    const def = defs.get(name);
    const seen = new Map();
    for (const st of list) {
      if (st.error) continue;
      if (seen.has(st.at)) {
        st.error = `${name}(${st.at}) is given more than once`;
        seen.get(st.at).error = st.error;
      } else seen.set(st.at, st);
    }
    if (!def || def.kind !== 'function' || def.duplicate) {
      for (const st of list) st.error ||= `${name}(${st.at}) = … is a starting value: it needs a rule such as ${name}(n) = 2${name}(n - 1)`;
      continue;
    }
    if (!referencedNames(def.body).calls.has(name)) {
      for (const st of list) st.error ||= `${name}(${st.at}) = … only works for a sequence that refers to itself, such as ${name}(n) = 2${name}(n - 1)`;
      continue;
    }
    if (def.params.length !== 1) {
      for (const st of list) st.error ||= 'Sequences have one variable, such as u(n)';
      continue;
    }
    def.sequence = { starts: list.filter((st) => !st.error) };
  }
}

// Can this name be defined? An error { message, start, end } if not, otherwise null.
export function checkDefinableName(def) {
  const n = def.node;
  const at = (msg) => ({ message: msg, start: n.nameStart ?? n.start, end: n.nameEnd ?? n.end });
  if (isConstantName(def.name)) return at(`'${def.name}' is a built-in constant`);
  if (def.name === 'Ans') return at("'Ans' can't be redefined");
  if (def.kind === 'function') {
    if (n.primes) return at(`${def.name}${"'".repeat(n.primes)} is worked out from ${def.name} – define ${def.name}(x) instead`);
    const seen = new Set();
    for (const p of def.params) {
      if (p.type !== 'sym' || p.parens || isConstantName(p.name)) {
        return { message: `Function parameters must be single letters, e.g. ${def.name}(x) = …`, start: p.start, end: p.end };
      }
      if (seen.has(p.name)) return { message: `Parameter '${p.name}' is repeated`, start: p.start, end: p.end };
      seen.add(p.name);
    }
  }
  return null;
}
