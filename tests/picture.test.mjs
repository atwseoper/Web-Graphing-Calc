// Phase 16 (D91): pictures of the rows that take long to draw, sampled and painted in the
// drawing worker (plot/picture.js, worker/jobs.js drawJob), the page's side of it
// (ui/graph/pictures.js), and the worker client's jobs that are never abandoned.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse } from '../src/js/expr/model.js';
import { createViewport, homeViewport, panBy, zoomAt, toWorld, toScreen } from '../src/js/plot/viewport.js';
import { contour, regionRects } from '../src/js/plot/implicit.js';
import { sampleCartesian } from '../src/js/plot/sample.js';
import { stemPoints } from '../src/js/plot/marks.js';
import {
  isBusy, sampleResult, samplePicture, packPicture, unpackPicture, paintPicture, viewKey, viewMap, movePicture,
  plainView, CELL, REGION_ALPHA, STRICT_DASH,
} from '../src/js/plot/picture.js';
import { drawJob, runJob } from '../src/js/worker/jobs.js';
import { createPictures, pictureKey } from '../src/js/ui/graph/pictures.js';
import { createWorkerClient } from '../src/js/ui/worker-client.js';
import { WORKING_MS } from '../src/js/ui/working.js';

const row = (id, text, extra = {}) => ({
  id, text, kind: 'expr', color: '#2d70b3', hidden: false, sequence: false, domainMin: '', domainMax: '', ...extra,
});
const vp0 = homeViewport(320, 240, {});
const plainLines = (lines) => lines.map((l) => ({ x: [...l.x], y: [...l.y], t: [...l.t] }));

// ---- plot/picture.js ------------------------------------------------------------------------

test('picture: busy rows are implicit curves, general inequalities and families', () => {
  const kinds = (text) => isBusy(analyse([{ text }]).rows[0]);
  assert.equal(kinds('x^2 + y^2 = 9'), true);
  assert.equal(kinds('sin(xy) > cos(x + y)'), true);
  assert.equal(kinds('x^2 + y^2 < 4'), true);
  assert.equal(kinds('y = [1, 2, 3] x'), true);
  assert.equal(kinds('y < x^2'), false, 'an inequality solved for y is filled from one curve');
  assert.equal(kinds('x > sin(y)'), false);
  assert.equal(kinds('y = x^2'), false);
  assert.equal(kinds('r = 2'), false);
  assert.equal(kinds('a = 3'), false);
  assert.equal(isBusy(null), false);
});

test('picture: sampled exactly as the page sampled these rows before Phase 16', () => {
  const an = analyse([
    { text: 'x^2 + y^2 = 9' }, { text: 'x^2 + y^2 < 4' }, { text: '0 < y < x' }, { text: 'y = [1, 2] x' }, { text: 'y = binompdf(10, [0.2, 0.5], x)' },
  ]);
  const [circle, disc, wedge, lines, stems] = an.rows;
  assert.deepEqual(samplePicture(circle, vp0, 1, CELL), { kind: 'implicit', lines: contour(circle.F, vp0, { cell: 4 }) });
  const d = samplePicture(disc, vp0, 1, 8);
  assert.equal(d.kind, 'region');
  assert.deepEqual(d.rects, regionRects(disc.test, vp0, { cell: 8 }));
  assert.deepEqual(d.edges, disc.edges.map((e) => ({ lines: contour(e.F, vp0, { cell: 8 }), strict: !!e.strict })));
  // Two comparisons: each edge is kept where the other one holds.
  const w = samplePicture(wedge, vp0, 1, CELL);
  assert.equal(w.edges.length, 2);
  assert.deepEqual(w.edges.map((e) => e.strict), [true, true]);
  assert.deepEqual(w.edges[0].lines, contour(wedge.edges[0].F, vp0, { cell: 4, keep: (x, y) => wedge.testExcept(0, x, y) }));
  const f = samplePicture(lines, vp0, 1, CELL);
  assert.deepEqual(f.members, lines.members.map((m) => sampleCartesian(m.f, vp0)));
  assert.deepEqual(f.discrete, [false, false]);
  const s = samplePicture(stems, vp0, 1, CELL);
  assert.deepEqual(s.members, stems.members.map((m) => stemPoints(m.f, vp0)));
  assert.deepEqual(s.discrete, [true, true]);
  assert.deepEqual(sampleResult(an.rows[0], vp0, 1, 8), contour(circle.F, vp0, { cell: 8 }));
});

