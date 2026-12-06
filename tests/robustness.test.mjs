// Phase 12a: hostile and huge input (D76). Each test here failed, or took far too long,
// before the fix it covers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenize } from '../src/js/expr/tokenizer.js';
import { parse, MAX_NESTING } from '../src/js/expr/parser.js';
import { analyse } from '../src/js/expr/model.js';
import { taylor } from '../src/js/expr/taylor.js';
import { solveEquation } from '../src/js/expr/solve.js';
import { runFit } from '../src/js/fit/run.js';
import {
  newWorkAccount, withWork, workMessage, WORK_BUDGET, MAX_SERIES_TERMS,
} from '../src/js/expr/work.js';
import { serialize, deserialize, deserializeWithCuts } from '../src/js/state/persist.js';
import { openProject, projectSummary, encodeShare, decodeShare } from '../src/js/state/share.js';
import {
  MAX_FIELD, MAX_ROWS, ROWS_WARN_FROM, cutText, rowLimitText, charCountText, anyCut,
} from '../src/js/state/limits.js';
import { defaultState, newRow, newFit } from '../src/js/state/defaults.js';
import { newDataSet } from '../src/js/data/table.js';

const timed = (fn) => {
  const t0 = performance.now();
  const value = fn();
  return { value, ms: performance.now() - t0 };
};

// ---- the tokenizer -------------------------------------------------------------------------

test('the tokenizer takes linear time: 1 MB of letters in well under a second', () => {
  // Before 12a it lowercased the rest of the text for every letter: 32,000 letters took
  // 0.3 s, 128,000 took 3.7 s and a megabyte minutes.
  const small = timed(() => tokenize('x'.repeat(32000)));
  const big = timed(() => tokenize('x'.repeat(1_000_000)));
  assert.equal(big.value.length, 1_000_001);
  assert.ok(big.ms < 2000, `1 MB took ${big.ms} ms`);
  assert.ok(big.ms < small.ms * 31.25 * 4 + 200, `not linear: ${small.ms} ms → ${big.ms} ms`);
  // Words are still found anywhere, in any case.
  const t = tokenize('SinXcosxPIx'.repeat(3));
  assert.deepEqual(t.slice(0, 6).map((k) => k.value), ['sin', 'X', 'cos', 'x', 'π', 'x']);
});

// ---- nesting -------------------------------------------------------------------------------

const deepError = (text) => {
  try {
    parse(text, { graph: true });
    return null;
  } catch (e) {
    return e.message;
  }
};

test(`expressions nest at most ${MAX_NESTING} levels, counting every kind of nesting`, () => {
  assert.equal(MAX_NESTING, 200);
  const shapes = {
    brackets: (n) => `y = ${'('.repeat(n)}x${')'.repeat(n)}`,
    functions: (n) => `y = ${'sin('.repeat(n)}x${')'.repeat(n)}`,
    'minus signs': (n) => `y = ${'-'.repeat(n)}x`,
    powers: (n) => `y = ${'x^'.repeat(n - 1)}x`,
    'a sum chain': (n) => `y = ${'x+'.repeat(n - 1)}x`,
    'an implicit product': (n) => `y = ${'x'.repeat(n)}`,
    factorials: (n) => `y = x${'!'.repeat(n)}`,
  };
  for (const [name, make] of Object.entries(shapes)) {
    assert.equal(deepError(make(150)), null, `${name} at 150`);
    const msg = deepError(make(201));
    assert.match(msg || '', /Too deeply nested: over 200 levels/, `${name} at 201`);
  }
});

test('deep input gives the nesting message, never a stack overflow', () => {
  // Each of these is within the 2,000-character cap; the first two crashed the row with
  // “Maximum call stack size exceeded” before 12a.
  for (const text of [`y = ${'-'.repeat(1990)}x`, `y = ${'x'.repeat(1990)}`, `y = ${'('.repeat(995)}x${')'.repeat(995)}`, `y = ${'x+'.repeat(995)}x`]) {
    const r = analyse([{ id: 1, text }]).rows[0];
    assert.equal(r.kind, 'error');
    assert.match(r.error.message, /Too deeply nested/);
  }
  // Far deeper than the cap allows (a hostile link before the caps are applied).
  const { ms } = timed(() => assert.match(deepError(`${'('.repeat(5000)}x${')'.repeat(5000)}`), /Too deeply nested/));
  assert.ok(ms < 500, `${ms} ms`);
});

