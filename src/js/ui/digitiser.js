// Photo digitiser (Phase 8b): a full-screen view for reading data points off a photo or
// screenshot of a graph. Calibrate (axes, known length or four points), tap points, and
// "Add points" makes a new data set. The mapping is data/digitise.js.
//
// The image is never stored (Q14): it lives in a canvas while the view is open, and the
// canvas is emptied when it closes. Nothing here enters the project or the undo history
// until "Add points"; the view keeps its own small undo for placing and moving markers.
//
// Since Phase 14b its parts are in their own modules: ui/digitise/panel.js (the bar,
// tools and panels), ui/digitise/scene.js (drawing the photo, grid and markers, and the
// magnifier) and ui/digitise/pointer.js (touch, mouse and keyboard). They share the
// digitiser's state and actions, d, made here (fields listed below); the view's maths and
// words are in data/digitise-view.js, and editing markers in data/digitise-edit.js.
import { h } from './dom.js';
import {
  calibrate, digitisedPoints, METHODS, REFS, emptyRefs, nameFromImage,
} from '../data/digitise.js';
import {
  MAX_POINTS, createUndoHistory, nextReference, hitMarker,
} from '../data/digitise-edit.js';
import {
  calibrationOf, toImage, toScreen, fitZoom, fittedView, zoomViewAt,
} from '../data/digitise-view.js';
import { drawScene, hideLoupe } from './digitise/scene.js';
import { createDigitisePanel } from './digitise/panel.js';
import { installDigitisePointer } from './digitise/pointer.js';

const MAX_FILE_BYTES = 40 * 1024 * 1024;
const MAX_SIDE = 4096; // longest side kept, in image pixels (canvas size limits on phones)