test('picture: packing into typed arrays and back keeps every number', () => {
  const an = analyse([{ text: 'sin(xy) = 0.3' }, { text: '0 < y < x^2' }, { text: 'y = [1...4] sin(x)' }, { text: 'y = binompdf(6, [0.5, 0.9], x)' }]);
  for (const r of an.rows) {
    const pic = samplePicture(r, vp0, 1, CELL);
    const { packed, transfer } = packPicture(pic);
    assert.ok(transfer.length > 0 && transfer.every((b) => b instanceof ArrayBuffer));
    const back = unpackPicture(structuredClone(packed));
    if (pic.kind === 'implicit') assert.deepEqual(plainLines(back.lines), plainLines(pic.lines));
    if (pic.kind === 'family') {
      assert.deepEqual(back.members.map(plainLines), pic.members.map(plainLines));
      assert.deepEqual(back.discrete, pic.discrete);
    }
    if (pic.kind === 'region') {
      assert.deepEqual(back.rects, pic.rects);
      assert.deepEqual(back.edges.map((e) => ({ lines: plainLines(e.lines), strict: e.strict })), pic.edges.map((e) => ({ lines: plainLines(e.lines), strict: e.strict })));
    }
  }
  // Lines without t (a point) pack with t = 0.
  const { packed } = packPicture({ kind: 'implicit', lines: [{ x: [1, 2], y: [3, 4] }] });
  assert.deepEqual(plainLines(unpackPicture(packed).lines), [{ x: [1, 2], y: [3, 4], t: [0, 0] }]);
});

test('picture: moved to another view of the same axes, it lands where the curve is', () => {
  const r = analyse([{ text: 'x^2 + y^2 = 9' }]).rows[0];
  const pic = samplePicture(r, vp0, 1, CELL);
  for (const to of [panBy(vp0, 37, -12), zoomAt(vp0, 100, 80, 1.7, 0.6), { ...vp0, width: 400, height: 300 }]) {
    const moved = movePicture(pic, vp0, to);
    const l0 = pic.lines[0];
    const l1 = moved.lines[0];
    for (let i = 0; i < l0.x.length; i += 7) {
      const [wx, wy] = toWorld(vp0, l0.x[i], l0.y[i]);
      const [sx, sy] = toScreen(to, wx, wy);
      assert.ok(Math.abs(l1.x[i] - sx) < 1e-9 && Math.abs(l1.y[i] - sy) < 1e-9);
    }
  }
  assert.equal(movePicture(pic, vp0, { ...vp0 }), pic, 'the same view: nothing to move');
  // Log axes: moving works in axis coordinates, as panning does.
  const logVp = createViewport({ width: 300, height: 200, cx: 0.5, cy: 1, scaleX: 120, scaleY: 80, logX: true, logY: true });
  const m = viewMap(logVp, panBy(logVp, 20, 10));
  assert.deepEqual([m.ax, m.ay], [1, 1]);
  assert.ok(Math.abs(m.bx - 20) < 1e-9 && Math.abs(m.by - 10) < 1e-9);
  // A picture can't be moved between linear and log axes.
  assert.equal(viewMap(vp0, { ...vp0, logX: true }), null);
  assert.equal(movePicture(pic, vp0, { ...vp0, logY: true }), null);
  // Regions: rectangles scale with the view.
  const reg = { kind: 'region', rects: [[10, 20, 30, 4]], edges: [] };
  const z = zoomAt(vp0, 0, 0, 2);
  const mz = viewMap(vp0, z);
  assert.deepEqual([mz.ax, mz.ay], [2, 2]);
  assert.deepEqual(movePicture(reg, vp0, z).rects, [[2 * 10 + mz.bx, 2 * 20 + mz.by, 60, 8]]);
});

