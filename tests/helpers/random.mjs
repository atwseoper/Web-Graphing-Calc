// Seeded random numbers and random expressions for the oracle and property tests (13a).
// Every test that uses them is repeatable: the seed is fixed, and printed in failure
// messages. Set TEST_SEED to try other seeds locally (TEST_SEED=123 npm test).

// mulberry32: a small, fast generator with a 32-bit state.
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const r = {
    next,
    // Uniform in [lo, hi).
    uniform: (lo, hi) => lo + (hi - lo) * next(),
    // Whole number in [lo, hi].
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: (list) => list[Math.floor(next() * list.length)],
    // Log-uniform in [lo, hi] (both > 0).
    logUniform: (lo, hi) => Math.exp(Math.log(lo) + (Math.log(hi) - Math.log(lo)) * next()),
    chance: (p) => next() < p,
  };
  return r;
}

export const SEED = Number(process.env.TEST_SEED ?? 20261206);

// Random expressions in x, written as the user would type them, with every operation
// bracketed so the text says exactly what was meant. Depth limits the size. The
// expressions are built from parts that are defined on most of the real line, so that
// derivative checks find points to test at.
const UNARY = ['sin', 'cos', 'tan', 'atan', 'sinh', 'cosh', 'tanh', 'asinh', 'exp', 'abs', 'sqrt', 'ln', 'cbrt',
  'sec', 'csc', 'cot', 'acot'];

export function randomExpression(r, depth = 3, { letters = ['x'], functions = UNARY } = {}) {
  if (depth <= 0 || r.chance(0.25)) {
    const k = r.int(0, 9);
    if (k < 5) return r.pick(letters);
    if (k < 7) return String(r.int(1, 9));
    if (k < 8) return r.pick(['0.5', '2.25', '1.5', '0.1', '3.75']);
    return r.pick(['π', 'e']);
  }
  const kind = r.int(0, 9);
  const sub = () => randomExpression(r, depth - 1, { letters, functions });
  if (kind < 3) return `${r.pick(functions)}(${sub()})`;
  if (kind < 4) return `-(${sub()})`;
  if (kind < 5) return `(${sub()})^${r.pick(['2', '3', '(-1)', '(1/2)', '4', '(-2)'])}`;
  const op = r.pick(['+', '-', '*', '/', '+', '*']);
  return `(${sub()}) ${op} (${sub()})`;
}

// Coefficients (ascending, as doubles) of the polynomial with the given roots, worked out
// exactly and rounded once. Roots are [re, im] with dyadic parts (whole numbers over
// 2^bits); a complex root brings its conjugate with it. Returns the coefficients of
// 2^(bits·degree)·Π(x − root), so every coefficient is a whole number before rounding.
export function exactPolynomial(realRoots, complexRoots, bits) {
  const scale = 2 ** bits;
  const big = (v) => {
    const n = v * scale;
    if (!Number.isInteger(n)) throw new RangeError(`${v} is not a multiple of 2^-${bits}`);
    return BigInt(n);
  };
  const S = BigInt(scale);
  let c = [1n];
  const times = (factor) => {
    const out = new Array(c.length + factor.length - 1).fill(0n);
    for (let i = 0; i < c.length; i++) for (let j = 0; j < factor.length; j++) out[i + j] += c[i] * factor[j];
    c = out;
  };
  for (const r of realRoots) times([-big(r), S]); // 2^bits·x − p
  for (const [re, im] of complexRoots) {
    const p = big(re);
    const q = big(im);
    times([p * p + q * q, -2n * p * S, S * S]); // 2^2bits·(x − z)(x − z̄)
  }
  return c.map(Number);
}
