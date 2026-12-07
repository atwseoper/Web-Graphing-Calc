// The graph's pointer and wheel handling (moved out of ui/graph-view.js in Phase 14b):
// pan, pinch, wheel zoom, double tap, tapping curves to trace them and points of interest
// to label them, dragging points tied to sliders (Phase 6a), and a tap to place something
// (armTap). The steps themselves are pure (plot/gestures.js, plot/trace.js); this keeps
// the pointers and the gesture in progress on the graph view's shared state g.
import { toWorld, zoomAt, panBy } from '../../plot/viewport.js';
import {
  movedPast, startPinch as pinchFrom, pinchViewport, afterPinch, isDoubleTap, wheelZoom,
} from '../../plot/gestures.js';
import {
  hitHandle, hitPoi, hitCurve, traceAt,
} from '../../plot/trace.js';

// g needs: canvas, pointers (Map), vp, gesture, lastTap, trace, poiSel, selectedId,
// interacting, armed, drawnHandles, drawnPois, curves, pointDrag, and the view's
// requestDraw, setViewport, select and armTap. Adds g.endPointDrag.
export function installPointer(g) {
  const { canvas, pointers, pointDrag } = g;
  let wheelTimer = 0;

  function localPoint(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function startPinch() {
    const [a, b] = [...pointers.values()];
    g.gesture = pinchFrom(g.vp, a, b);
  }

  function setTraceFrom(curve, sx, sy) {
    const next = traceAt(g.vp, curve, sx, sy);
    if (next) g.trace = next;
    g.requestDraw();
  }

  function endPointDrag() {
    if (!g.gesture || g.gesture.type !== 'point') return;
    pointDrag.end(g.gesture.session);
    g.gesture = null;
    if (g.interacting) {
      g.interacting = false;
    }
    g.requestDraw();
  }
  g.endPointDrag = endPointDrag;

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    const p = localPoint(e);
    pointers.set(e.pointerId, p);
    if (pointers.size === 2) {
      endPointDrag();
      startPinch();
      return;
    }
    if (pointers.size > 2) return;
    if (g.armed) {
      g.gesture = { type: 'pan', vp0: g.vp, start: p, time: e.timeStamp, moved: false };
      return;
    }
    // A handle takes priority over everything else under the finger, including panning.
    const hd = pointDrag ? hitHandle(g.drawnHandles, p.x, p.y, e.pointerType) : null;
    const session = hd ? pointDrag.begin(hd.rowId) : null;
    if (session) {
      g.gesture = {
        type: 'point', rowId: hd.rowId, session, start: p, time: e.timeStamp, moved: false,
        offset: { x: hd.sx - p.x, y: hd.sy - p.y },
      };
      g.trace = { rowId: hd.rowId, kind: 'point' };
      g.poiSel = null;
      canvas.style.cursor = 'grabbing';
      g.requestDraw();
      return;
    }
    const poi = hitPoi(g.drawnPois, p.x, p.y, e.pointerType);
    if (poi) {
      g.poiSel = poi;
      g.trace = null;
      g.gesture = { type: 'pan', vp0: g.vp, start: p, time: e.timeStamp, moved: false, onPoi: true };
      g.requestDraw();
      return;
    }
    const hit = hitCurve(g.curves, p.x, p.y, e.pointerType);
    if (hit) {
      g.gesture = { type: 'trace', curve: hit.curve, start: p, time: e.timeStamp, moved: false };
      g.poiSel = null;
      g.select(hit.curve.rowId);
      setTraceFrom(hit.curve, p.x, p.y);
    } else {
      g.gesture = { type: 'pan', vp0: g.vp, start: p, time: e.timeStamp, moved: false };
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) {
      // Mouse hovering: show that handles can be grabbed.
      if (e.pointerType === 'mouse' && pointDrag) {
        const p = localPoint(e);
        canvas.style.cursor = hitHandle(g.drawnHandles, p.x, p.y, 'mouse') ? 'grab' : '';
      }
      return;
    }
    const p = localPoint(e);
    pointers.set(e.pointerId, p);
    const { gesture } = g;
    if (!gesture) return;
    if (gesture.type === 'pinch' && pointers.size >= 2) {
      g.interacting = true;
      const [a, b] = [...pointers.values()];
      g.setViewport(pinchViewport(gesture, a, b));
      return;
    }
    const dx = p.x - gesture.start.x;
    const dy = p.y - gesture.start.y;
    if (!gesture.moved && movedPast(gesture.type, gesture.start, p)) gesture.moved = true;
    if (gesture.type === 'point') {
      if (!gesture.moved) return;
      g.interacting = true;
      const target = toWorld(g.vp, p.x + gesture.offset.x, p.y + gesture.offset.y);
      pointDrag.move(gesture.session, target, g.vp);
      return;
    }
    if (gesture.type === 'pan' && gesture.moved) {
      if (g.trace) g.trace = null;
      g.interacting = true;
      g.setViewport(panBy(gesture.vp0, dx, dy));
    } else if (gesture.type === 'trace') {
      setTraceFrom(gesture.curve, p.x, p.y);
    }
  });

  function endPointer(e) {
    if (!pointers.has(e.pointerId)) return;
    const p = pointers.get(e.pointerId);
    pointers.delete(e.pointerId);
    if (g.gesture && g.gesture.type === 'point') {
      // A tap on a handle just shows the point's coordinates (the trace stays).
      endPointDrag();
      canvas.style.cursor = '';
      return;
    }
    if (pointers.size === 0 && g.interacting) {
      g.interacting = false;
      g.requestDraw(); // now work out the points of interest for the new view
    }
    if (g.gesture && g.gesture.type === 'pinch') {
      // With one finger left, continue as a pan.
      const next = afterPinch(g.vp, [...pointers.values()], e.timeStamp);
      if (next !== undefined) g.gesture = next;
      return;
    }
    if (pointers.size > 0 || !g.gesture) return;
    const gs = g.gesture;
    g.gesture = null;
    if (e.type === 'pointercancel' || gs.moved) return;

    // Waiting for a tap to place something (a solution curve's starting point).
    if (g.armed) {
      const fn = g.armed;
      g.armTap(null);
      fn(...toWorld(g.vp, p.x, p.y));
      return;
    }

    // A tap. On empty space it clears the trace, the tapped point and the selection.
    if (gs.type === 'pan' && !gs.onPoi && (g.trace || g.poiSel || g.selectedId !== null)) {
      g.trace = null;
      g.poiSel = null;
      g.select(null);
    }
    if (isDoubleTap(g.lastTap, e.timeStamp, p)) {
      g.lastTap = null;
      g.trace = null;
      g.setViewport(zoomAt(g.vp, p.x, p.y, 2));
    } else {
      g.lastTap = { time: e.timeStamp, x: p.x, y: p.y };
    }
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const p = localPoint(e);
    g.interacting = true;
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => {
      g.interacting = false;
      g.requestDraw();
    }, 160);
    g.setViewport(zoomAt(g.vp, p.x, p.y, wheelZoom(e)));
  }, { passive: false });
}
