// The digitiser's view and words (moved out of ui/digitiser.js in Phase 14b): the
// calibration read from the markers and typed values, mapping between the photo and the
// screen, zooming, where the magnifier goes, and what the panels say. Pure module – no
// DOM access; ui/digitiser.js and ui/digitise/ use these.
import {
  toWorld, resolution, roundToResolution, REFS,
} from './digitise.js';

// What to do next while placing each reference marker.
export const HINTS = {
  x1: 'Tap a labelled tick mark on the x axis itself (the horizontal axis line, not the curve), then type its value.',
  x2: 'Tap a second labelled tick on the x axis, well away from x₁, and type its value.',
  y1: 'Tap a labelled tick mark on the y axis itself (the vertical axis line). The origin is fine.',
  y2: 'Tap a second labelled tick on the y axis, well away from y₁, and type its value.',
  o: 'Tap where the measurement starts. This is the origin, (0, 0) unless you type other values.',
  p: 'Tap a point a known length from the origin, in the +x direction (along a ruler, for example).',
  p1: 'Tap four points whose x and y you know, such as the corners of a rectangle of known size or four grid crossings.',
};
HINTS.p2 = HINTS.p1; HINTS.p3 = HINTS.p1; HINTS.p4 = HINTS.p1;

// The "How to use this" guide for each calibration method: [when to use it, steps, note].
const LAST_STEP = 'Check the faint grid drawn over the photo lines up with the photo’s own grid, then tap Next and tap the points you want to read off the curve.';
export const GUIDES = {
  axes: ['For most graphs and screenshots, where both axes have numbers on them.', [
    'Tap x₁ on the x axis (the horizontal line), on a tick mark you can read, and type its value.',
    'Tap x₂ on the x axis too, on another tick well away from x₁, and type its value.',
    'Do the same for y₁ and y₂ on the y axis (the vertical line). x₁ and y₁ can both be the origin.',
    LAST_STEP,
  ], 'All four markers go on the axes, not on the curve: the curve’s points come after Next. Markers far apart give more accurate values.'],
  length: ['For a photo of a real object with no axes, such as an arch or a jet of water, with something of known size in it.', [
    'Tap the Origin, where measuring starts. It is (0, 0) unless you type other values.',
    'Tap End, a known distance from the origin in the +x direction (along a ruler in the photo, say), and type that length.',
    LAST_STEP,
  ], 'Take the photo straight on, so lengths aren’t distorted. +y is a quarter turn anticlockwise from +x.'],
  four: ['For a graph or object photographed at an angle, so it looks like a trapezium rather than a rectangle.', [
    'Tap four points whose x and y you know, such as four grid crossings or the corners of a rectangle of known size.',
    'Type the x and y of each one. No three of them may be in a line.',
    LAST_STEP,
  ], 'This undoes the perspective. Points spread out near the corners of the area you’ll digitise work best.'],
};

export const numText = (v) => (Number.isFinite(v) ? String(v).replace('-', '−') : '–');

// The calibration for data/digitise.js's calibrate: the markers of `method` with their
// typed values. pos: key -> { px, py } | null; val(method, key, field): a typed number or
// null.
export function calibrationOf(method, pos, val, xLog, yLog) {
  const refs = {};
  for (const k of REFS[method]) {
    const p = pos[k];
    if (method === 'axes') refs[k] = p && { ...p, value: val('axes', k, 'value') };
    else if (method === 'four') refs[k] = p && { ...p, x: val('four', k, 'x'), y: val('four', k, 'y') };
    else if (k === 'o') refs[k] = p && { ...p, x: val('length', 'o', 'x'), y: val('length', 'o', 'y') };
    else refs[k] = p && { ...p };
  }
  if (method === 'length') refs.length = val('length', 'p', 'length');
  return {
    method, xLog, yLog, refs,
  };
}

// ---- the view: { k, tx, ty } maps photo pixels to screen px ---------------------------------

