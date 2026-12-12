// The graph canvas: sizing, drawing, and the commands and views other parts of the app
// use (zoom, fit, frame, select, sweep, export). Since Phase 14b the drawing layers, the
// pointer handling and the pure geometry live in their own modules:
//   ui/graph/rows.js       each kind of row: curves, families, stems, sequences and
//                          cobwebs, inequalities, slope fields, the θ / t sweep
//   ui/graph/data.js       data sets, fits and their bands, histograms, box plots
//   ui/graph/overlays.js   shaded integrals, Riemann sums, Taylor and secant, the
//                          tangent, points of interest, the trace
//   ui/graph/pointer.js    pan, pinch, wheel, double tap, tracing, dragging points
//   plot/marks.js, plot/trace.js, plot/pois.js, plot/frame.js   the pure geometry
// They share the view's state through one object, g, made here (fields listed below).
//
// Points tied to sliders get handles that can be dragged (Phase 6a, through the pointDrag
// controller). Either axis can be logarithmic (Phase 7a): the viewport maps through log10
// there, and everything drawn goes through toScreen, so values ≤ 0 on a log axis aren't
// drawn. A row with a list draws a family of curves in shades of its colour, or a set of
// points (Phase 9a); each curve can be traced, and is labelled with its list element.
// Sequences, and rows with "Plot as sequence", are points at whole numbers; a first-order
// recurrence can show a cobweb diagram instead (Phase 9b).
// Everything drawn for one row in one frame is one round of Σ/Π work (Phase 12a,
// expr/work.js): a row that runs out is not drawn at all, rather than half drawn, and
// workWarning(rowId) says why, for the list.
//
// Implicit curves, inequalities that aren't solved for y or x, and families take long to
// sample, so they are sampled and painted in the drawing worker (Phase 16, D91,
// ui/graph/pictures.js): each frame places the last image that arrived, moved and
// stretched to the view while panning or zooming, and faded with "Working…" under the row
// (isDrawing) once it has been out of date for a moment. Typing and gestures never wait
// for them. Exported images, and pages with no worker, sample them here as before.
import {
  createViewport, zoomAt, homeViewport, resizeViewport, setAxes, worldBounds,
} from '../plot/viewport.js';
import {
  drawCartesianGrid, drawCartesianLabels, drawPolarGrid, drawPolarLabels,
} from '../plot/grid.js';
import { drawLines, drawPoint, drawHandle } from '../plot/render.js';
import { poiLabel } from '../plot/pois.js';
import { fitViewport, withRange, boundsViewport } from '../plot/frame.js';
import { isPlottable, isFunctionOfX } from '../expr/panel.js';
import { newWorkAccount, withWork, workMessage } from '../expr/work.js';
import {
  sampleRow, familyCurves, drawListPoints, drawStems, drawSequenceDots, drawCobweb, drawInequality,
  drawSlopeField, drawSweep,
} from './graph/rows.js';
import {
  isBusy, paintPicture, CELL, MOVING_CELL,
} from '../plot/picture.js';
import { createPictures } from './graph/pictures.js';
import { PENDING_ALPHA } from './working.js';
import { drawFits, drawData } from './graph/data.js';
import {
  drawShading, drawOverlays, drawPointsOfInterest, drawSelectedPoi, drawTrace, computePois, othersFor,
} from './graph/overlays.js';
import { installPointer } from './graph/pointer.js';