test('picture: views are told apart by every field, the grid cell and the pixel density', () => {
  const k = viewKey(vp0, 4, 2);
  assert.equal(viewKey({ ...vp0 }, 4, 2), k);
  assert.notEqual(viewKey(vp0, 8, 2), k);
  assert.notEqual(viewKey(vp0, 4, 3), k);
  assert.notEqual(viewKey({ ...vp0, cx: vp0.cx + 1e-12 }, 4, 2), k);
  assert.notEqual(viewKey({ ...vp0, logY: true }, 4, 2), k);
  assert.deepEqual(Object.keys(plainView({ ...vp0, extra: 1 })).sort(), ['cx', 'cy', 'height', 'logX', 'logY', 'scaleX', 'scaleY', 'width']);
});

// A canvas context that records what is drawn.
function recorder() {
  const calls = [];
  const state = { globalAlpha: 1 };
  const ctx = new Proxy(state, {
    get(t, p) {
      if (p in t) return t[p];
      return (...args) => calls.push([p, ...args.map((a) => (Array.isArray(a) ? [...a] : a))]);
    },
    set(t, p, v) {
      calls.push([`=${String(p)}`, Array.isArray(v) ? [...v] : v]);
      t[p] = v;
      return true;
    },
  });
  return { ctx, calls };
}

test('picture: painted as the graph painted these rows before Phase 16, faded on request', () => {
  const pic = { kind: 'region', rects: [[0, 0, 5, 4]], edges: [{ lines: [{ x: [0, 1], y: [0, 1], t: [0, 0] }], strict: true }] };
  const { ctx, calls } = recorder();
  paintPicture(ctx, vp0, pic, '#c74440');
  assert.deepEqual(calls.filter((c) => c[0] === '=globalAlpha').map((c) => c[1]), [REGION_ALPHA, 1]);
  assert.deepEqual(calls.find((c) => c[0] === 'setLineDash'), ['setLineDash', STRICT_DASH]);
  assert.deepEqual(calls.find((c) => c[0] === 'rect'), ['rect', 0, 0, 5, 4]);
  const faded = recorder();
  paintPicture(faded.ctx, vp0, pic, '#c74440', 0.35);
  assert.deepEqual(faded.calls.filter((c) => c[0] === '=globalAlpha').map((c) => c[1]), [REGION_ALPHA * 0.35, 0.35]);
  // A family: one shade per member, darker to lighter; discrete members as stems with dots.
  const fam = recorder();
  paintPicture(fam.ctx, vp0, {
    kind: 'family',
    members: [[{ x: [0, 50], y: [0, 50], t: [0, 0] }], [{ x: [40], y: [10], t: [1] }, { x: [60], y: [20], t: [2] }]],
    discrete: [false, true],
  }, '#2d70b3');
  const strokes = fam.calls.filter((c) => c[0] === '=strokeStyle').map((c) => c[1]);
  assert.equal(strokes.length, 2);
  assert.notEqual(strokes[0], strokes[1]);
  assert.ok(fam.calls.some((c) => c[0] === 'arc'), 'stems far enough apart get dots');
});

// ---- the drawing job (worker/jobs.js) ---------------------------------------------------------

test('drawing job: the picture of one row, painted where it can be, with its Σ/Π work', () => {
  const rows = [row(1, 'a = 2'), row(2, 'x^2 + y^2 = a^2'), row(3, 'y = x'), row(4, 'sum(sin(k x), k, 1, 10^6) + x^2 + y^2 = 0')];
  const job = (index, extra = {}) => ({
    kind: 'draw', rows, settings: { angle: 'rad' }, data: null, aid: null, index, vp: plainView(vp0), cell: 4, paint: null, ...extra,
  });
  const a = runJob(job(1));
  const expected = samplePicture(analyse(rows).rows[1], vp0, 1, 4);
  assert.deepEqual(plainLines(unpackPicture(a.picture).lines), plainLines(expected.lines));
  assert.deepEqual(a.work, { exceeded: false, tooMany: false });
  assert.equal(a.bitmap, null, 'no OffscreenCanvas in Node');
  assert.ok(a.transfer.length >= 4);
  // Not a busy row: nothing.
  assert.equal(runJob(job(2)).picture, null);
  // A row whose Σ/Π work runs out isn't drawn, and says so.
  const out = drawJob(job(3));
  assert.equal(out.picture, null);
  assert.equal(out.work.exceeded, true);
  // Painting asked for where there's no OffscreenCanvas: the picture alone.
  assert.equal(drawJob(job(1, { paint: { color: '#000', dpr: 2, pw: 640, ph: 480 } })).bitmap, null);
});