export const toImage = (view, sx, sy) => ({ px: (sx - view.tx) / view.k, py: (sy - view.ty) / view.k });
export const toScreen = (view, px, py) => ({ x: px * view.k + view.tx, y: py * view.k + view.ty });

// The zoom that fits a w × h photo in the stage, with a little margin.
export const fitZoom = (stageW, stageH, w, h) => Math.min(stageW / w, stageH / h) * 0.94;

// The photo fitted and centred: { k, tx, ty }.
export function fittedView(stageW, stageH, w, h) {
  const k = fitZoom(stageW, stageH, w, h);
  return { k, tx: (stageW - w * k) / 2, ty: (stageH - h * k) / 2 };
}

// Zoom is kept between half the fitted zoom and 64 times it (or 24, for small photos).
export const clampZoom = (k, fitK) => Math.min(Math.max(k, fitK * 0.5), Math.max(fitK * 64, 24));

// The view zoomed by `factor` about screen point (sx, sy), which stays where it is.
export function zoomViewAt(view, sx, sy, factor, fitK) {
  const p = toImage(view, sx, sy);
  const k = clampZoom(view.k * factor, fitK);
  return { k, tx: sx - p.px * k, ty: sy - p.py * k };
}

// Where the size × size magnifier goes for a finger (or pointer) at (fx, fy): above the
// finger (above-right of a mouse pointer), below it near the top edge, within the stage.
export function loupePlacement(fx, fy, touch, stageW, size) {
  const gap = touch ? 56 : 24;
  let left = fx - size / 2 + (touch ? 0 : size / 2 + 8);
  let top = fy - size - gap;
  if (top < 4) top = fy + gap;
  left = Math.min(Math.max(4, left), stageW - size - 4);
  return { left, top };
}

// ---- what the panels say ----------------------------------------------------------------------

// The value under photo point p, rounded to what the photo can resolve: "2.5, 3.1", or ''
// before calibrating.
export function readoutText(cal, p) {
  if (!cal.ok) return '';
  const w = toWorld(cal.map, p.px, p.py);
  const r = resolution(cal.map, p.px, p.py);
  return w ? `${numText(roundToResolution(w.x, r.x))}, ${numText(roundToResolution(w.y, r.y))}` : '';
}

// The selected point's values: "Point: x = 2.5, y = 3.1".
export function selectedPointText(cal, p) {
  const w = toWorld(cal.map, p.px, p.py);
  const r = resolution(cal.map, p.px, p.py);
  return w ? `Point: x = ${numText(roundToResolution(w.x, r.x))}, y = ${numText(roundToResolution(w.y, r.y))}` : 'Point is off the graph';
}

// A reference marker's state beside its name.
export function refStateText(placed, isActive) {
  if (placed) return isActive ? 'Placed · tap to move' : 'Placed';
  return isActive ? 'Tap the photo' : 'Not placed';
}

// The hint above the reference markers.
export function calHintText(allPlaced, active) {
  return allPlaced
    ? 'Drag a marker to fine-tune it, with the magnifier showing where it is. Zoom in for accuracy.'
    : HINTS[active];
}

// The calibration's status line: { text, cls }.
export function calStatusOf(cal) {
  if (cal.ok && cal.warning) return { text: cal.warning, cls: 'dg-status is-warn' };
  if (cal.ok) return { text: 'Calibrated. Check the grid lines match the photo, then tap Next to add points.', cls: 'dg-status is-ok' };
  return { text: /^Place /.test(cal.error) ? '' : cal.error, cls: 'dg-status is-error' };
}

// The main button: Next while calibrating, then "Add 3 points".
export function doneButtonText(calibrating, n) {
  if (calibrating) return 'Next';
  return n > 1 ? `Add ${n} points` : 'Add point';
}

export function pointsHintText(n) {
  return n
    ? 'Tap to add a point; press and hold to aim with the magnifier. Drag a point to move it.'
    : 'Tap the photo to add a point; press and hold to aim with the magnifier. Zoom in for accuracy.';
}

export const pointCountText = (n) => `${n} ${n === 1 ? 'point' : 'points'}`;
