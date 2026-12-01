// The built-in examples gallery (Phase 10b, D73). Pure module – no DOM access.
//
// The examples are project files in src/examples/, listed in order in
// src/examples/index.json as { file, title, description, frame: [xMin, xMax, yMin, yMax],
// equal? }. The build inlines the list with each project as
//   <script type="application/json" id="examples-data">[{ …entry, project }, …]</script>
// (the development server serves the files, and the page fetches them instead).
// Opening an example replaces the current work as one undoable step, with no trust
// dialog: the user chose it, and it ships with the app (D47).
import { openProject } from './share.js';

export const MAX_TITLE = 40;
export const MAX_DESCRIPTION = 160;

const str = (v) => (typeof v === 'string' ? v.trim() : '');

// Check the inlined (or fetched) list. Entries that aren't usable are left out.
export function parseExamples(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const e of raw) {
    if (!e || typeof e !== 'object' || !e.project || typeof e.project !== 'object') continue;
    const id = str(e.file).replace(/\.json$/i, '') || str(e.id);
    const title = str(e.title).slice(0, MAX_TITLE);
    if (!id || !title || seen.has(id)) continue;
    const frame = Array.isArray(e.frame) && e.frame.length === 4 && e.frame.every(Number.isFinite)
      && e.frame[1] > e.frame[0] && e.frame[3] > e.frame[2] ? e.frame.slice() : null;
    seen.add(id);
    out.push({
      id, file: `${id}.json`, title, description: str(e.description).slice(0, MAX_DESCRIPTION), frame, equal: e.equal === true, project: e.project,
    });
  }
  return out;
}

// The state after opening an example: { state, shifted } or { error } (as openProject).
export function openExample(current, example) {
  return openProject(current, JSON.stringify(example.project));
}

// A view showing `frame` on a canvas of width × height pixels: the same scale on both axes
// when `equal` (circles look round), otherwise each axis filled. Leaves a 10% margin.
export function frameView(frame, width, height, equal = false) {
  const [x0, x1, y0, y1] = frame;
  const pad = 1.2;
  let scaleX = width / ((x1 - x0) * pad);
  let scaleY = height / ((y1 - y0) * pad);
  if (equal) scaleX = scaleY = Math.min(scaleX, scaleY);
  return {
    cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, scaleX, scaleY, logX: false, logY: false,
  };
}
