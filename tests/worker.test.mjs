// Tests for running fits and Solve in a Web Worker (Phase 14c, D89): the bundler's lazy
// modules, worker entry and own-source module; the jobs the worker runs; finishing a
// non-linear fit from the worker's solution (identical to fitting on the page); the fit
// cache's pending results; and the page's worker client (newer jobs replace older ones,
// and work falls back to the page when no worker can run).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { bundle } from '../build/bundle.mjs';
import { analyse } from '../src/js/expr/model.js';
import { runFit, isIterativeFit } from '../src/js/fit/run.js';
import { createFitCache } from '../src/js/fit/cache.js';
import { solveEquation, solvePolynomial, solveSystem } from '../src/js/expr/solve.js';
import { runJob, fitAnalysis } from '../src/js/worker/jobs.js';
import { createWorkerClient } from '../src/js/ui/worker-client.js';
import { showsWorking, WORKING_MS } from '../src/js/ui/working.js';
import { newDataSet } from '../src/js/data/table.js';
import { newFit } from '../src/js/state/defaults.js';

function project(files) {
  const dir = mkdtempSync(join(tmpdir(), 'worker-test-'));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  return dir;
}
function run(code, globals = {}) {
  const out = [];
  vm.runInNewContext(code, { log: (v) => out.push(v), ...globals });
  return out;
}

// ---- the bundler ---------------------------------------------------------------------------

test('bundler: modules run when first imported, in ES module order', () => {
  const dir = project({
    'main.js': "import { a } from './a.js';\nimport './side.js';\nimport { b } from './b.js';\nlog('main ' + a + b);\n",
    'a.js': "import { c } from './c.js';\nlog('a');\nexport const a = c;\n",
    'b.js': "import { c } from './c.js';\nlog('b');\nexport const b = c + 1;\n",
    'c.js': "log('c');\nexport const c = 1;\n",
    'side.js': "log('side');\n",
    'unused.js': "log('never');\n",
  });
  assert.deepEqual(run(bundle(join(dir, 'main.js'))), ['c', 'a', 'side', 'b', 'main 12']);
});

test('bundler: one script runs the worker entry in a worker and the main entry elsewhere', () => {
  const dir = project({
    'main.js': "import { shared } from './shared.js';\nimport './dom.js';\nlog('main ' + shared);\n",
    'dom.js': "log('dom ' + typeof document);\n",
    'worker.js': "import { shared } from './shared.js';\nlog('worker ' + shared);\n",
    'shared.js': "log('shared');\nexport const shared = 7;\n",
  });
  const js = bundle(join(dir, 'main.js'), { workerEntry: join(dir, 'worker.js') });
  // On a page: the main entry, with the page's modules.
  assert.deepEqual(run(js, { document: {} }), ['shared', 'dom object', 'main 7']);
  // In a dedicated worker (no document, importScripts): only what the worker imports.
  assert.deepEqual(run(js, { importScripts() {} }), ['shared', 'worker 7']);
  // Neither (Node's vm, say): the main entry.
  assert.deepEqual(run(js), ['shared', 'dom undefined', 'main 7']);
});