test('drawing job: in a worker with an OffscreenCanvas, painted on an image the size of the canvas', () => {
  const made = [];
  const paintJob = {
    kind: 'draw', rows: [row(1, 'x^2 + y^2 = 9', { color: '#388c46' })], settings: {}, data: null, aid: null, index: 0, vp: plainView(vp0), cell: 4, paint: { color: '#388c46', dpr: 2, pw: 640, ph: 480 },
  };
  globalThis.OffscreenCanvas = class {
    constructor(w, h) {
      this.w = w;
      this.h = h;
      this.rec = recorder();
      made.push(this);
    }

    getContext() { return this.rec.ctx; }

    transferToImageBitmap() { return { w: this.w, h: this.h, close() {} }; }
  };
  try {
    // On the page (no worker could be started): the graph paints it, as before.
    assert.equal(drawJob(paintJob).bitmap, null);
    globalThis.WorkerGlobalScope = class {};
    const a = drawJob(paintJob);
    assert.deepEqual([a.bitmap.w, a.bitmap.h], [640, 480]);
    assert.ok(a.transfer.includes(a.bitmap));
    const { calls } = made[0].rec;
    assert.deepEqual(calls[0], ['setTransform', 2, 0, 0, 2, 0, 0]);
    assert.ok(calls.some((c) => c[0] === '=strokeStyle' && c[1] === '#388c46'));
  } finally {
    delete globalThis.OffscreenCanvas;
    delete globalThis.WorkerGlobalScope;
  }
});

test('drawing job: the analysis is kept while the page says it is the same one', () => {
  const vp = plainView(vp0);
  const first = drawJob({ rows: [row(1, 'x^2 + y^2 = 4')], settings: {}, aid: 9001, index: 0, vp, cell: 8 });
  // Same aid: the rows sent aren't analysed again (the page only reuses an aid for the same analysis).
  const again = drawJob({ rows: [row(1, 'x y = 1')], settings: {}, aid: 9001, index: 0, vp, cell: 8 });
  assert.deepEqual(plainLines(unpackPicture(again.picture).lines), plainLines(unpackPicture(first.picture).lines));
  const other = drawJob({ rows: [row(1, 'x y = 1')], settings: {}, aid: 9002, index: 0, vp, cell: 8 });
  assert.notDeepEqual(plainLines(unpackPicture(other.picture).lines), plainLines(unpackPicture(first.picture).lines));
});

// ---- the worker client, never abandoning a job ------------------------------------------------

function fakeThread() {
  const made = [];
  const create = () => {
    const w = {
      posted: [], terminated: false, onmessage: null, onerror: null,
      postMessage(m) { this.posted.push(m); },
      terminate() { this.terminated = true; },
      reply(answer, k = this.posted.length - 1) { this.onmessage({ data: { id: this.posted[k].id, answer } }); },
    };
    made.push(w);
    return w;
  };
  return { made, create };
}

