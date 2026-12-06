// The graph's touch and mouse gestures as pure steps (Phase 13c, D80): when a press has
// moved far enough to be a drag rather than a tap, how two fingers zoom and pan, what a
// lifted finger leaves behind, double taps and the mouse wheel. ui/graph-view.js keeps
// the pointers and the hit tests and calls these.
import { zoomAt, panBy } from './viewport.js';

export const TAP_SLOP = 8; // px of movement still counted as a tap
export const POINT_SLOP = 2; // px before a draggable point starts to move
export const DOUBLE_TAP_MS = 320;
export const DOUBLE_TAP_PX = 30;

// Has a press of this kind moved far enough from where it started to count as a drag?
export function movedPast(type, start, p) {
  return Math.hypot(p.x - start.x, p.y - start.y) > (type === 'point' ? POINT_SLOP : TAP_SLOP);
}

// Two fingers down: the pinch starts from the viewport and the fingers' midpoint and
// distance (at least 10 px, so fingers that start together can't divide by 0).
export function startPinch(vp, a, b) {
  return {
    type: 'pinch',
    vp0: vp,
    mid0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    dist0: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)),
  };
}

// The viewport while pinching: zoomed about the starting midpoint by the change in
// distance, then moved with the midpoint, so the point under the fingers stays under them.
export function pinchViewport(g, a, b) {
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const factor = Math.hypot(a.x - b.x, a.y - b.y) / g.dist0;
  return panBy(zoomAt(g.vp0, g.mid0.x, g.mid0.y, factor), mid.x - g.mid0.x, mid.y - g.mid0.y);
}

// After a finger of a pinch lifts: with one left, carry on as a pan from where it is
// (already counted as moved, so lifting it isn't a tap); with none, no gesture.
export function afterPinch(vp, remaining, time) {
  if (remaining.length === 1) return { type: 'pan', vp0: vp, start: remaining[0], time, moved: true };
  if (remaining.length === 0) return null;
  return undefined; // still pinching
}

// Is this tap the second of a double tap?
export function isDoubleTap(lastTap, time, p) {
  return !!lastTap && time - lastTap.time < DOUBLE_TAP_MS && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < DOUBLE_TAP_PX;
}

// The zoom factor for one wheel event. deltaMode 1 counts lines, 2 pages; a trackpad
// pinch arrives as a wheel event with ctrlKey and needs a larger factor.
export function wheelZoom({ deltaY, deltaMode = 0, ctrlKey = false }) {
  const unit = deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1;
  const k = ctrlKey ? 0.01 : 0.0015;
  return Math.exp(-deltaY * unit * k);
}