// ---- size caps (D68) -----------------------------------------------------------------------

function bigProject() {
  const s = defaultState();
  const rows = [];
  for (let i = 1; i <= 540; i++) rows.push(newRow(i, '#2f6fed', `y = ${i}x`));
  rows[0] = newRow(1, '#2f6fed', `y = ${'x+'.repeat(1200)}x`); // 2,405 characters
  rows[1] = { ...newRow(2, '#2f6fed', 'y = x'), domainMin: '1'.repeat(2500) };
  rows[2] = newRow(3, '', 'n'.repeat(600), 'note');
  rows[3] = newRow(4, '', 'f'.repeat(60), 'folder');
  const points = Array.from({ length: 10 }, (_, i) => ({ x: i, y: i, s: null, off: false }));
  return {
    ...s,
    nextId: 600,
    rows,
    solve: { ...s.solve, equation: `x = ${'1'.repeat(3000)}` },
    data: {
      sets: [newDataSet(700, '#0f9d8a', 'D'.repeat(80), points, { fits: [newFit(701, '#c2255c', 'custom', { custom: 'a'.repeat(700) })] })],
      nextId: 702,
      active: 700,
    },
  };
}

test('deserialize caps every text field and the number of rows, and says what it cut', () => {
  const { state, cuts } = deserializeWithCuts(serialize(bigProject()));
  assert.equal(state.rows.length, MAX_ROWS);
  assert.equal(cuts.rowsLeftOut, 40);
  assert.equal(cuts.rowsShortened, 2);
  assert.equal(state.rows[0].text.length, MAX_FIELD);
  assert.equal(state.rows[1].domainMin.length, MAX_FIELD);
  assert.equal(cuts.notesShortened, 1);
  assert.equal(state.rows[2].text.length, 500);
  assert.equal(cuts.folderNamesShortened, 1);
  assert.equal(cuts.solveShortened, 1);
  assert.equal(state.solve.equation.length, MAX_FIELD);
  assert.equal(cuts.namesShortened, 1);
  assert.equal(cuts.fitsShortened, 1);
  assert.equal(state.data.sets[0].fits[0].custom.length, 500);
  assert.equal(
    cutText(cuts),
    '2 rows shortened to 2,000 characters, 40 rows left out (a project holds 500), 1 note shortened to 500 characters, '
      + '1 folder name shortened to 40 characters, Solve inputs shortened, 1 fit with a shortened model or starting value '
      + 'and 1 data set or column name shortened',
  );
  // Within the limits nothing is cut, and the text is unchanged.
  const ok = deserializeWithCuts(serialize(state));
  assert.equal(anyCut(ok.cuts), false);
  assert.equal(cutText(ok.cuts), '');
  assert.equal(deserialize(serialize(state)).rows[0].text, state.rows[0].text);
});

test('a cut never splits an emoji', () => {
  const s = defaultState();
  const text = `${'a'.repeat(MAX_FIELD - 1)}😀`;
  const { state } = deserializeWithCuts(serialize({ ...s, rows: [newRow(1, '#2f6fed', text)] }));
  assert.equal(state.rows[0].text, 'a'.repeat(MAX_FIELD - 1));
});