test('worker client (drawing): a running job is finished, its answer given, then the newer one runs', () => {
  const t = fakeThread();
  const client = createWorkerClient({ createWorker: t.create, abandon: false });
  const got = [];
  client.run('draw:1', { n: 1 }, (a) => got.push(['1', a]));
  client.run('draw:1', { n: 2 }, (a) => got.push(['2', a]));
  client.run('draw:1', { n: 3 }, (a) => got.push(['3', a]));
  assert.equal(t.made.length, 1);
  assert.equal(t.made[0].terminated, false, 'never stopped for a newer job');
  assert.deepEqual(t.made[0].posted.map((m) => m.job.n), [1]);
  t.made[0].reply('one');
  // Job 2 was replaced while waiting; job 3 runs next.
  assert.deepEqual(t.made[0].posted.map((m) => m.job.n), [1, 3]);
  t.made[0].reply('three');
  assert.deepEqual(got, [['1', 'one'], ['3', 'three']]);
  // Cancelled while running: it finishes, but nobody hears its answer.
  client.run('draw:2', { n: 4 }, (a) => got.push(['4', a]));
  client.run('draw:3', { n: 5 }, (a) => got.push(['5', a]));
  client.cancel('draw:2');
  assert.equal(client.isBusy('draw:2'), false);
  assert.equal(t.made[0].terminated, false);
  t.made[0].reply('four');
  t.made[0].reply('five');
  assert.deepEqual(got.slice(2), [['5', 'five']]);
});

test('worker client (drawing): a worker that fails hands its jobs to the page, newest first', async () => {
  const t = fakeThread();
  const client = createWorkerClient({ createWorker: t.create, abandon: false });
  const rows = [row(1, 'x^2 + y^2 = 9')];
  const job = (cell) => ({
    kind: 'draw', rows, settings: {}, data: null, aid: null, index: 0, vp: plainView(vp0), cell, paint: null,
  });
  const got = [];
  const done = new Promise((resolve) => {
    client.run('draw:1', job(8), () => got.push('old'));
    client.run('draw:1', job(4), (a) => {
      got.push('new');
      resolve(a);
    });
  });
  t.made[0].onerror({ preventDefault() {} });
  const a = await done;
  assert.deepEqual(got, ['new'], 'the older job is replaced by the newer one, not run as well');
  assert.equal(client.onPage(), true);
  assert.equal(unpackPicture(a.picture).kind, 'implicit');
});

// ---- the page's pictures (ui/graph/pictures.js) ----------------------------------------------

function harness() {
  const jobs = [];
  const cancelled = [];
  const client = {
    run(key, job, done) { jobs.push({ key, job, done }); },
    cancel(key) { cancelled.push(key); },
  };
  let t = 1000;
  const timers = [];
  let changes = 0;
  const pics = createPictures({
    client,
    now: () => t,
    onChange: () => { changes++; },
    schedule: (fn, ms) => { timers.push({ fn, at: t + ms }); return timers.length; },
    unschedule: () => {},
  });
  return {
    pics,
    jobs,
    cancelled,
    advance(ms) {
      t += ms;
      for (const tm of timers.splice(0)) if (tm.at <= t) tm.fn(); else timers.push(tm);
    },
    changes: () => changes,
    answer(k, extra = {}) {
      // Work the job out as the worker would.
      const { job, done } = jobs[k];
      done({ ...drawJob(job), bitmap: extra.bitmap ?? null });
    },
  };
}
const frameOf = (state, extra = {}) => ({
  state, analysis: analyse(state.rows, state.settings), angleFactor: 1, dpr: 1, pw: 320, ph: 240, interacting: false, sync: false, keep: true, ...extra,
});

