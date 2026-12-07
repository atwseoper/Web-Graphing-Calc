// Analyses the list of expression rows: parses each row, resolves user-defined
// variables and functions (with duplicate and cycle detection), classifies each
// row and compiles what needs plotting or evaluating.
//
// Row kinds:
//   'empty'       blank row, or a note or folder (Phase 10a)
//   'error'       { error: { message, start, end, missing? } }
//                 missing: names that are not defined (offered as sliders)
//   'value'       a constant expression: { value }
//   'variable'    a = …: { name, value, slider }  (slider: the value is a plain number)
//   'function'    f(x) = …: { name, params, f? }  (f is set, and plotted, when the only parameter is x)
//   'cartesian'   y = f(x) or a bare expression in x: { f }
//   'cartesian-x' x = g(y): { f }
//   'polar'       r = f(θ): { f, domain: { min, max } }
//   'parametric'  (x(t), y(t)): { fx, fy, domain: { min, max } }
//   'point'       (a, b): { x, y, expr } (expr: the parsed pair, for dragging, Phase 6a)
//   'implicit'    an equation in x and y not solved for either, x^2 + y^2 = 4:
//                 { F(x, y) } with the curve where F = 0 (F = left − right)
//   'inequality'  y < f(x), x ≥ g(y), or any chain of comparisons in x and y:
//                 { form: 'y'|'x', f, above, strict } shades above/below y = f(x)
//                 (form 'x': right/left of x = f(y)); or { form: 'general',
//                 test(x, y) -> boolean, edges: [{ F(x, y), strict }] }
//   'slope'       dy/dx = f(x, y) or y' = f(x, y): { f(x, y) }, a slope field
//   'list'        a list of numbers (Phase 9a): { values, name? } – L = [1, 2, 3], [1...10]^2
//   'points'      several points from lists, (L, M): { xs, ys }
//   'sequence'    a recursive sequence (Phase 9b), u(n) = r·u(n − 1)(1 − u(n − 1)) with
//                 starting values such as u(0) = 0.2: { name, param, f, lowest,
//                 cobweb? }, drawn as points (n, u(n)) for whole n ≥ lowest. cobweb:
//                 { g, u0 } for first-order recurrences u(n) = g(u(n − 1)).
//   'start'       a starting value of a sequence, u(0) = 0.2: { name, at, value }
//   'family'      one curve per element of a list, y = L·x: { of, members: [result…],
//                 labels: ['L = 1', …], total } where `of` is the kind of every member
//                 ('cartesian', 'cartesian-x', 'polar', 'parametric') and total is the
//                 number of curves before the cap of 50 (D61)
// Any result may carry warning: text shown under the row (lists of different lengths,
// a position outside a list, curves left out, too much Σ/Π work – Phase 12a). Rows with
// "Plot as sequence" switched on (row.sequence), and every 'sequence', carry
// asSequence: true and are drawn as points at whole numbers (Phase 9b).
// Polar and parametric rows may also carry domainError: { which: 'min'|'max', message }.
// Rows with an f of x also have derivative(): { f, text } | null, computed on first use,
// and body: the expression in x as an AST (for Taylor polynomials, Phase 6b).
//
// analyse runs in stages, each in its own module in ./analyse/ (Phase 14a; shared.js
// describes how they fit together): 1. collect definitions, 2. resolve them lazily (with
// recursive sequences and lists), 3. classify and compile every row, 4. friendlier errors
// for names that aren't defined. It returns the API in analyse/api.js.
import { parse } from './parser.js';
import {
  PLOT_VARS, MAX_SEQUENCE_N, errorOf, defaultDomain, explainUnknown,
} from './analyse/shared.js';
import { collectDefinitions } from './analyse/definitions.js';
import { installExpand } from './analyse/expand.js';
import { installResolver } from './analyse/resolve.js';
import { installSequences } from './analyse/sequences.js';
import { installApi, apiOf } from './analyse/api.js';
import { installClassify, classifyRows, explainMissing } from './analyse/classify.js';

export {
  PLOT_VARS, MAX_SEQUENCE_N, defaultDomain, explainUnknown,
};

// Parse every row: { ast } | { error } | { empty }.
export function parseRows(rows) {
  return rows.map((row) => {
    // Notes and folders (Phase 10a) are never evaluated: they count as empty rows.
    if (row.kind === 'note' || row.kind === 'folder') return { empty: true };
    const text = (row.text || '').trim();
    if (!text) return { empty: true };
    try {
      return { ast: parse(row.text, { graph: true }) };
    } catch (e) {
      return { error: errorOf(e) };
    }
  });
}

// data: the Data tab's { sets } (Phase 9a-2), for columns such as D_1.x – or a function
// giving the current data, so the Calc and Solve tabs see data sets added since the
// analysis was made.
export function analyse(rows, settings = {}, data = null) {
  const scope = analysisScope(rows, settings, data);
  // 3. Classify and compile every row; 4. explain names that aren't defined.
  classifyRows(scope);
  explainMissing(scope);
  return apiOf(scope);
}

// The analysis being built, after stage 1 and with every stage's functions added (see
// analyse/shared.js); nothing is resolved yet. Exported for the stages' tests.
export function analysisScope(rows, settings = {}, data = null) {
  const parsed = parseRows(rows);
  const results = rows.map(() => null);

  // 1. Collect definitions (definitions that can't be made are errors straight away).
  const found = collectDefinitions(parsed);
  for (const [i, error] of found.nameErrors) results[i] = { kind: 'error', error };

  const scope = {
    rows,
    parsed,
    results,
    data,
    angle: settings.angle === 'deg' ? 'deg' : 'rad',
    base: settings.listIndex === '0' ? 0 : 1, // list positions count from 1 or 0 (D61)
    defs: found.defs,
    defsByIndex: found.defsByIndex,
    starts: found.starts,
    startsByIndex: found.startsByIndex,
  };
  // 2. Resolution is lazy: these only set up the functions that resolve on first use.
  installExpand(scope);
  installResolver(scope);
  installSequences(scope);
  installApi(scope);
  installClassify(scope);
  return scope;
}