test('opening a project or link reports the cuts, and the summary is worked out quickly', async () => {
  const opened = openProject(defaultState(), serialize(bigProject()));
  assert.equal(opened.cuts.rowsLeftOut, 40);
  assert.equal(opened.state.rows.length, MAX_ROWS);
  // A 20 MB link (the most a link may inflate to): one enormous row and many more rows.
  // Before 12a the summary parsed all of it before the user had agreed to open it.
  const s = defaultState();
  const rows = [newRow(1, '#2f6fed', `y = ${'x'.repeat(10_000_000)}`)];
  for (let i = 2; i <= 400_000; i++) rows.push(newRow(i, '#2f6fed', 'y = x'));
  const json = serialize({ ...s, rows });
  assert.ok(json.length > 20_000_000);
  const { value, ms } = timed(() => {
    const r = openProject(defaultState(), json);
    return { r, summary: projectSummary(r.state) };
  });
  assert.ok(ms < 8000, `${ms} ms`);
  assert.equal(value.r.state.rows.length, MAX_ROWS);
  assert.equal(value.summary, '499 graphs and 1 other row'); // the cut row is too deeply nested to parse
  assert.match(cutText(value.r.cuts), /^1 row shortened to 2,000 characters and 399,500 rows left out/);
  // Links still round-trip a project within the limits.
  const link = await encodeShare(serialize({ ...s, rows: rows.slice(1, 10) }));
  assert.equal(openProject(defaultState(), await decodeShare(link)).state.rows.length, 9);
});

test('the warnings before the limits are reached', () => {
  assert.equal(rowLimitText(ROWS_WARN_FROM - 1), '');
  assert.equal(rowLimitText(450), '450 of 500 rows used. A project holds at most 500.');
  assert.equal(rowLimitText(500), '500 rows is the limit, so nothing more can be added. Delete some rows to add others.');
  assert.equal(charCountText(1799), '');
  assert.equal(charCountText(1834), '1,834 / 2,000');
  assert.equal(charCountText(449, 500), '');
  assert.equal(charCountText(450, 500), '450 / 500');
});

// ---- the Σ/Π work budget ---------------------------------------------------------------------

// Nested sums that can't be worked out once ahead: 10⁸ terms.
const HUGE = 'sum(sum(j*k, j, 1, 10^4), k, 1, 10^4)';

test('values that need more Σ/Π work than the budget are undefined, with a warning', () => {
  const { value: a, ms } = timed(() => analyse([
    { id: 1, text: `a = ${HUGE}` },
    { id: 2, text: HUGE },
    { id: 3, text: `(${HUGE}, 1)` },
    { id: 4, text: 'b = sum(1, k, 1, 10^7)' },
    { id: 5, text: 'c = sum(sum(j*k, j, 1, 1000), k, 1, 1000)' },
  ]));
  assert.ok(ms < 3000, `${ms} ms (it was minutes)`);
  const [v, value, point, tooMany, fits] = a.rows;
  assert.ok(Number.isNaN(v.value) && Number.isNaN(value.value) && Number.isNaN(point.x));
  for (const r of [v, value, point]) assert.match(r.warning, /needs more than 5 million Σ\/Π terms/);
  assert.ok(Number.isNaN(tooMany.value));
  assert.match(tooMany.warning, /at most 1,000,000 terms/);
  assert.equal(fits.value, 250500250000); // 10⁶ terms: within the budget
  assert.equal(fits.warning, undefined);
  // Calc: an error that says why.
  const calc = a.evaluate(HUGE, {}, { calc: true });
  assert.match(calc.error.message, /^Too much work: this needs more than 5 million Σ\/Π terms/);
  assert.equal(a.evaluate('sum(k, k, 1, 10^6)', {}, { calc: true }).value, 500000500000);
});

test('a curve is bounded per round: one row drawn once can only cost the budget', () => {
  const a = analyse([{ id: 1, text: 'y = sum(1/k^x, k, 1, 10^4)' }]);
  const { f } = a.rows[0];
  // About 14,000 evaluations for one redraw of this curve took 5.7 s before 12a.
  const acct = newWorkAccount();
  const { ms } = timed(() => withWork(acct, () => {
    for (let i = 0; i < 14000; i++) f(0.5 + i / 7000);
  }));
  assert.ok(acct.exceeded);
  assert.ok(ms < 1500, `${ms} ms`);
  assert.match(workMessage(acct, 'draw'), /^Not drawn: drawing this needs more than 5 million/);
  // A few hundred points of a 1,000-term sum fit easily.
  const ok = newWorkAccount();
  withWork(ok, () => { for (let i = 0; i < 400; i++) assert.ok(Number.isFinite(analyse([{ id: 1, text: 'y = sum(x^k/k!, k, 0, 1000)' }]).rows[0].f(i / 400))); });
  assert.equal(ok.exceeded, false);
  assert.equal(WORK_BUDGET, 5e6);
  assert.equal(MAX_SERIES_TERMS, 1e6);
});