test('pictures: asked of the worker once, drawn when they arrive, kept for the same view', () => {
  const h = harness();
  const state = { rows: [row(1, 'x^2 + y^2 = 9'), row(2, 'y = x')], settings: { angle: 'rad' }, data: { sets: [] } };
  const frame = frameOf(state);
  const r = frame.analysis.rows[0];
  assert.equal(h.pics.get(state.rows[0], r, 0, vp0, 4, frame), null, 'nothing yet');
  assert.equal(h.jobs.length, 1);
  const { job, key } = h.jobs[0];
  assert.equal(key, 'draw:1');
  assert.deepEqual([job.kind, job.index, job.cell, job.data], ['draw', 0, 4, null]);
  assert.deepEqual(job.paint, {
    color: '#2d70b3', dpr: 1, pw: 320, ph: 240,
  });
  assert.equal(h.pics.get(state.rows[0], r, 0, vp0, 4, frame), null);
  assert.equal(h.jobs.length, 1, 'not asked twice');
  const bitmap = { closed: false, close() { this.closed = true; } };
  h.answer(0, { bitmap });
  assert.equal(h.changes(), 1);
  const got = h.pics.get(state.rows[0], r, 0, vp0, 4, frame);
  assert.equal(got.fresh, true);
  assert.equal(got.bitmap, bitmap);
  assert.deepEqual(got.map, {
    ax: 1, bx: 0, ay: 1, by: 0,
  });
  assert.deepEqual(plainLines(got.picture().lines), plainLines(contour(r.F, vp0, { cell: 4 })));
  // The same view again (a trace, a selection): nothing new is asked.
  h.pics.get(state.rows[0], r, 0, { ...vp0 }, 4, frame);
  assert.equal(h.jobs.length, 1);
});

test('pictures: a pan moves the last picture until the new one comes; a different cell is a new picture', () => {
  const h = harness();
  const state = { rows: [row(1, 'x^2 + y^2 = 9')], settings: {}, data: { sets: [] } };
  const frame = frameOf(state);
  const r = frame.analysis.rows[0];
  h.pics.get(state.rows[0], r, 0, vp0, 4, frame);
  h.answer(0);
  const vp1 = panBy(vp0, 30, 5);
  const moving = h.pics.get(state.rows[0], r, 0, vp1, 8, { ...frame, interacting: true });
  assert.equal(h.jobs.length, 2);
  assert.equal(h.jobs[1].job.cell, 8);
  assert.deepEqual([moving.fresh, moving.sameKey, moving.fade], [false, true, false]);
  assert.deepEqual([moving.map.ax, moving.map.bx, moving.map.ay, moving.map.by], [1, 30, 1, 5]);
  assert.deepEqual(plainLines(moving.picture().lines), plainLines(movePicture(samplePicture(r, vp0, 1, 4), vp0, vp1).lines));
  // Still moving long after: never faded.
  h.advance(1000);
  assert.equal(h.pics.get(state.rows[0], r, 0, vp1, 8, { ...frame, interacting: true }).fade, false);
  assert.deepEqual([...h.pics.working(true)], []);
  // Stopped: the fine picture is asked for; faded once it has waited WORKING_MS.
  const still = h.pics.get(state.rows[0], r, 0, vp1, 4, frame);
  assert.equal(still.fade, false);
  assert.equal(h.jobs.length, 3);
  h.advance(WORKING_MS);
  assert.equal(h.pics.get(state.rows[0], r, 0, vp1, 4, frame).fade, true);
  assert.deepEqual([...h.pics.working()], [1]);
  // The coarse picture arrives (still out of date: faded), then the fine one.
  h.answer(1);
  assert.equal(h.pics.get(state.rows[0], r, 0, vp1, 4, frame).fade, true);
  h.answer(2);
  const done = h.pics.get(state.rows[0], r, 0, vp1, 4, frame);
  assert.deepEqual([done.fresh, done.fade], [true, false]);
  assert.deepEqual([...h.pics.working()], []);
  // Turning an axis to log: the old picture can't be placed.
  assert.equal(h.pics.get(state.rows[0], r, 0, { ...vp1, logX: true }, 4, frame), null);
});

