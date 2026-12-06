// Editing the digitiser's markers (Phase 13c, D80): undo and redo, which reference marker
// comes next, hitting, moving and nudging markers, and what a press on a marker or the
// end of a gesture does. Pure, so it can be tested in Node; ui/digitiser.js keeps the
// image, the view and the pointers, and calls these.

export const MAX_POINTS = 2000;
export const UNDO_LIMIT = 200;
export const HIT_MOUSE = 16; // px
export const HIT_TOUCH = 28; // px

// An undo history of snapshots (any value). push records the state before a change and
// clears redo; undo and redo take the current state and give the one to restore, or null.
export function createUndoHistory(limit = UNDO_LIMIT) {
  let undoStack = [];
  let redoStack = [];
  return {
    push(snap) {
      undoStack.push(snap);
      if (undoStack.length > limit) undoStack.shift();
      redoStack = [];
    },
    // Forget the last push (a change that turned out not to happen).
    drop() {
      undoStack.pop();
    },
    undo(current) {
      if (!undoStack.length) return null;
      redoStack.push(current);
      return undoStack.pop();
    },
    redo(current) {
      if (!redoStack.length) return null;
      undoStack.push(current);
      return redoStack.pop();
    },
    get canUndo() { return undoStack.length > 0; },
    get canRedo() { return redoStack.length > 0; },
  };
}

// After placing the reference `active`, the next one to place: the first unplaced one
// after it in order, wrapping round; null when all are placed.
export function nextReference(order, placed, active) {
  const i = order.indexOf(active);
  return [...order.slice(i + 1), ...order.slice(0, i)].find((k) => !placed[k]) || null;
}

// A marker position moved by (dx, dy) image pixels, kept on the image.
export function moveWithin(p, dx, dy, width, height) {
  return {
    px: Math.min(Math.max(0, p.px + dx), width),
    py: Math.min(Math.max(0, p.py + dy), height),
  };
}

// An arrow key moves the selected marker one screen pixel (ten with Shift).
export const nudgeStep = (shift, zoom) => (shift ? 10 : 1) / zoom;

// The marker nearest (sx, sy) on screen, within the hit radius for the pointer, or null.
// candidates: [{ marker, pos }] with pos an image position or null; toScreen(px, py).
export function hitMarker(candidates, sx, sy, touch, toScreen) {
  let best = null;
  let bestD = touch ? HIT_TOUCH : HIT_MOUSE;
  for (const { marker, pos } of candidates) {
    if (!pos) continue;
    const s = toScreen(pos.px, pos.py);
    const d = Math.hypot(s.x - sx, s.y - sy);
    if (d <= bestD) {
      bestD = d;
      best = marker;
    }
  }
  return best;
}

// A press on a marker: a point becomes the selected one; a reference becomes the active
// one only if the active one is already placed. Otherwise a tap there places the active
// one on that spot, so x₁ and y₁ can share the origin. Returns { selected?, active? }.
export function pressMarker(hit, activePlaced) {
  if (hit.kind === 'point') return { selected: hit.i };
  return activePlaced ? { active: hit.key } : {};
}

// What the end of a one-finger gesture does: 'commit' (a drag moved a marker), 'place-start'
// (a tap: place at the press), 'place-last' (after holding to aim with the loupe: place
// where the finger is), or null.
export function gestureEnd(g, cancelled, active) {
  if (g.type === 'drag' && g.moved) return 'commit';
  if (cancelled) return null;
  if (g.type === 'drag' && g.target.kind === 'ref' && g.target.key !== active) return 'place-start';
  if (g.type === 'pending') return 'place-start';
  if (g.type === 'aim') return 'place-last';
  return null;
}
