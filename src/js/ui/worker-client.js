// The page's side of the Web Worker (Phase 14c, D89): heavy work (non-linear fits and
// the Solve tab) runs there, so typing never waits for it.
//
// run(key, job, done): the job (worker/jobs.js) runs in the worker, and done(answer) is
// called with its answer, later. A newer job with the same key replaces an older one:
// one still waiting is dropped, and one already running is abandoned (the worker is
// stopped and started again, so the newer job doesn't wait for it). Jobs run one at a
// time, in the order they were asked for.
//
// With { abandon: false } (the drawing worker, Phase 16, D91) a running job is never
// abandoned: the newer one waits for it, and the older answer is still given to its done,
// since a picture a moment old is better than none. Starting a worker means loading the
// whole script again, which would cost more than most drawing jobs.
//
// The worker is started from a blob of the page's own script (worker/source.js), so the
// page stays one file; unbundled, in development, from js/worker/entry.js as a module
// worker. Where no worker can be started, or it fails, jobs run on the page instead, a
// moment later, as they did before Phase 14c.
import { appSource } from '../worker/source.js';
import { runJob } from '../worker/jobs.js';

export function createWorkerClient({ createWorker = defaultWorker, abandon = true } = {}) {
  let worker = null;
  let broken = false;
  let nextId = 1;
  const waiting = new Map(); // key -> { id, job, done }, in the order asked for
  let running = null; // { key, id, job, done, dropped? }

  function start() {
    if (worker || broken) return;
    try {
      worker = createWorker();
    } catch {
      worker = null;
    }
    if (!worker) {
      broken = true;
      return;
    }
    worker.onmessage = (e) => {
      const { id, answer } = e.data || {};
      if (!running || running.id !== id) return; // abandoned
      const { done, dropped } = running;
      running = null;
      if (!dropped) done(answer);
      pump();
    };
    // A worker that can't load (a browser that refuses blob workers, say) or that fails:
    // from now on everything runs on the page, starting with what was running.
    worker.onerror = (e) => {
      if (e && e.preventDefault) e.preventDefault();
      stop();
      broken = true;
      if (running) {
        // Again on the page, unless nobody wants its answer or a newer job replaces it.
        if (!running.dropped && !waiting.has(running.key)) waiting.set(running.key, running);
        running = null;
      }
      pump();
    };
  }

  function stop() {
    if (worker) worker.terminate();
    worker = null;
  }

  function pump() {
    if (running || !waiting.size) return;
    const [key, item] = waiting.entries().next().value;
    waiting.delete(key);
    running = { key, ...item };
    start();
    if (broken) {
      // On the page, after the current event, so the caller's render isn't re-entered.
      const job = running;
      setTimeout(() => {
        if (running !== job) return;
        running = null;
        if (job.dropped) {
          pump();
          return;
        }
        let answer;
        try {
          answer = runJob(job.job);
        } catch (err) {
          answer = { error: { message: String(err && err.message ? err.message : err), start: -1, end: -1 } };
        }
        job.done(answer);
        pump();
      }, 0);
      return;
    }
    worker.postMessage({ id: running.id, job: running.job });
  }

  function run(key, job, done) {
    if (abandon && running && running.key === key) {
      // The answer to the older job isn't wanted any more: don't wait for it.
      running = null;
      if (!broken) stop();
    }
    waiting.delete(key);
    waiting.set(key, { id: nextId++, job, done });
    pump();
  }

  // Forget a job (its fit or Solve result was deleted or isn't needed).
  function cancel(key) {
    waiting.delete(key);
    if (running && running.key === key) {
      if (!abandon) {
        running.dropped = true; // let it finish, but nobody hears its answer
        return;
      }
      running = null;
      if (!broken) stop();
      pump();
    }
  }

  return {
    run,
    cancel,
    isBusy: (key) => (running && running.key === key && !running.dropped) || waiting.has(key),
    onPage: () => broken,
  };
}

// The blob's address is made once and kept: the worker is started again whenever a
// running job is abandoned.
let blobUrl = null;
function defaultWorker() {
  if (typeof Worker === 'undefined') return null;
  if (!blobUrl) {
    const src = appSource();
    if (!src) return new Worker('js/worker/entry.js', { type: 'module' });
    blobUrl = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
  }
  return new Worker(blobUrl);
}