test('pictures: editing a row shows its old picture, untraceable, until the new one comes', () => {
  const h = harness();
  const rows = [row(1, 'x^2 + y^2 = 9'), row(2, 'x y = a'), row(3, 'a = 2'), row(4, 'y = x')];
  let state = { rows, settings: {}, data: { sets: [] } };
  let frame = frameOf(state);
  for (const i of [0, 1]) h.pics.get(rows[i], frame.analysis.rows[i], i, vp0, 4, frame);
  h.answer(0);
  h.answer(1);
  // Typing into the circle.
  const edited = row(1, 'x^2 + y^2 = 10');
  state = { ...state, rows: [edited, ...rows.slice(1)] };
  frame = frameOf(state);
  const got = h.pics.get(edited, frame.analysis.rows[0], 0, vp0, 4, frame);
  assert.deepEqual([got.fresh, got.sameKey], [false, false]);
  assert.equal(h.jobs.length, 3);
  // The other row doesn't use the circle: still fresh, nothing asked.
  assert.equal(h.pics.get(rows[1], frame.analysis.rows[1], 1, vp0, 4, frame).fresh, true);
  assert.equal(h.jobs.length, 3);
  // Changing a definition it uses: asked again.
  state = { ...state, rows: [edited, rows[1], row(3, 'a = 3'), rows[3]] };
  frame = frameOf(state);
  assert.equal(h.pics.get(rows[1], frame.analysis.rows[1], 1, vp0, 4, frame).fresh, false);
  assert.equal(h.jobs.length, 4);
  // Typing in a row nobody uses changes nothing.
  state = { ...state, rows: [edited, rows[1], row(3, 'a = 3'), row(4, 'y = 2x')] };
  frame = frameOf(state);
  h.answer(3);
  assert.equal(h.pics.get(rows[1], frame.analysis.rows[1], 1, vp0, 4, frame).fresh, true);
});

test('pictures: back to what is shown, the picture asked for meanwhile is dropped', () => {
  const h = harness();
  const r1 = row(1, 'x^2 + y^2 = 9');
  let frame = frameOf({ rows: [r1], settings: {}, data: { sets: [] } });
  h.pics.get(r1, frame.analysis.rows[0], 0, vp0, 4, frame);
  h.answer(0);
  const typed = row(1, 'x^2 + y^2 = 91');
  frame = frameOf({ rows: [typed], settings: {}, data: { sets: [] } });
  h.pics.get(typed, frame.analysis.rows[0], 0, vp0, 4, frame);
  // Backspace: the shown picture is right again.
  frame = frameOf({ rows: [r1], settings: {}, data: { sets: [] } });
  assert.equal(h.pics.get(r1, frame.analysis.rows[0], 0, vp0, 4, frame).fresh, true);
  assert.deepEqual(h.cancelled, ['draw:1']);
  // The client drops the cancelled job's answer; should it come anyway, it is let go.
  const bitmap = { closed: false, close() { this.closed = true; } };
  h.jobs[1].done({ ...drawJob(h.jobs[1].job), bitmap });
  assert.equal(bitmap.closed, true);
  assert.equal(h.pics.get(r1, frame.analysis.rows[0], 0, vp0, 4, frame).fresh, true);
});

test('pictures: hidden rows stop asking, deleted rows lose their pictures', () => {
  const h = harness();
  const r1 = row(1, 'x^2 + y^2 = 9');
  const frame = frameOf({ rows: [r1], settings: {}, data: { sets: [] } });
  const bitmap = { closed: false, close() { this.closed = true; } };
  h.pics.get(r1, frame.analysis.rows[0], 0, vp0, 4, frame);
  h.answer(0, { bitmap });
  h.pics.get(r1, frame.analysis.rows[0], 0, panBy(vp0, 9, 9), 4, frame);
  // Hidden: the job is cancelled, the picture kept.
  h.pics.endFrame(new Set(), new Set([1]));
  assert.deepEqual(h.cancelled, ['draw:1']);
  assert.equal(bitmap.closed, false);
  assert.equal(h.pics.get(r1, frame.analysis.rows[0], 0, vp0, 4, frame).fresh, true);
  // Deleted (or now drawn another way): gone.
  h.pics.endFrame(new Set(), new Set());
  assert.equal(bitmap.closed, true);
  assert.equal(h.pics.get(r1, frame.analysis.rows[0], 0, vp0, 4, frame), null);
});

