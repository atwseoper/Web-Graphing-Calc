// Built-in functions and constants.
import {
  gamma, nCr, nPr, mod, sinExact, cosExact, tanExact, cotExact, sinDeg, cosDeg, tanDeg, cotDeg,
  roundHalfAway, logBase,
} from '../numerics/special.js';
import { DISTRIBUTION_FUNCTIONS } from '../numerics/distributions.js';
import {
  listLength, listSum, listProd, listMean, listMedian, listStdev, listStdevp,
} from '../numerics/listfns.js';

const R2D = 180 / Math.PI;

// Each entry: arity as [min, max] (max Infinity = variadic), and an implementation
// for radian mode and (optionally) degree mode.
function trig(radFn, degFn) {
  return { arity: [1, 1], rad: radFn, deg: degFn };
}
function inverseTrig(fn) {
  return { arity: [1, 1], rad: fn, deg: (x) => fn(x) * R2D };
}
function plain(arity, fn) {
  return { arity, rad: fn, deg: fn };
}

export const FUNCTIONS = {
  sin: trig(sinExact, sinDeg),
  cos: trig(cosExact, cosDeg),
  tan: trig(tanExact, tanDeg),
  sec: trig((x) => 1 / cosExact(x), (x) => 1 / cosDeg(x)),
  csc: trig((x) => 1 / sinExact(x), (x) => 1 / sinDeg(x)),
  cot: trig(cotExact, cotDeg),
  asin: inverseTrig(Math.asin),
  acos: inverseTrig(Math.acos),
  atan: inverseTrig(Math.atan),
  // Inverse sec, csc and cot (11c, D68): principal values asec in [0, π], acsc in
  // [−π/2, π/2], both for |x| ≥ 1, and acot in (0, π), continuous (acot(0) = π/2).
  asec: inverseTrig((x) => (Math.abs(x) >= 1 ? Math.acos(1 / x) : NaN)),
  acsc: inverseTrig((x) => (Math.abs(x) >= 1 ? Math.asin(1 / x) : NaN)),
  acot: inverseTrig((x) => Math.PI / 2 - Math.atan(x)),
  sinh: plain([1, 1], Math.sinh),
  cosh: plain([1, 1], Math.cosh),
  tanh: plain([1, 1], Math.tanh),
  asinh: plain([1, 1], Math.asinh),
  acosh: plain([1, 1], Math.acosh),
  atanh: plain([1, 1], Math.atanh),
  exp: plain([1, 1], Math.exp),
  ln: plain([1, 1], Math.log),
  log: plain([1, 2], logBase),
  sqrt: plain([1, 1], Math.sqrt),
  cbrt: plain([1, 1], Math.cbrt),
  abs: plain([1, 1], Math.abs),
  floor: plain([1, 1], Math.floor),
  ceil: plain([1, 1], Math.ceil),
  round: plain([1, 2], (x, n) => roundHalfAway(x, n ?? 0)),
  sign: plain([1, 1], Math.sign),
  min: plain([1, Infinity], Math.min),
  max: plain([1, Infinity], Math.max),
  mod: plain([2, 2], mod),
  gamma: plain([1, 1], gamma),
  ncr: plain([2, 2], nCr),
  npr: plain([2, 2], nPr),
  // Probability distributions (Phase 7b): reserved words like sum.
  ...Object.fromEntries(Object.entries(DISTRIBUTION_FUNCTIONS).map(([name, d]) => [name, plain(d.arity, d.fn)])),
  // Functions of a list (Phase 9a). They are typed with one list, length(L); the list
  // code (lists.js) passes its elements on as separate arguments. sum(L) and prod(L)
  // are the one-argument forms of Σ and Π.
  length: plain([0, Infinity], listLength),
  mean: plain([0, Infinity], listMean),
  median: plain([0, Infinity], listMedian),
  stdev: plain([0, Infinity], listStdev),
  stdevp: plain([0, Infinity], listStdevp),
  sum: plain([0, Infinity], listSum),
  prod: plain([0, Infinity], listProd),
};

// Functions that take a whole list and give one number (Phase 9a). min and max do too
// when given a single list.
export const LIST_FUNCTIONS = new Set(['length', 'mean', 'median', 'stdev', 'stdevp', 'sum', 'prod']);

// Alternative spellings accepted when typing.
export const ALIASES = {
  arcsin: 'asin', arccos: 'acos', arctan: 'atan',
  arcsec: 'asec', arccsc: 'acsc', arccot: 'acot',
  arsinh: 'asinh', arcosh: 'acosh', artanh: 'atanh',
  sgn: 'sign', ncr: 'ncr', npr: 'npr',
  'χ2pdf': 'chi2pdf', 'χ2cdf': 'chi2cdf',
};

export const CONSTANTS = {
  'π': Math.PI,
  e: Math.E,
};

// Multi-letter words recognised by the tokenizer (case-insensitive), mapped to their
// canonical token names. Everything else is split into single-letter names.
export const WORDS = (() => {
  const words = {};
  for (const name of Object.keys(FUNCTIONS)) words[name] = name;
  for (const [alias, name] of Object.entries(ALIASES)) words[alias] = name;
  words.sum = 'sum';
  words.prod = 'prod';
  words.pi = 'π';
  words.theta = 'θ';
  words.ans = 'Ans';
  return words;
})();

// Functions whose ^-1 means the inverse function (sin^-1 x = asin x). ^-1 after any
// other function is an error (11c, D68): sec^-1 used to mean the reciprocal, 1/sec.
export const INVERSE_OF = {
  sin: 'asin', cos: 'acos', tan: 'atan', sec: 'asec', csc: 'acsc', cot: 'acot',
  sinh: 'asinh', cosh: 'acosh', tanh: 'atanh',
};

// What to write instead of f^-1 for functions with no inverse in INVERSE_OF.
export const NO_INVERSE_HINT = {
  ln: 'e^x (or exp(x))', log: '10^x', exp: 'ln(x)', sqrt: 'x^2', cbrt: 'x^3',
  asin: 'sin(x)', acos: 'cos(x)', atan: 'tan(x)', asec: 'sec(x)', acsc: 'csc(x)', acot: 'cot(x)',
  asinh: 'sinh(x)', acosh: 'cosh(x)', atanh: 'tanh(x)',
};

// Σ and Π: sum(expr, k, from, to), prod(expr, k, from, to).
export const SERIES = new Set(['sum', 'prod']);

export function isFunctionName(name) {
  return Object.prototype.hasOwnProperty.call(FUNCTIONS, name);
}

export function isConstantName(name) {
  return Object.prototype.hasOwnProperty.call(CONSTANTS, name);
}