test('bundler: the source module gives the script itself, which runs again as a worker', () => {
  const dir = project({
    'main.js': "import { appSource } from './source.js';\nlog(typeof appSource());\nglobalThis.src = appSource();\n",
    'source.js': 'export function appSource() {\n  return null;\n}\n',
    'worker.js': "log('in the worker');\n",
  });
  const js = bundle(join(dir, 'main.js'), { workerEntry: join(dir, 'worker.js'), sourceModule: join(dir, 'source.js') });
  const ctx = { log: () => {}, document: {} };
  vm.runInNewContext(js, ctx);
  const src = ctx.src;
  assert.match(src, /^\(function __app\(\) \{/);
  assert.deepEqual(run(src, { importScripts() {} }), ['in the worker']);
  assert.deepEqual(run(src, { document: {} }), ['string']);
  // Unbundled, the module says there is no source.
  assert.deepEqual(run(bundle(join(dir, 'main.js'))), ['object']);
});

// ---- the jobs -------------------------------------------------------------------------------

const points = (n, f) => Array.from({ length: n }, (_, i) => ({ x: i / 4, y: f(i / 4), s: null, off: false }));
const decay = points(40, (x) => 3 * Math.exp(-0.4 * x) + 1 + 0.01 * Math.sin(37 * x));

// Two fit results agree: the same numbers, and the same curve and bands at sample points.
function sameFit(a, b) {
  const plain = (r) => JSON.parse(JSON.stringify(r, (k, v) => (typeof v === 'function' || k === 'model' ? undefined : v)));
  assert.deepEqual(plain(a), plain(b));
  for (const x of [-1, 0, 0.7, 3, 9.5]) {
    assert.ok(Object.is(a.f(x), b.f(x)), `f(${x})`);
    if (a.meanVar) assert.ok(Object.is(a.meanVar(x), b.meanVar(x)), `meanVar(${x})`);
  }
}

test('jobs: a non-linear fit searches in the worker and finishes on the page, identically', () => {
  const rows = [{ id: 1, text: 'k = 0.5' }];
  const settings = { angle: 'rad' };
  for (const [fit, data] of [
    [newFit(2, '#000', 'exp'), decay],
    [newFit(2, '#000', 'custom', { custom: 'a e^(-b x) + c + k' }), decay],
    [newFit(2, '#000', 'logistic'), points(30, (x) => 5 / (1 + Math.exp(-1.3 * (x - 3))) + 0.02 * Math.cos(11 * x))],
    [newFit(2, '#000', 'sin'), points(60, (x) => 2 * Math.sin(1.7 * x + 0.4) + 0.5 + 0.01 * Math.sin(29 * x))],
  ]) {
    const set = newDataSet(1, '#000', 'D', data, { fits: [fit] });
    const state = { rows, settings, data: { sets: [set] } };
    const an = fitAnalysis(fit, rows, settings, state.data);
    assert.equal(isIterativeFit(an, fit), true, fit.model);
    const answer = runJob({ kind: 'fit', ...state, setId: 1, fitId: 2 });
    assert.deepEqual(Object.keys(answer), ['solution'], fit.model);
    assert.deepEqual(structuredClone(answer), answer, 'the answer can be sent between threads');
    const full = runFit(an, set, fit);
    const replayed = runFit(an, set, fit, { solution: answer.solution });
    sameFit(replayed, full);
  }
});

test('jobs: fits that stop before searching, and missing fits, answer plainly', () => {
  const settings = { angle: 'rad' };
  const tooFew = newDataSet(1, '#000', 'D', points(2, (x) => x), { fits: [newFit(2, '#000', 'logistic')] });
  const a = runJob({ kind: 'fit', rows: [], settings, data: { sets: [tooFew] }, setId: 1, fitId: 2 });
  assert.ok(a.error && /point/i.test(a.error.message), JSON.stringify(a));
  const bad = newDataSet(1, '#000', 'D', decay, { fits: [newFit(2, '#000', 'custom', { custom: 'a e^(' })] });
  assert.ok(runJob({ kind: 'fit', rows: [], settings, data: { sets: [bad] }, setId: 1, fitId: 2 }).error);
  const empty = newDataSet(1, '#000', 'D', decay, { fits: [newFit(2, '#000', 'custom', { custom: '' })] });
  assert.deepEqual(runJob({ kind: 'fit', rows: [], settings, data: { sets: [empty] }, setId: 1, fitId: 2 }), { empty: true });
  const line = newDataSet(1, '#000', 'D', decay, { fits: [newFit(2, '#000', 'line')] });
  assert.deepEqual(runJob({ kind: 'fit', rows: [], settings, data: { sets: [line] }, setId: 1, fitId: 2 }), { linear: true });
  assert.match(runJob({ kind: 'fit', rows: [], settings, data: { sets: [line] }, setId: 1, fitId: 9 }).error.message, /no longer there/);
  assert.match(runJob({ kind: 'nope' }).error.message, /Unknown job/);
});

test('jobs: Solve answers equal solving on the page, and can be sent between threads', () => {
  const rows = [{ id: 1, text: 'a = 2' }, { id: 2, text: 'f(x) = x^2' }];
  const settings = { angle: 'rad' };
  const data = { sets: [] };
  const an = analyse(rows, settings, data);
  const solve = (s) => runJob({
    kind: 'solve', rows, settings, data, solve: {
      mode: 'equation', equation: '', solveFor: '', given: {}, from: '', to: '', polynomial: '', system: ['', ''], ...s,
    },
  });
  const cases = [
    [solve({ equation: 'f(x) = a' }), solveEquation(an, 'f(x) = a', { solveFor: '', given: {}, from: '', to: '' })],
    [solve({ equation: 'P = m g h', solveFor: 'h', given: { P: '10', m: '2', g: '9.81' } }),
      solveEquation(an, 'P = m g h', { solveFor: 'h', given: { P: '10', m: '2', g: '9.81' }, from: '', to: '' })],
    [solve({ mode: 'polynomial', polynomial: '(x - 0.1)^4 (x + a)' }), solvePolynomial(an, '(x - 0.1)^4 (x + a)')],
    [solve({ mode: 'system', system: ['x^2 + y^2 = 4', 'y = x^2 - 1'] }), solveSystem(an, ['x^2 + y^2 = 4', 'y = x^2 - 1'])],
    [solve({ mode: 'system', system: ['x + y', ''] }), solveSystem(an, ['x + y', ''])],
  ];
  for (const [worker, page] of cases) {
    assert.deepEqual(worker, page);
    assert.deepEqual(structuredClone(worker), worker);
  }
});

// ---- the fit cache with a worker --------------------------------------------------------------

function fakeWorker() {
  const jobs = [];
  return {
    jobs,
    run(key, job, done) { jobs.push({ key, job, done }); },
    cancel(key) { jobs.push({ key, cancelled: true }); },
    // Answer the latest job for key the way the real worker would.
    answer(key) {
      const j = [...jobs].reverse().find((x) => x.key === key && !x.cancelled);
      j.done(runJob(j.job));
    },
  };
}

test('fit cache: non-linear fits wait for the worker, keeping the previous result meanwhile', () => {
  const worker = fakeWorker();
  let changes = 0;
  let starts = 0;
  let now = 1000;
  const fit = newFit(2, '#000', 'exp');
  const line = newFit(3, '#000', 'line');
  let set = newDataSet(1, '#000', 'D', decay, { fits: [fit, line] });
  let state = { rows: [], settings: { angle: 'rad' }, data: { sets: [set] } };
  const cache = createFitCache(runFit, {
    worker, getState: () => state, onChange: () => changes++, onStart: () => starts++, now: () => now,
  });
  const an = analyse([]);

  // The line fits straight away; the exponential is sent to the worker.
  assert.ok(cache.result(set, line, an).f);
  assert.deepEqual(cache.result(set, fit, an), { pending: 1000 });
  assert.equal(worker.jobs.length, 1);
  assert.equal(starts, 1);
  assert.equal(cache.isPending(2), true);
  // Asking again while it works doesn't send it again.
  now = 1100;
  assert.deepEqual(cache.result(set, fit, an), { pending: 1000 });
  assert.equal(worker.jobs.length, 1);

  // The answer arrives: the page is told, and the fit is finished from the solution.
  worker.answer('fit:2');
  assert.equal(changes, 1);
  const r = cache.result(set, fit, an);
  sameFit(r, runFit(an, set, fit));
  assert.equal(cache.isPending(2), false);
  assert.equal(cache.result(set, fit, an), r, 'then remembered');

  // New points: the old result stays, marked pending, until the new answer.
  set = { ...set, points: [...set.points, { x: 10, y: 1.1, s: null, off: false }] };
  state = { ...state, data: { sets: [set] } };
  now = 2000;
  const waiting = cache.result(set, fit, an);
  assert.equal(waiting.pending, 2000);
  assert.deepEqual(waiting.values, r.values);
  // Edited again before the worker answered: the first answer is no longer wanted.
  const older = worker.jobs[worker.jobs.length - 1];
  set = { ...set, points: set.points.slice(0, -1).concat([{ x: 10, y: 1.2, s: null, off: false }]) };
  state = { ...state, data: { sets: [set] } };
  cache.result(set, fit, an);
  older.done(runJob(older.job));
  assert.equal(changes, 1, 'a stale answer is dropped');
  worker.answer('fit:2');
  assert.equal(changes, 2);
  sameFit(cache.result(set, fit, an), runFit(an, set, fit));

  // A deleted fit's work is cancelled.
  set = { ...set, points: decay };
  state = { ...state, data: { sets: [set] } };
  cache.result(set, fit, an);
  cache.all({ data: { sets: [{ ...set, fits: [line] }] } }, an);
  assert.deepEqual(worker.jobs[worker.jobs.length - 1], { key: 'fit:2', cancelled: true });
  assert.equal(cache.isPending(2), false);
});

test('fit cache: answers that stop before searching become the result', () => {
  const worker = fakeWorker();
  const fit = newFit(2, '#000', 'logistic');
  const set = newDataSet(1, '#000', 'D', points(2, (x) => x), { fits: [fit] });
  const state = { rows: [], settings: { angle: 'rad' }, data: { sets: [set] } };
  const cache = createFitCache(runFit, { worker, getState: () => state });
  const an = analyse([]);
  assert.equal(typeof cache.result(set, fit, an).pending, 'number');
  worker.answer('fit:2');
  const r = cache.result(set, fit, an);
  assert.match(r.error.message, /needs at least 3 points/);
  assert.equal(r.pending, undefined);
});

// ---- the worker client -----------------------------------------------------------------------

function fakeThread() {
  const made = [];
  const create = () => {
    const w = {
      posted: [], terminated: false, onmessage: null, onerror: null,
      postMessage(m) { this.posted.push(m); },
      terminate() { this.terminated = true; },
      reply(answer) { const m = this.posted[this.posted.length - 1]; this.onmessage({ data: { id: m.id, answer } }); },
    };
    made.push(w);
    return w;
  };
  return { made, create };
}

test('worker client: one job at a time; a newer job with the same key replaces the older', () => {
  const t = fakeThread();
  const client = createWorkerClient({ createWorker: t.create });
  const got = [];
  client.run('solve', { n: 1 }, (a) => got.push(['solve', a]));
  client.run('fit:1', { n: 2 }, (a) => got.push(['fit', a]));
  assert.equal(t.made.length, 1);
  assert.deepEqual(t.made[0].posted.map((m) => m.job.n), [1], 'the fit waits for the solve');
  assert.equal(client.isBusy('fit:1'), true);
  // A newer Solve job while the first runs: the worker is stopped and started again.
  client.run('solve', { n: 3 }, (a) => got.push(['solve 2', a]));
  assert.equal(t.made[0].terminated, true);
  assert.equal(t.made.length, 2);
  // Jobs run in the order asked for: the fit, then the newer solve.
  assert.deepEqual(t.made[1].posted.map((m) => m.job.n), [2]);
  t.made[1].reply('fit answer');
  assert.deepEqual(t.made[1].posted.map((m) => m.job.n), [2, 3]);
  t.made[1].reply('solve answer');
  assert.deepEqual(got, [['fit', 'fit answer'], ['solve 2', 'solve answer']]);
  assert.equal(client.isBusy('solve'), false);
  // A waiting job that is replaced is simply dropped; a cancelled one is never run.
  client.run('fit:1', { n: 4 }, () => got.push('x'));
  client.run('fit:2', { n: 5 }, () => got.push('y'));
  client.run('fit:2', { n: 6 }, (a) => got.push(['fit 2', a]));
  client.cancel('fit:1');
  assert.equal(t.made.length, 3);
  assert.deepEqual(t.made[2].posted.map((m) => m.job.n), [6]);
  t.made[2].reply('ok');
  assert.deepEqual(got.slice(-1), [['fit 2', 'ok']]);
  assert.equal(client.onPage(), false);
});

test('worker client: without a worker, or when it fails, the work runs on the page', async () => {
  const solveJob = {
    kind: 'solve', rows: [], settings: {}, data: { sets: [] },
    solve: { mode: 'polynomial', polynomial: 'x^2 - 4', system: [] },
  };
  const expected = solvePolynomial(analyse([]), 'x^2 - 4');
  // No worker at all (an old browser): answered a moment later, on the page.
  const none = createWorkerClient({ createWorker: () => null });
  const a = await new Promise((done) => none.run('solve', solveJob, done));
  assert.deepEqual(a, expected);
  assert.equal(none.onPage(), true);
  // A worker that fails to load: what was running is done on the page instead.
  const t = fakeThread();
  const failing = createWorkerClient({ createWorker: t.create });
  const b = new Promise((done) => failing.run('solve', solveJob, done));
  t.made[0].onerror({ preventDefault() {} });
  assert.deepEqual(await b, expected);
  assert.equal(t.made[0].terminated, true);
  assert.equal(failing.onPage(), true);
  // A worker that can't even be made.
  const throwing = createWorkerClient({ createWorker: () => { throw new Error('blocked'); } });
  assert.deepEqual(await new Promise((done) => throwing.run('solve', solveJob, done)), expected);
});

test('"Working…" shows only once work has taken a moment', () => {
  assert.equal(showsWorking(null, 5000), false);
  assert.equal(showsWorking(undefined, 5000), false);
  assert.equal(showsWorking(1000, 1000 + WORKING_MS - 1), false);
  assert.equal(showsWorking(1000, 1000 + WORKING_MS), true);
});