test('pictures: with no worker, or for an exported image, worked out at once', () => {
  const h = harness();
  const r1 = row(1, 'y = sum(k, k, 1, 10^6) + 0 x + [1, 2]');
  const big = row(2, 'x^2 + y^2 = 9');
  const frame = frameOf({ rows: [r1, big], settings: {}, data: { sets: [] } }, { sync: true });
  const got = h.pics.get(big, frame.analysis.rows[1], 1, vp0, 4, frame);
  assert.deepEqual([got.fresh, got.bitmap], [true, null]);
  assert.deepEqual(plainLines(got.picture().lines), plainLines(contour(frame.analysis.rows[1].F, vp0, { cell: 4 })));
  assert.equal(h.jobs.length, 0);
  // Kept: the next frame doesn't work it out again.
  assert.equal(h.pics.get(big, frame.analysis.rows[1], 1, vp0, 4, { ...frame, sync: false }).fresh, true);
  // An exported image at another density isn't kept.
  h.pics.get(big, frame.analysis.rows[1], 1, vp0, 4, { ...frame, dpr: 3, keep: false });
  assert.equal(h.pics.get(big, frame.analysis.rows[1], 1, vp0, 4, { ...frame, sync: false }).fresh, true);
});

test('pictures: keys follow the row, its definitions (sequence starts too), settings and data', () => {
  const an = (rows, settings = {}) => analyse(rows, settings, { sets: [] });
  const base = [{ text: 'x^2 + y^2 = a' }, { text: 'a = 2' }, { text: 'u(n) = u(n - 1) + 1' }, { text: 'u(0) = 1' }, { text: 'y = [1...3] u(2) x' }];
  const k = (rows, i, settings, dataId = 1, extra = {}) => pictureKey(row(1, rows[i].text, extra), i, an(rows, settings), settings, dataId);
  const k0 = k(base, 0, {});
  assert.notEqual(k(base, 0, {}, 1, { color: '#000000' }), k0, 'the colour (the worker paints it)');
  assert.notEqual(k([base[0], { text: 'a = 3' }, ...base.slice(2)], 0, {}), k0);
  assert.equal(k([...base.slice(0, 3), { text: 'u(0) = 5' }, base[4]], 0, {}), k0);
  assert.notEqual(k(base, 0, { angle: 'deg' }), k0);
  const f0 = k(base, 4, {});
  assert.notEqual(k([...base.slice(0, 3), { text: 'u(0) = 5' }, base[4]], 4, {}), f0, 'a sequence start the family uses');
  assert.notEqual(k(base, 4, { listIndex: '0' }), f0);
  assert.equal(k(base, 4, {}, 7), f0, 'no data columns: the data sets do not matter');
  const cols = [{ text: 'y = D.x x' }];
  assert.notEqual(k(cols, 0, {}, 7), k(cols, 0, {}, 8));
  assert.notEqual(k(base, 0, {}, 1, { domainMin: '1' }), k0);
  assert.notEqual(k(base, 0, {}, 1, { sequence: true }), k0);
  // The text form (fits' custom models) follows sequence starts too.
  const seqRows = (start) => [{ text: 'u(n) = 2u(n - 1)' }, { text: `u(0) = ${start}` }];
  assert.notEqual(an(seqRows(1)).dependencyKey('u(3) x'), an(seqRows(2)).dependencyKey('u(3) x'));
  assert.equal(an(seqRows(1)).dependencyKey('3 x'), an(seqRows(2)).dependencyKey('3 x'));
});

test('pictures: a job carries the data only when a row uses a data set’s columns', () => {
  const h = harness();
  const data = { sets: [{ id: 1, name: 'D', x: [1, 2], y: [3, 4] }] };
  const rows = [row(1, 'x^2 + y^2 = 9')];
  let frame = frameOf({ rows, settings: {}, data });
  h.pics.get(rows[0], frame.analysis.rows[0], 0, vp0, 4, frame);
  assert.equal(h.jobs[0].job.data, null);
  const rows2 = [row(1, 'x^2 + y^2 = 9'), row(2, 'L = D.x')];
  frame = frameOf({ rows: rows2, settings: {}, data });
  h.pics.get(rows2[0], frame.analysis.rows[0], 0, panBy(vp0, 1, 0), 4, frame);
  assert.equal(h.jobs[1].job.data, data);
  assert.notEqual(h.jobs[1].job.aid, h.jobs[0].job.aid);
});
