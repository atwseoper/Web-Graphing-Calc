// The Web Worker's entry (Phase 14c, D89): runs the jobs the page sends (worker/jobs.js)
// and sends back each answer with its id. An answer's `transfer` buffers (a drawing job's
// picture, Phase 16) are handed over rather than copied. The page starts it from a blob
// of the bundled script (worker/source.js), which runs this entry instead of main.js
// inside a worker.
import { runJob } from './jobs.js';

self.addEventListener('message', (e) => {
  const { id, job } = e.data || {};
  let answer;
  try {
    answer = runJob(job);
  } catch (err) {
    answer = { error: { message: String(err && err.message ? err.message : err), start: -1, end: -1 } };
  }
  const transfer = answer && answer.transfer;
  if (transfer) delete answer.transfer;
  self.postMessage({ id, answer }, transfer || []);
});
