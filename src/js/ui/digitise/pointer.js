// The digitiser's pointer, wheel and keyboard handling (moved out of ui/digitiser.js in
// Phase 14b). Touch: tap places, press and hold shows the magnifier to aim and places on
// release, dragging a marker moves it by the finger's movement (so the finger never hides
// it), one finger on the photo pans and two pinch-zoom. Mouse: click places, drag pans or
// moves a marker, the wheel zooms. Keyboard: arrows nudge the selected marker (Shift: ×10),
// Delete removes the selected point, Ctrl+Z / Ctrl+Y undo and redo, Escape closes. What a
// press or the end of a gesture does is worked out in data/digitise-edit.js.
//
// d: the digitiser's shared state and actions (see ui/digitiser.js).
import { calibrate } from '../../data/digitise.js';
import {
  moveWithin, nudgeStep, pressMarker, gestureEnd,
} from '../../data/digitise-edit.js';
import { toImage, clampZoom } from '../../data/digitise-view.js';
import { showLoupe, hideLoupe } from './scene.js';

const HOLD_MS = 300;
const TAP_SLOP = 8;

export function installDigitisePointer(d) {
  const { canvas, root } = d;
  const ptrs = new Map();
  let g = null;
  const local = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const isTouch = (e) => e.pointerType === 'touch' || e.pointerType === 'pen';
  const cancelHold = () => { if (g && g.timer) { clearTimeout(g.timer); g.timer = 0; } };
  const toImg = (sx, sy) => toImage(d.view, sx, sy);

  function startPinch() {
    cancelHold();
    hideLoupe(d);
    const [a, b] = [...ptrs.values()];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    g = { type: 'pinch', d0: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), k0: d.view.k, anchor: toImg(mid.x, mid.y) };
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button > 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    const p = local(e);
    ptrs.set(e.pointerId, p);
    root.focus({ preventScroll: true }); // closes the phone keyboard
    if (ptrs.size === 2) { startPinch(); return; }
    if (ptrs.size > 2) return;
    const touch = isTouch(e);
    const hit = d.hitTest(p.x, p.y, touch);
    if (hit) {
      // A reference marker becomes the active one when it is dragged, or tapped while the
      // active one is already placed. Tapping it while the active one still needs placing
      // places that one there, so x₁ and y₁ can share the origin.
      const press = pressMarker(hit, !!d.refPos[d.method][d.active]);
      if (press.selected !== undefined) d.selected = press.selected;
      if (press.active !== undefined) d.active = press.active;
      g = { type: 'drag', id: e.pointerId, target: hit, start: p, last: p, moved: false, snap: d.snapshot(), touch };
      d.renderPanel();
      d.queueDraw();
      return;
    }
    g = { type: 'pending', id: e.pointerId, start: p, last: p, touch, timer: 0 };
    if (touch) {
      g.timer = window.setTimeout(() => {
        if (!g || g.type !== 'pending') return;
        g = { type: 'aim', id: g.id, last: g.last, touch: true };
        showLoupe(d, toImg(g.last.x, g.last.y), g.last.x, g.last.y, true);
      }, HOLD_MS);
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    const p = local(e);
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, p);
    if (!g) return;
    if (g.type === 'pinch') {
      if (ptrs.size < 2) return;
      const [a, b] = [...ptrs.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const { view } = d;
      view.k = clampZoom(g.k0 * (Math.hypot(a.x - b.x, a.y - b.y) / g.d0), d.fitK);
      view.tx = mid.x - g.anchor.px * view.k;
      view.ty = mid.y - g.anchor.py * view.k;
      d.queueDraw();
      return;
    }
    if (g.id !== e.pointerId) return;
    if (g.type === 'drag') {
      const m = d.markerPos(g.target);
      if (!m) return;
      if (!g.moved) {
        if (Math.hypot(p.x - g.last.x, p.y - g.last.y) < (g.touch ? 3 : 1)) return;
        g.moved = true;
        d.pushUndo(g.snap);
        if (g.target.kind === 'ref') d.active = g.target.key;
      }
      Object.assign(m, moveWithin(m, (p.x - g.last.x) / d.view.k, (p.y - g.last.y) / d.view.k, d.source.width, d.source.height));
      g.last = p;
      showLoupe(d, m, p.x, p.y, g.touch);
      d.cal = calibrate(d.calibration());
      d.renderPanelSoon();
      d.queueDraw();
    } else if (g.type === 'pending') {
      if (Math.hypot(p.x - g.start.x, p.y - g.start.y) > TAP_SLOP) {
        cancelHold();
        g = { type: 'pan', id: g.id, last: g.last };
        canvas.classList.add('is-panning');
      } else {
        g.last = p;
      }
    }
    if (g.type === 'pan') {
      d.view.tx += p.x - g.last.x;
      d.view.ty += p.y - g.last.y;
      g.last = p;
      d.queueDraw();
    } else if (g.type === 'aim') {
      g.last = p;
      showLoupe(d, toImg(p.x, p.y), p.x, p.y, true);
    }
  });

  function endPointer(e) {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    if (!g) return;
    if (g.type === 'pinch') {
      if (ptrs.size === 1) {
        const [[id, p]] = [...ptrs.entries()];
        g = { type: 'pan', id, last: p };
      } else if (!ptrs.size) g = null;
      return;
    }
    if (g.id !== e.pointerId) return;
    const cancelled = e.type === 'pointercancel';
    cancelHold();
    hideLoupe(d);
    canvas.classList.remove('is-panning');
    const action = gestureEnd(g, cancelled, d.active);
    if (action === 'commit') d.update();
    else if (action === 'place-start') d.place(g.start.x, g.start.y);
    else if (action === 'place-last') d.place(g.last.x, g.last.y);
    g = null;
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const p = local(e);
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    d.zoomAt(p.x, p.y, Math.exp(-dy * 0.0015));
  }, { passive: false });

  // ---- keyboard --------------------------------------------------------------------------------
  root.addEventListener('keydown', (e) => {
    const inInput = e.target instanceof HTMLInputElement;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); d.askClose(); return; }
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (inInput) return; // the input's own undo
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); d.undo(); }
      else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); d.redo(); }
      return;
    }
    if (inInput) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && d.step === 'points' && d.selected >= 0) {
      e.preventDefault();
      d.deleteSelected();
      return;
    }
    const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const dir = dirs[e.key];
    const m = dir && d.selectedMarker();
    if (!m) return;
    e.preventDefault();
    const p = d.markerPos(m);
    if (!e.repeat || !d.history.canUndo) d.pushUndo();
    const by = nudgeStep(e.shiftKey, d.view.k);
    Object.assign(p, moveWithin(p, dir[0] * by, dir[1] * by, d.source.width, d.source.height));
    d.update();
  });

  // Forget any gesture (the view closed).
  return {
    reset() {
      g = null;
      ptrs.clear();
    },
  };
}
