// "Working…" (Phase 14c, D84): while a fit or a Solve answer is being worked out in the
// Web Worker, the previous result stays on screen, and it is faded with a small
// "Working…" label once the work has taken WORKING_MS. Quick answers never flicker. The
// same goes for the pictures of rows that take long to draw (Phase 16, D91).
export const WORKING_MS = 200;
// How strongly something waiting for its new result is drawn on the graph: a fit's previous
// curve (D84), and a row's previous picture (Phase 16, D91).
export const PENDING_ALPHA = 0.35;

// Has work that started at `since` (Date.now() time; null: not working) been going long
// enough to say so?
export function showsWorking(since, now = Date.now()) {
  return since !== null && since !== undefined && since !== false && now - since >= WORKING_MS;
}
