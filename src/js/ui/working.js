// "Working…" (Phase 14c, D84): while a fit or a Solve answer is being worked out in the
// Web Worker, the previous result stays on screen, and it is faded with a small
// "Working…" label once the work has taken WORKING_MS. Quick answers never flicker.
export const WORKING_MS = 200;

// Has work that started at `since` (Date.now() time; null: not working) been going long
// enough to say so?
export function showsWorking(since, now = Date.now()) {
  return since !== null && since !== undefined && since !== false && now - since >= WORKING_MS;
}