export function createGraphView({
  canvas, store, getAnalysis, getFits = () => [], pointDrag = null, secantPlayer = null, cobwebPlayer = null,
  drawWorker = null,
}) {
  // The view's state, shared with the drawing layers and the pointer handling.
  const g = {
    canvas, store, getAnalysis, getFits, pointDrag, secantPlayer, cobwebPlayer,
    ctx: canvas.getContext('2d'), // swapped for an off-screen canvas by renderImage()
    renderScale: 0, // pixels per CSS px when rendering an image (0 = the screen's)
    vp: null,
    colors: null,
    curves: [], // what was drawn that can be tapped and traced (plot/trace.js)
    trace: null, // { rowId, kind, x?, y?, t?, i? }
    pointers: new Map(),
    gesture: null,
    lastTap: null,
    selectedId: null, // curve whose points of interest are shown
    poiSel: null, // tapped point of interest { rowId, x, y, label }
    drawnPois: [], // [{ rowId, sx, sy, x, y, label, color }] for hit testing
    drawnHandles: [], // [{ rowId, sx, sy }] of draggable points (Phase 6a)
    interacting: false,
    armed: null, // a function the next tap on the graph calls instead of its usual job
    ranOut: new Set(), // ids of rows that ran out of Σ/Π work, so weren't drawn
    poiCache: { analysis: null, map: new Map() },
    requestDraw, setViewport, select, armTap,
  };
  // Implicit curves, inequalities' regions and families are sampled in the drawing worker
  // (Phase 16, D91): their last pictures are drawn meanwhile, moved with the view, and
  // faded with "Working…" under the row once they have been out of date for a moment.
  // With no worker, they are sampled here, as before.
  const pictures = createPictures({
    client: drawWorker || { run() {}, cancel() {}, onPage: () => true },
    onChange: () => requestDraw(),
  });
  const onPage = () => !drawWorker || drawWorker.onPage();
  let drawing = new Set(); // rows saying "Working…"
  const drawingListeners = new Set();
  let raf = 0;
  let pendingFrame = null; // [x0, x1] to show once the canvas has a size
  // Rows that ran out of Σ/Π work in the last frame drawn on screen (Phase 12a): what to
  // tell the user (noteWork).
  let workWarnings = new Map(); // row id -> message
  const workListeners = new Set();
  const listeners = new Set();

  const coarse = window.matchMedia('(pointer: coarse)');

  // ---- view persistence --------------------------------------------------------
  let saveTimer = 0;
  function persistView() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const { vp } = g;
      const view = { cx: vp.cx, cy: vp.cy, scaleX: vp.scaleX, scaleY: vp.scaleY, logX: vp.logX, logY: vp.logY };
      store.update((s) => ({ ...s, view }));
    }, 300);
  }
  function setViewport(next) {
    g.vp = next;
    persistView();
    requestDraw();
    for (const l of listeners) l();
  }

  // ---- axis types (Phase 7a) ---------------------------------------------------------
  function wantedAxes() {
    const { settings } = store.get();
    return { logX: settings.xAxis === 'log', logY: settings.yAxis === 'log' };
  }
  // Bring the view into line with the axis settings (changed in Settings, by undo, or by
  // opening a project), keeping as much of the visible range as can be shown.
  function syncAxes() {
    if (!g.vp) return;
    const { logX, logY } = wantedAxes();
    if (g.vp.logX === logX && g.vp.logY === logY) return;
    g.vp = setAxes(g.vp, logX, logY);
    g.trace = null;
    g.poiSel = null;
    persistView();
    for (const l of listeners) l();
  }

  // ---- sizing --------------------------------------------------------------------
  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return; // hidden (full-page tab): keep the view as it was
    const w = Math.max(1, Math.round(rect.width));
    const hgt = Math.max(1, Math.round(rect.height));
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(hgt * dpr);
    if (!g.vp) {
      const saved = store.get().view;
      g.vp = saved ? createViewport({ width: w, height: hgt, ...saved }) : homeViewport(w, hgt, wantedAxes());
      syncAxes();
      for (const l of listeners) l();
      if (pendingFrame) {
        const [x0, x1] = pendingFrame;
        pendingFrame = null;
        frameX(x0, x1);
        return;
      }
    } else {
      g.vp = resizeViewport(g.vp, w, hgt);
    }
    // A pan or pinch in progress works from the view at its start; resize that too, or
    // its next move would put back the old size and leave part of the canvas undrawn
    // (e.g. touching the graph closes the keypad, so the graph grows mid-drag).
    if (g.gesture && g.gesture.vp0) g.gesture.vp0 = resizeViewport(g.gesture.vp0, w, hgt);
    draw();
  }
  new ResizeObserver(resize).observe(canvas);

  // ---- colours ---------------------------------------------------------------------
  function readColors() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n) => cs.getPropertyValue(n).trim();
    g.colors = {
      bg: v('--graph-bg'), gridMinor: v('--grid-minor'), gridMajor: v('--grid-major'),
      axis: v('--axis'), label: v('--label'), text: v('--text'), chipBg: v('--chip-bg'), chipText: v('--chip-text'),
    };
  }
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    g.colors = null;
    requestDraw();
  });

  // ---- drawing ---------------------------------------------------------------------
  function requestDraw() {
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); });
  }

  function draw() {
    if (!g.vp) return;
    if (!g.colors) readColors();
    syncAxes();
    const { ctx, vp, colors } = g;
    const state = store.get();
    const analysis = getAnalysis();
    const dpr = g.renderScale || window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = colors.bg;
    ctx.fillRect(0, 0, vp.width, vp.height);

    const polarGrid = state.settings.grid === 'polar' && !vp.logX && !vp.logY;
    if (polarGrid) drawPolarGrid(ctx, vp, colors);
    else drawCartesianGrid(ctx, vp, colors);

    const angleFactor = analysis.angle === 'deg' ? Math.PI / 180 : 1;
    const visible = [];
    state.rows.forEach((row, i) => {
      const r = analysis.rows[i];
      if (!row.hidden && isPlottable(r)) visible.push({ row, r, i });
    });

    // One round of Σ/Π work per row (Phase 12a). The curves are worked out first, so a
    // row that runs out there draws nothing at all; later layers are skipped once a row
    // has run out, and check before drawing what they worked out.
    const work = new Map();
    const accountOf = (id) => {
      if (!work.has(id)) work.set(id, newWorkAccount());
      return work.get(id);
    };
    const within = (id, fn) => withWork(accountOf(id), fn);
    const spent = (id) => accountOf(id).exceeded;

    // Rows drawn from pictures (Phase 16): what there is to draw of each now, and its
    // round of Σ/Π work. Exported images are worked out here, so they are never stale.
    const cell = g.interacting ? MOVING_CELL : CELL;
    const frame = {
      state,
      analysis,
      angleFactor,
      dpr,
      pw: g.renderScale ? 0 : canvas.width,
      ph: g.renderScale ? 0 : canvas.height,
      interacting: g.interacting,
      sync: g.renderScale !== 0 || onPage(),
      keep: g.renderScale === 0,
    };
    const pics = new Map(); // row id -> pictures.get's answer (null: none yet)
    for (const { row, r, i } of visible) {
      if (!isBusy(r)) continue;
      const got = pictures.get(row, r, i, vp, cell, frame);
      pics.set(row.id, got);
      if (got) work.set(row.id, { left: 0, exceeded: !!got.work.exceeded, tooMany: !!got.work.tooMany });
    }
    // A picture: the worker's image placed in this view, or painted here.
    const paint = (row, got) => {
      const alpha = got.fade ? PENDING_ALPHA : 1;
      if (got.bitmap) {
        const { map } = got;
        ctx.save();
        ctx.setTransform(map.ax, 0, 0, map.ay, map.bx * dpr, map.by * dpr);
        if (alpha < 1) ctx.globalAlpha = alpha;
        ctx.drawImage(got.bitmap, 0, 0);
        ctx.restore();
        return;
      }
      const pic = got.picture();
      if (pic) paintPicture(ctx, vp, pic, row.color, alpha);
    };

    const sampled = new Map(); // row id -> lines (a family: lines per member)
    for (const { row, r } of visible) {
      if (r.kind === 'inequality' || r.kind === 'slope' || r.kind === 'points' || pics.has(row.id)) continue;
      const lines = within(row.id, () => sampleRow(g, r, angleFactor));
      sampled.set(row.id, spent(row.id) ? null : lines);
    }

    // Shaded integrals and polar areas go underneath the curves.
    for (const { row, r } of visible) {
      if (row.showAnalysis && !pics.has(row.id) && !spent(row.id)) within(row.id, () => drawShading(g, row, r, analysis, angleFactor));
    }

    // Shaded inequalities and slope fields go under the curves too.
    for (const { row, r } of visible) {
      if (pics.has(row.id)) {
        const got = pics.get(row.id);
        if (got && !got.work.exceeded && r.kind === 'inequality') paint(row, got);
      } else if (r.kind === 'inequality') within(row.id, () => drawInequality(g, row, r));
      else if (r.kind === 'slope') within(row.id, () => drawSlopeField(g, row, r));
    }

    g.curves = [];
    g.drawnHandles = [];
    const { curves } = g;
    const handles = [];
    for (const { row, r } of visible) {
      if (pics.has(row.id)) {
        // An implicit curve or a family, from its picture (an inequality's region was
        // drawn above). A picture of the row as it was before an edit is drawn, but can't
        // be traced: its curves aren't the row's any more.
        const got = pics.get(row.id);
        if (!got || got.work.exceeded || r.kind === 'inequality') continue;
        if (got.sameKey) {
          const linesOf = (k) => {
            const pic = got.picture();
            if (!pic) return [];
            return pic.kind === 'family' ? pic.members[k] || [] : pic.lines || [];
          };
          if (r.kind === 'family') familyCurves(g, row, r, linesOf);
          else {
            let lines = null;
            curves.push({
              rowId: row.id,
              kind: r.kind,
              color: row.color,
              get lines() {
                if (!lines) lines = linesOf(0);
                return lines;
              },
              result: r,
            });
          }
        }
        paint(row, got);
        continue;
      }
      if (r.kind === 'inequality' || r.kind === 'slope') continue;
      if (r.kind === 'points') {
        drawListPoints(g, row, r);
        continue;
      }
      const lines = sampled.get(row.id);
      if (!lines) continue; // ran out of Σ/Π work: not drawn (the list says why)
      curves.push({ rowId: row.id, kind: r.kind, color: row.color, lines, result: r });
      if (r.kind === 'point') {
        if (!lines.length) continue;
        const [sx, sy] = [lines[0].x[0], lines[0].y[0]];
        // Handles are drawn last, on top; not in exported images.
        if (pointDrag && g.renderScale === 0 && pointDrag.isDraggable(row.id, vp)) {
          handles.push({ rowId: row.id, sx, sy, color: row.color });
        } else {
          drawPoint(ctx, sx, sy, row.color);
        }
      } else if (r.kind === 'sequence' && row.cobweb && r.cobweb) {
        curves[curves.length - 1].lines = []; // the terms aren't drawn, so they can't be traced
        within(row.id, () => drawCobweb(g, row, r, analysis));
      } else if (r.asSequence) {
        drawSequenceDots(g, lines, row.color);
      } else if (r.discrete) {
        drawStems(g, lines, row.color);
      } else if (sweeps.has(row.id) && (r.kind === 'polar' || r.kind === 'parametric')) {
        within(row.id, () => drawSweep(g, row, r, lines, sweeps.get(row.id).frac, angleFactor));
      } else {
        drawLines(ctx, lines, row.color);
      }
    }

    drawFits(g);
    drawData(g, state);

    for (const { row, r } of visible) {
      if (row.showAnalysis && isFunctionOfX(r) && !spent(row.id)) within(row.id, () => drawOverlays(g, row, r, analysis));
    }

    if (polarGrid) drawPolarLabels(ctx, vp, colors, analysis.angle);
    else drawCartesianLabels(ctx, vp, colors);

    drawPointsOfInterest(g, visible, within, spent);
    for (const hd of handles) {
      drawHandle(ctx, hd.sx, hd.sy, hd.color, colors, g.gesture && g.gesture.type === 'point' && g.gesture.rowId === hd.rowId);
      g.drawnHandles.push(hd);
    }
    drawTrace(g, analysis); // one point: bounded by the work budget of each Σ on its own
    drawSelectedPoi(g);
    if (g.renderScale === 0) {
      noteWork(visible, work);
      // Rows not drawn from pictures now stop asking for them; pictures of rows that are
      // hidden or in error for the moment are kept for when they come back.
      const keep = new Set();
      state.rows.forEach((row, i) => {
        const r = analysis.rows[i];
        if (row.hidden || !isPlottable(r)) keep.add(row.id);
      });
      pictures.endFrame(new Set(pics.keys()), keep);
      noteDrawing();
    }
  }

  // Rows whose pictures have been out of date for a moment say "Working…" (D84); the list
  // hears when that changes.
  function noteDrawing() {
    const next = pictures.working(g.interacting);
    const same = next.size === drawing.size && [...next].every((id) => drawing.has(id));
    drawing = next;
    if (!same) for (const fn of drawingListeners) fn();
  }

  // The rows that ran out of Σ/Π work in the last frame drawn on screen, or had a Σ over
  // its term limit, with what to tell the user; listeners hear when that changes.
  function noteWork(visible, work) {
    const next = new Map();
    g.ranOut = new Set();
    for (const { row } of visible) {
      const acct = work.get(row.id);
      const msg = workMessage(acct, 'draw');
      if (msg) next.set(row.id, msg);
      if (acct && acct.exceeded) g.ranOut.add(row.id);
    }
    const same = next.size === workWarnings.size && [...next].every(([id, m]) => workWarnings.get(id) === m);
    workWarnings = next;
    if (!same) for (const fn of workListeners) fn();
  }

  // ---- θ / t sweep (D40) ------------------------------------------------------------------------
  // A polar or parametric curve drawn as its parameter runs from the start of its range
  // to the end (drawSweep in ui/graph/rows.js), over SWEEP_MS.
  const SWEEP_MS = 4000;
  const sweeps = new Map(); // row id -> { start, frac }
  const sweepListeners = new Set();
  let sweepRaf = 0;

  function sweepFrame(now) {
    sweepRaf = 0;
    for (const [id, sw] of sweeps) {
      if (!sw.start) sw.start = now;
      sw.frac = Math.min(1, (now - sw.start) / SWEEP_MS);
      if (sw.frac >= 1) sweeps.delete(id);
    }
    draw();
    if (sweeps.size) sweepRaf = requestAnimationFrame(sweepFrame);
    else for (const l of sweepListeners) l();
  }

  function toggleSweep(rowId) {
    if (sweeps.has(rowId)) sweeps.delete(rowId);
    else sweeps.set(rowId, { start: 0, frac: 0 });
    if (sweeps.size && !sweepRaf) sweepRaf = requestAnimationFrame(sweepFrame);
    if (!sweeps.size) requestDraw();
    for (const l of sweepListeners) l();
  }

  installPointer(g);

  // ---- commands ----------------------------------------------------------------------
  function zoomBy(factor) {
    syncAxes();
    setViewport(zoomAt(g.vp, g.vp.width / 2, g.vp.height / 2, factor));
  }

  function home() {
    g.trace = null;
    setViewport(homeViewport(g.vp.width, g.vp.height, wantedAxes()));
  }

  // Zoom so the visible graphs fill the view (plot/frame.js).
  function fit() {
    syncAxes();
    const next = fitViewport(g.vp, store.get(), getAnalysis());
    if (!next) return;
    g.trace = null;
    setViewport(next);
  }

  // Show x0 ≤ x ≤ x1 (keeping the y centre), then fit the graphs vertically.
  function frameX(x0, x1) {
    if (!g.vp) {
      pendingFrame = [x0, x1];
      return;
    }
    syncAxes();
    const span = x1 - x0;
    if (!(span > 0) || !Number.isFinite(span)) return;
    setViewport(withRange(g.vp, 'x', x0, x1, 0));
    fit();
  }

  // Show a rectangle of the plane, with a margin (e.g. a newly imported data set).
  function frameBounds(bounds) {
    if (!g.vp) return;
    syncAxes();
    g.trace = null;
    setViewport(boundsViewport(g.vp, bounds));
  }

  function select(rowId) {
    if (g.selectedId === rowId) return;
    g.selectedId = rowId;
    if (g.poiSel && g.poiSel.rowId !== rowId) g.poiSel = null;
    requestDraw();
  }

  // Points of interest of a row in the current view, for the analysis panel.
  // Returns { pois, xMin, xMax } or null when the graph isn't showing.
  function pointsFor(rowId) {
    if (!g.vp) return null;
    const state = store.get();
    const analysis = getAnalysis();
    const visible = [];
    let target = null;
    state.rows.forEach((row, i) => {
      const r = analysis.rows[i];
      if (row.hidden || !isPlottable(r)) return;
      visible.push({ row, r });
      if (row.id === rowId) target = r;
    });
    if (!target || !isFunctionOfX(target)) return null;
    const others = othersFor(g, rowId, visible);
    const pois = computePois(g, `panel:${rowId}`, target, others);
    const { xMin, xMax } = worldBounds(g.vp);
    return { pois, xMin, xMax };
  }

  // Highlight a point (from the analysis panel) as if it had been tapped.
  function showPoint(rowId, x, y, kind) {
    const row = store.get().rows.find((r) => r.id === rowId);
    g.poiSel = { rowId, x, y, label: poiLabel([kind], x, y), color: row ? row.color : g.colors?.label };
    g.trace = null;
    select(rowId);
    requestDraw();
  }

  // The next tap on the graph calls fn(x, y) instead of its usual job; null cancels.
  const armListeners = new Set();
  function armTap(fn) {
    g.armed = fn;
    canvas.classList.toggle('is-placing', !!fn);
    for (const l of armListeners) l(!!fn);
  }

  // Show a saved view (an opened project); null = the home view.
  function useView(view) {
    if (!g.vp) return; // not sized yet: resize() reads the view from the store
    g.vp = view ? createViewport({ width: g.vp.width, height: g.vp.height, ...view }) : homeViewport(g.vp.width, g.vp.height, wantedAxes());
    syncAxes();
    persistView(); // so a framed example (Phase 10b) keeps its view after a reload
    g.trace = null;
    g.poiSel = null;
    requestDraw();
    for (const l of listeners) l();
  }

  // Draw the current view, exactly as on screen, into a new canvas at `scale` pixels
  // per CSS pixel (for PNG export). Returns { canvas, width, height, colors } or null.
  function renderImage(scale = 2) {
    if (!g.vp) return null;
    const off = document.createElement('canvas');
    off.width = Math.round(g.vp.width * scale);
    off.height = Math.round(g.vp.height * scale);
    const screen = { ctx: g.ctx, curves: g.curves, drawnPois: g.drawnPois };
    g.ctx = off.getContext('2d');
    g.renderScale = scale;
    try {
      draw();
    } finally {
      Object.assign(g, screen);
      g.renderScale = 0;
    }
    return { canvas: off, width: g.vp.width, height: g.vp.height, colors: g.colors };
  }

  return {
    requestDraw, renderImage, useView, toggleSweep, armTap, zoomBy,
    isArmed: () => !!g.armed,
    viewport: () => g.vp,
    onArmChange: (fn) => armListeners.add(fn),
    isSweeping: (rowId) => sweeps.has(rowId),
    onSweepChange: (fn) => sweepListeners.add(fn), home, fit, frameX, frameBounds, select, pointsFor, showPoint,
    onViewChange: (fn) => listeners.add(fn),
    isCoarse: () => coarse.matches,
    workWarning: (rowId) => workWarnings.get(rowId) || '',
    onWorkWarnings: (fn) => workListeners.add(fn),
    isDrawing: (rowId) => drawing.has(rowId),
    onDrawingChange: (fn) => drawingListeners.add(fn),
  };
}