// Reads an image file into a canvas, at most MAX_SIDE on its longest side. EXIF rotation
// is applied by the browser when decoding.
async function loadImage(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const w0 = img.naturalWidth;
    const h0 = img.naturalHeight;
    if (!w0 || !h0) throw new Error('empty');
    const s = Math.min(1, MAX_SIDE / Math.max(w0, h0));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w0 * s));
    c.height = Math.max(1, Math.round(h0 * s));
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, c.width, c.height);
    img.src = '';
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function createDigitiser({ getAxes, onDone }) {
  // ---- state, shared with the panel, the scene and the pointer handling --------------------
  const d = {
    source: null, // canvas holding the image
    name: '',
    step: 'calibrate',
    method: 'axes',
    xLog: false,
    yLog: false,
    refPos: {}, // method -> key -> { px, py } | null
    points: [], // [{ px, py }]
    active: 'x1', // reference being placed (calibration step)
    selected: -1, // selected point (points step)
    showGrid: true,
    cal: { ok: false, error: '', refs: [] },
    history: createUndoHistory(),
    view: { k: 1, tx: 0, ty: 0 },
    fitK: 1,
    stageW: 0,
    stageH: 0,
    confirmClose: 0,
    confirmClear: 0,
    update, setMethod, setStep, undo, redo, place, deleteSelected, clearPoints, markerPos, selectedMarker, hitTest,
    calibration, snapshot, pushUndo, fitView, zoomAt, zoomBy, queueDraw, renderPanel, renderPanelSoon, askClose, finish,
  };
  let returnFocus = null;
  let drawQueued = false;

  // ---- elements ---------------------------------------------------------------------------
  const ui = createDigitisePanel(d);
  const canvas = h('canvas', { class: 'dg-canvas', role: 'img', 'aria-label': 'The photo being digitised' });
  const loupe = h('canvas', { class: 'dg-loupe', 'aria-hidden': 'true' });
  const loupeText = h('div', { class: 'dg-loupe-text', 'aria-hidden': 'true' });
  const loupeBox = h('div', { class: 'dg-loupe-box', hidden: true }, loupe, loupeText);
  const stage = h('div', { class: 'dg-stage' }, canvas, ui.tools, loupeBox);
  const root = h('div', {
    class: 'digitiser', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'dg-title', hidden: true,
    tabindex: '-1', 'data-native-undo': '',
  }, ui.bar, stage, ui.panel);
  document.body.append(root);
  Object.assign(d, {
    root, canvas, loupe, loupeText, loupeBox,
  });
  const pointer = installDigitisePointer(d);

  // ---- calibration -------------------------------------------------------------------------
  function calibration() {
    return calibrationOf(d.method, d.refPos[d.method], ui.value, d.xLog, d.yLog);
  }

  function update() {
    d.cal = calibrate(calibration());
    if (d.step === 'points' && !d.cal.ok) d.step = 'calibrate';
    renderPanel();
    queueDraw();
  }

  function setMethod(m) {
    d.method = m;
    const pos = d.refPos[m];
    d.active = REFS[m].find((k) => !pos[k]) || REFS[m][0];
    update();
  }

  function setStep(s) {
    if (s === 'points' && !d.cal.ok) return;
    d.step = s;
    d.selected = -1;
    renderPanel();
    queueDraw();
  }

  // ---- undo ---------------------------------------------------------------------------------
  function snapshot() {
    return JSON.stringify({ refPos: d.refPos, points: d.points });
  }
  function pushUndo(snap = snapshot()) {
    d.history.push(snap);
  }
  function restore(snap) {
    const s = JSON.parse(snap);
    d.refPos = s.refPos;
    d.points = s.points;
    if (d.selected >= d.points.length) d.selected = -1;
    update();
  }
  function undo() {
    const snap = d.history.undo(snapshot());
    if (snap) restore(snap);
  }
  function redo() {
    const snap = d.history.redo(snapshot());
    if (snap) restore(snap);
  }

  // ---- placing and editing -------------------------------------------------------------------
  const inImage = (p) => d.source && p.px >= 0 && p.py >= 0 && p.px <= d.source.width && p.py <= d.source.height;

  function place(sx, sy) {
    const p = toImage(d.view, sx, sy);
    if (!inImage(p)) return;
    pushUndo();
    if (d.step === 'calibrate') {
      d.refPos[d.method][d.active] = p;
      const next = nextReference(REFS[d.method], d.refPos[d.method], d.active);
      if (next) d.active = next;
      ui.markerPlaced();
    } else {
      if (d.points.length >= MAX_POINTS) { d.history.drop(); return; }
      d.points.push(p);
      d.selected = d.points.length - 1;
    }
    update();
  }

  function deleteSelected() {
    if (d.selected < 0 || d.selected >= d.points.length) return;
    pushUndo();
    d.points.splice(d.selected, 1);
    d.selected = -1;
    update();
  }

  function clearPoints() {
    if (!d.points.length) return;
    if (!d.confirmClear) {
      d.confirmClear = window.setTimeout(() => { d.confirmClear = 0; renderPanel(); }, 3000);
      renderPanel();
      return;
    }
    clearTimeout(d.confirmClear);
    d.confirmClear = 0;
    pushUndo();
    d.points = [];
    d.selected = -1;
    update();
  }

  // The marker a gesture or key acts on: { kind: 'ref', key } or { kind: 'point', i }.
  function markerPos(m) {
    return m.kind === 'ref' ? d.refPos[d.method][m.key] : d.points[m.i];
  }
  function selectedMarker() {
    if (d.step === 'calibrate') return d.refPos[d.method][d.active] ? { kind: 'ref', key: d.active } : null;
    return d.selected >= 0 && d.points[d.selected] ? { kind: 'point', i: d.selected } : null;
  }

  function hitTest(sx, sy, touch) {
    const candidates = d.step === 'calibrate'
      ? REFS[d.method].map((k) => ({ marker: { kind: 'ref', key: k }, pos: d.refPos[d.method][k] }))
      : d.points.map((p, i) => ({ marker: { kind: 'point', i }, pos: p }));
    return hitMarker(candidates, sx, sy, touch, (px, py) => toScreen(d.view, px, py));
  }

  // ---- view ---------------------------------------------------------------------------------
  function resize() {
    const r = stage.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width));
    const hgt = Math.max(1, Math.round(r.height));
    const dpr = window.devicePixelRatio || 1;
    if (w === d.stageW && hgt === d.stageH && canvas.width === Math.round(w * dpr)) return;
    const first = !d.stageW;
    d.stageW = w; d.stageH = hgt;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(hgt * dpr);
    if (!d.source) return;
    // The photo stays where it is on screen when the panel below changes height.
    if (first) fitView();
    else d.fitK = fitZoom(w, hgt, d.source.width, d.source.height);
    draw();
  }

  function fitView() {
    if (!d.source || !d.stageW) return;
    d.view = fittedView(d.stageW, d.stageH, d.source.width, d.source.height);
    d.fitK = d.view.k;
  }

  function zoomAt(sx, sy, factor) {
    d.view = zoomViewAt(d.view, sx, sy, factor, d.fitK);
    queueDraw();
  }
  function zoomBy(f) {
    zoomAt(d.stageW / 2, d.stageH / 2, f);
  }

  // ---- drawing ------------------------------------------------------------------------------
  function queueDraw() {
    if (drawQueued || root.hidden) return;
    drawQueued = true;
    requestAnimationFrame(() => { drawQueued = false; draw(); });
  }

  function draw() {
    const ctx = canvas.getContext('2d');
    const dpr = canvas.width / Math.max(1, d.stageW);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawScene(d, ctx, d.view, d.stageW, d.stageH);
    ui.setUndoState(d.history.canUndo, d.history.canRedo);
  }

  // Focus stays in the view while it is open.
  document.addEventListener('focusin', (e) => {
    if (!root.hidden && !root.contains(e.target)) root.focus({ preventScroll: true });
  });

  // ---- panel ---------------------------------------------------------------------------------
  let panelQueued = false;
  function renderPanelSoon() {
    if (panelQueued) return;
    panelQueued = true;
    requestAnimationFrame(() => { panelQueued = false; renderPanel(); });
  }

  function renderPanel() {
    ui.render();
  }

  // ---- open and close --------------------------------------------------------------------------
  function reset() {
    d.refPos = Object.fromEntries(METHODS.map((m) => [m, emptyRefs(m)]));
    d.points = [];
    d.method = 'axes';
    d.active = 'x1';
    d.selected = -1;
    d.step = 'calibrate';
    d.showGrid = true;
    d.history = createUndoHistory();
    ui.reset();
    const axes = getAxes ? getAxes() : {};
    d.xLog = !!axes.xLog;
    d.yLog = !!axes.yLog;
    d.cal = calibrate(calibration());
  }

  // Opens the view on an image. Resolves to null, or to a message if it can't be opened.
  async function open(blob, fileName = '') {
    if (blob.size > MAX_FILE_BYTES) return `That image is ${(blob.size / 1048576).toFixed(1)} MB – the limit is ${MAX_FILE_BYTES / 1048576} MB.`;
    let img;
    try {
      img = await loadImage(blob);
    } catch {
      return `Couldn't open ${fileName || 'that image'}. Try a JPEG, PNG or screenshot (some phones save photos as HEIC, which browsers can't always read).`;
    }
    d.source = img;
    d.name = nameFromImage(fileName);
    reset();
    returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    root.hidden = false;
    document.documentElement.classList.add('is-digitising');
    renderPanel();
    d.stageW = 0; d.stageH = 0;
    resize();
    queueDraw();
    root.focus({ preventScroll: true });
    return null;
  }

  function close() {
    root.hidden = true;
    document.documentElement.classList.remove('is-digitising');
    hideLoupe(d);
    if (d.source) { d.source.width = 0; d.source.height = 0; } // let the image go
    d.source = null;
    d.points = [];
    d.refPos = {};
    pointer.reset();
    clearTimeout(d.confirmClose);
    d.confirmClose = 0;
    if (returnFocus && returnFocus.isConnected && !(returnFocus instanceof HTMLInputElement)) returnFocus.focus();
    returnFocus = null;
  }

  // Closing loses the work, so with anything placed it takes a second tap.
  function askClose() {
    const placedAny = d.points.length || Object.values(d.refPos[d.method] || {}).some(Boolean);
    if (!placedAny || d.confirmClose) { close(); return; }
    d.confirmClose = window.setTimeout(() => { d.confirmClose = 0; renderPanel(); }, 3000);
    renderPanel();
  }

  function finish() {
    if (!d.cal.ok || !d.points.length) return;
    const pts = digitisedPoints(d.cal.map, d.points);
    const done = onDone(pts, d.name);
    if (done !== false) close();
  }

  const ro = new ResizeObserver(() => { if (!root.hidden) resize(); });
  ro.observe(stage);

  return { open, isOpen: () => !root.hidden, close };
}
