// Small pieces shared by the stages of analyse (Phase 14a). Pure module – no DOM access.
//
// analyse (expr/model.js) runs in stages, each in its own module in this folder:
//   definitions.js  1. collect definitions (a = …, f(x) = …), duplicates and sequence starts
//   resolve.js      2. resolve definitions lazily, with loop detection, into values and
//                      compiled functions
//   sequences.js       recursive sequences and their cobweb diagrams (Phase 9b)
//   expand.js          lists: expanding them in rows, data-set columns, and the warnings
//                      they give (Phase 9a)
//   classify.js     3. classify and compile every row; 4. friendlier errors for names that
//                      aren't defined
//   api.js             the object analyse returns (evaluate, compileIn, dependencyKey …)
// The stages call one another (resolving a definition can expand a list, which can resolve
// another definition), so they share one `scope` object, made by analyse, instead of
// importing each other: each install function adds its stage's functions to the scope,
// and a stage calls another's through it. That keeps the modules free of import cycles,
// which the bundler doesn't allow.
import { ExprError } from '../errors.js';
import { tokenize } from '../tokenizer.js';

export const PLOT_VARS = new Set(['x', 'y', 'r', 'θ', 't']);

// Hints for a graph letter (or Ans) used where it has no value.
export const HINTS = {
  r: 'r is used in polar graphs: write r = …',
  'θ': 'θ is used in polar graphs: write r = …',
  t: 't is used in parametric curves: write (x(t), y(t))',
  Ans: 'Ans can only be used in the Calc tab',
};

// Longer derivative texts aren't shown (the panel says dy/dx can be worked out instead).
export const MAX_DERIVATIVE_TEXT = 140;

// Recursive sequences (Phase 9b): terms are worked out up to n = 10⁵.
export const MAX_SEQUENCE_N = 1e5;

// An error of any kind as { message, start, end, missing? }.
export function errorOf(e) {
  if (e instanceof ExprError) {
    const out = { message: e.message, start: e.start, end: e.end };
    if (e.missing) out.missing = [e.missing];
    return out;
  }
  return { message: String(e && e.message ? e.message : e), start: -1, end: -1 };
}

// Wrap a compiled closure taking a frame into a one-argument function with a reused frame.
export function unary(fn) {
  const frame = [0];
  return (v) => {
    frame[0] = v;
    return fn(frame);
  };
}

// The same for a closure of (x, y).
export function binary(fn) {
  const frame = [0, 0];
  return (x, y) => {
    frame[0] = x;
    frame[1] = y;
    return fn(frame);
  };
}

// A node's span as [start, end], or [-1, -1] when there is no node.
export const at = (node) => [node ? node.start : -1, node ? node.end : -1];

// Does an AST contain a numerical derivative (nDeriv)? Then its derivative's text isn't shown.
export function hasNumericDerivative(node) {
  if (!node || typeof node !== 'object') return false;
  if (node.type === 'nderiv') return true;
  return Object.values(node).some((v) => (Array.isArray(v) ? v.some(hasNumericDerivative) : hasNumericDerivative(v)));
}

// The range of θ (or t) used when a row gives none: one turn.
export function defaultDomain(angle) {
  return angle === 'deg' ? { min: 0, max: 360, minText: '0', maxText: '360' } : { min: 0, max: 2 * Math.PI, minText: '0', maxText: '2π' };
}

// "'b' and 'c' depend on each other" etc.
export function loopMessage(names) {
  const q = names.map((n) => `'${n}'`);
  if (q.length === 1) return `${q[0]} is defined in terms of itself`;
  if (q.length === 2) return `${q[0]} and ${q[1]} depend on each other`;
  return `${q.slice(0, -1).join(', ')} and ${q[q.length - 1]} depend on each other in a loop`;
}

// Better wording for an undefined single letter that is part of a longer word:
// "sum(1, 2)" -> Unknown function 'sum'. Only the message changes, not the meaning.
export function explainUnknown(error, text) {
  if (!error || !error.missing || error.start < 0) return error;
  let toks;
  try {
    toks = tokenize(text);
  } catch {
    return error;
  }
  const i = toks.findIndex((t) => t.type === 'name' && t.start === error.start);
  if (i < 0) return error;
  const letter = (t) => t && t.type === 'name' && t.end - t.start === 1 && t.value.length === 1 && /[A-Za-z]/.test(t.value);
  if (!letter(toks[i])) return error;
  let a = i;
  let b = i;
  while (letter(toks[a - 1]) && toks[a - 1].end === toks[a].start) a--;
  while (letter(toks[b + 1]) && toks[b].end === toks[b + 1].start) b++;
  const word = text.slice(toks[a].start, toks[b].end);
  const next = toks[b + 1];
  if (b > a && next && next.type === 'op' && next.value === '(' && next.start === toks[b].end) {
    return { message: `Unknown function '${word}'`, start: toks[a].start, end: toks[b].end };
  }
  if (b - a >= 2) {
    const product = word.split('').join('·');
    return { ...error, message: `${error.message} – names are single letters, so '${word}' means ${product}` };
  }
  return error;
}