test('a Σ that depends on nothing that varies is worked out once', () => {
  const a = analyse([
    { id: 1, text: 'y = x + sum(1/k^2, k, 1, 10^5)' },
    { id: 2, text: 'L = [1...100] + sum(1/k^2, k, 1, 10^5)' },
  ]);
  const acct = newWorkAccount();
  const { ms } = timed(() => withWork(acct, () => { for (let i = 0; i < 10000; i++) a.rows[0].f(i); }));
  assert.ok(ms < 200, `${ms} ms`);
  assert.equal(acct.left, WORK_BUDGET); // no Σ work at all while drawing
  assert.ok(Math.abs(a.rows[0].f(0) - (Math.PI ** 2 / 6 - 1e-5)) < 1e-9);
  assert.equal(a.rows[1].values.length, 100); // the shared Σ once, not 100 times
  assert.equal(a.rows[1].warning, undefined);
});

test('a sequence term worked out after the budget ran out is not remembered', () => {
  const a = analyse([{ id: 1, text: 'u(0) = 0' }, { id: 2, text: 'u(n) = u(n - 1) + sum(n + 1/k, k, 1, 1000)' }]);
  const u = a.rows[1].f;
  const first = newWorkAccount();
  assert.ok(Number.isNaN(withWork(first, () => u(20000))));
  assert.ok(first.exceeded);
  // A later round picks up where the last one stopped, and the terms are right.
  const v = withWork(newWorkAccount(), () => u(4000));
  const harmonic = Array.from({ length: 1000 }, (_, k) => 1 / (k + 1)).reduce((s, t) => s + t, 0);
  assert.ok(Math.abs(v - (1000 * 4000 * 4001 / 2 + 4000 * harmonic)) < 1e-3 * v);
});

test('Taylor polynomials, Solve and fits run out of Σ/Π work with a message, not a freeze', () => {
  const a = analyse([{ id: 1, text: 'y = 1' }]);
  const nested = parse('sum(sum(x^j/k, j, 1, 10^4), k, 1, 10^4)').expr;
  const t = timed(() => withWork(newWorkAccount(), () => taylor(nested, a, 0.5, 30)));
  assert.equal(t.value.ok, false);
  assert.equal(t.value.reason, 'complex');
  assert.ok(t.ms < 2000, `Taylor: ${t.ms} ms`);

  const s = timed(() => solveEquation(a, `x + ${HUGE.replace('j*k', 'j*k*x')} = 1`));
  assert.match(s.value.error.message, /^Too much work: solving this needs more than 5 million/);
  assert.ok(s.ms < 3000, `Solve: ${s.ms} ms`);

  const xs = Array.from({ length: 200 }, (_, i) => i / 10);
  const set = newDataSet(1, '#000000', 'T', xs.map((x) => ({ x, y: 2 * x + 1, s: null, off: false })));
  const f = timed(() => runFit(a, set, newFit(2, '#000', 'custom', { custom: 'a + b sum(x/k, k, 1, 10^4)' })));
  assert.match(f.value.error.message, /^Too much work: fitting this model needs more than 5 million/);
  assert.ok(f.ms < 3000, `fit: ${f.ms} ms`);
});

// ---- Phase 12b: saving (D77) ---------------------------------------------------------------

test('serialize gives the same text as before, and reuses the data part while it is unchanged', async () => {
  const { saveChecked, STORAGE_KEY } = await import('../src/js/state/persist.js');
  const s = defaultState();
  const points = Array.from({ length: 100_000 }, (_, i) => ({ x: i / 7, y: Math.sin(i) * 1000, s: null, off: false }));
  const state = { ...s, rows: [newRow(1, '#2f6fed', 'y = x')], data: { sets: [newDataSet(3, '#0f9d8a', 'Big', points)], nextId: 4, active: 3 } };
  const first = timed(() => serialize(state));
  // Typing in a row: a new state with the same data object.
  const typed = { ...state, rows: [newRow(1, '#2f6fed', 'y = x^2')] };
  const second = timed(() => serialize(typed));
  assert.ok(second.ms < first.ms / 3 + 5, `${first.ms} ms, then ${second.ms} ms`);
  // The same text as serialising everything afresh (a copy of the data isn't in the cache).
  assert.equal(second.value, serialize({ ...typed, data: JSON.parse(JSON.stringify(typed.data)) }));
  assert.equal(deserialize(second.value).data.sets[0].points.length, 100_000);
  // A change to the data is saved.
  const trimmed = { ...typed, data: { ...typed.data, sets: [{ ...typed.data.sets[0], points: points.slice(0, 10) }] } };
  assert.equal(deserialize(serialize(trimmed)).data.sets[0].points.length, 10);

  // saveChecked reports the size of what was saved, and why a save failed.
  const map = new Map();
  const ok = saveChecked({ setItem: (k, v) => map.set(k, v) }, typed);
  assert.equal(ok.ok, true);
  assert.equal(ok.chars, map.get(STORAGE_KEY).length);
  const quota = (name, code) => ({ setItem() { const e = new Error('quota'); e.name = name; e.code = code; throw e; } });
  assert.deepEqual(saveChecked(quota('QuotaExceededError', 22), typed), { ok: false, chars: ok.chars, reason: 'full' });
  assert.equal(saveChecked(quota('NS_ERROR_DOM_QUOTA_REACHED', 1014), typed).reason, 'full');
  // Small work can find the storage full too: other pages on the same site share it.
  assert.equal(saveChecked(quota('QuotaExceededError', 22), s).reason, 'full');
  assert.equal(saveChecked(null, s).reason, 'unavailable');
  assert.equal(saveChecked({ setItem() { throw new Error('denied'); } }, s).reason, 'unavailable');
});

test('storage warnings: near the limit, full, and refused', async () => {
  const { storageNotice, STORAGE_ALLOWANCE, STORAGE_WARN_FROM, largestSet } = await import('../src/js/state/storage.js');
  assert.equal(STORAGE_ALLOWANCE, 5_000_000);
  assert.equal(STORAGE_WARN_FROM, 4_000_000);
  const s = defaultState();
  const pts = (n) => Array.from({ length: n }, (_, i) => ({ x: i, y: i, s: null, off: false }));
  const state = { ...s, data: { sets: [newDataSet(1, '#000000', 'Small', pts(10)), newDataSet(2, '#000000', 'Pendulum', pts(100000))], nextId: 3, active: 1 } };
  assert.equal(largestSet(state).name, 'Pendulum');
  assert.equal(largestSet(s), null);
  assert.equal(storageNotice({ ok: true, chars: 3_999_999 }, state), null);
  const near = storageNotice({ ok: true, chars: 4_200_000 }, state);
  assert.equal(near.level, 'near');
  assert.equal(near.text, 'Storage is nearly full: your work takes 4.2 of about 5.0 MB. Save a project file, or trim or delete a large data set (the largest is “Pendulum”, 100,000 points), so changes can still be saved.');
  const full = storageNotice({ ok: false, chars: 5_300_000, reason: 'full' }, state);
  assert.equal(full.level, 'full');
  assert.equal(full.text, 'Your latest changes aren’t saved: this browser’s storage for the site is full (your work takes 5.3 MB). Save a project file to keep them, or trim or delete a large data set (the largest is “Pendulum”, 100,000 points).');
  assert.equal(storageNotice({ ok: false, chars: 20_000, reason: 'full' }, s).text, 'Your latest changes aren’t saved: this browser’s storage for the site is full, though your work takes less than 0.1 MB: other pages on the same site share the storage. Save a project file to keep them.');
  const refused = storageNotice({ ok: false, chars: 300, reason: 'unavailable' }, s);
  assert.equal(refused.level, 'unavailable');
  assert.match(refused.text, /^Your work isn’t being saved: this browser won’t let the page store it/);
  // Without data sets there is nothing to suggest trimming.
  assert.equal(storageNotice({ ok: true, chars: 4_100_000 }, s).text, 'Storage is nearly full: your work takes 4.1 of about 5.0 MB. Save a project file, so changes can still be saved.');
});
