// The digitiser's controls (moved out of ui/digitiser.js in Phase 14b): the top bar
// (close, title, undo, redo, Next / Add points), the zoom and grid tools on the photo, the
// calibration panel (method, log axes, a row per reference marker with its values, the
// guide, hint and status) and the points panel. What they say is worked out in
// data/digitise-view.js.
//
// d: the digitiser's shared state and actions (see ui/digitiser.js).
import { h, setText, setHidden } from '../dom.js';
import { ICONS } from '../icons.js';
import {
  METHODS, METHOD_NAMES, REFS, REF_LABELS,
} from '../../data/digitise.js';
import {
  GUIDES, refStateText, calHintText, calStatusOf, doneButtonText, pointsHintText, pointCountText, selectedPointText,
} from '../../data/digitise-view.js';
import { parseNumber } from '../../data/number.js';
import { refColor } from './scene.js';

const INPUT_ATTRS = {
  type: 'text', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'next',
};

export function createDigitisePanel(d) {
  const iconBtn = (icon, label, onClick, cls = 'tool-btn') => h('button', { type: 'button', class: cls, 'aria-label': label, title: label, html: ICONS[icon], onClick });
  const closeBtn = h('button', { type: 'button', class: 'dg-close', 'aria-label': 'Close the digitiser', onClick: () => d.askClose() },
    h('span', { html: ICONS.close }), h('span', { class: 'dg-close-text' }));
  const titleEl = h('h2', { class: 'dg-title', id: 'dg-title' });
  const undoBtn = iconBtn('undo', 'Undo', () => d.undo(), 'dg-icon-btn');
  const redoBtn = iconBtn('redo', 'Redo', () => d.redo(), 'dg-icon-btn');
  const doneBtn = h('button', { type: 'button', class: 'primary-btn dg-done', onClick: () => (d.step === 'calibrate' ? d.setStep('points') : d.finish()) }, 'Next');
  const bar = h('header', { class: 'dg-bar' }, closeBtn, titleEl, undoBtn, redoBtn, doneBtn);

  const gridBtn = iconBtn('grid', 'Show the calibrated grid', () => { d.showGrid = !d.showGrid; render(); d.queueDraw(); });
  const tools = h('div', { class: 'dg-tools' },
    iconBtn('plus', 'Zoom in', () => d.zoomBy(1.6)),
    iconBtn('minus', 'Zoom out', () => d.zoomBy(1 / 1.6)),
    iconBtn('fit', 'Fit the photo', () => { d.fitView(); d.queueDraw(); }),
    gridBtn);

  // Calibration panel.
  const methodBtns = {};
  const methodSeg = h('div', { class: 'segmented dg-methods', role: 'radiogroup', 'aria-label': 'How to calibrate' },
    ...METHODS.map((m) => {
      methodBtns[m] = h('button', { type: 'button', role: 'radio', 'aria-checked': 'false', onClick: () => d.setMethod(m) }, METHOD_NAMES[m]);
      return methodBtns[m];
    }));
  const logSeg = (axis) => {
    const btns = {};
    const el = h('div', { class: 'segmented dg-log', role: 'radiogroup', 'aria-label': `${axis} axis` },
      ...[['lin', 'Linear'], ['log', 'Log']].map(([v, text]) => {
        btns[v] = h('button', {
          type: 'button', role: 'radio', 'aria-checked': 'false',
          onClick: () => { if (axis === 'x') d.xLog = v === 'log'; else d.yLog = v === 'log'; d.update(); },
        }, text);
        return btns[v];
      }));
    return { el, set: (log) => { btns.lin.setAttribute('aria-checked', String(!log)); btns.log.setAttribute('aria-checked', String(log)); } };
  };
  const xLogSeg = logSeg('x');
  const yLogSeg = logSeg('y');
  const logRow = h('div', { class: 'dg-log-row' },
    h('span', { class: 'dg-log-label' }, 'x axis'), xLogSeg.el,
    h('span', { class: 'dg-log-label' }, 'y axis'), yLogSeg.el);

  // One row per reference point: a button to place it, and its values.
  const inputs = {}; // `${method}:${key}:${field}` -> input
  const refRows = {}; // `${method}:${key}` -> { row, btn, state }
  const refList = h('div', { class: 'dg-refs' });
  const valueInput = (m, k, field, label, short, placeholder = '') => {
    const el = h('input', { ...INPUT_ATTRS, class: 'mini-input dg-value', 'aria-label': label, placeholder });
    el.addEventListener('input', () => d.update());
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const all = [...refList.querySelectorAll('input')].filter((i) => !i.closest('[hidden]'));
      const next = all[all.indexOf(el) + 1];
      if (next) next.focus(); else el.blur();
    });
    inputs[`${m}:${k}:${field}`] = el;
    return h('label', { class: 'dg-field' }, h('span', { 'aria-hidden': 'true' }, short), el);
  };
  const FIELDS = {
    axes: (k) => [valueInput('axes', k, 'value', `${REF_LABELS[k]} value`, k[0] === 'x' ? 'x =' : 'y =')],
    length: (k) => (k === 'o'
      ? [valueInput('length', k, 'x', 'Origin x', 'x =', '0'), valueInput('length', k, 'y', 'Origin y', 'y =', '0')]
      : [valueInput('length', k, 'length', 'Length from the origin to the end', 'Length')]),
    four: (k) => [valueInput('four', k, 'x', `${REF_LABELS[k]} x`, 'x ='), valueInput('four', k, 'y', `${REF_LABELS[k]} y`, 'y =')],
  };
  for (const m of METHODS) {
    for (const k of REFS[m]) {
      const state = h('span', { class: 'dg-ref-state' });
      const btn = h('button', { type: 'button', class: 'dg-ref-btn', onClick: () => { d.active = k; render(); d.queueDraw(); } },
        h('span', { class: 'dg-ref-dot', style: `--ref-color: ${refColor(k)}` }),
        h('span', { class: 'dg-ref-name' }, REF_LABELS[k]), state);
      const row = h('div', { class: 'dg-ref', hidden: true }, btn, h('div', { class: 'dg-fields' }, ...FIELDS[m](k)));
      refRows[`${m}:${k}`] = { row, btn, state };
      refList.append(row);
    }
  }
  // "How to use this": open when the view opens, closed once the first marker is placed,
  // unless it has been opened or closed by hand.
  const guideBodies = {};
  for (const m of METHODS) {
    const [when, steps, note] = GUIDES[m];
    guideBodies[m] = h('div', { class: 'dg-guide-body', hidden: true },
      h('p', {}, when), h('ol', {}, ...steps.map((s) => h('li', {}, s))), h('p', { class: 'dg-guide-note' }, note));
  }
  const guideSummary = h('summary', {}, 'How to use this');
  const guide = h('details', { class: 'dg-guide' }, guideSummary, ...Object.values(guideBodies));
  let guideAuto = true;
  guideSummary.addEventListener('click', () => { guideAuto = false; });

  const calHint = h('p', { class: 'dg-hint', 'aria-live': 'polite' });
  const calStatus = h('p', { class: 'dg-status', 'aria-live': 'polite' });
  const calBox = h('div', { class: 'dg-cal' }, methodSeg, guide, logRow, calHint, refList, calStatus);

  // Points panel.
  const ptHint = h('p', { class: 'dg-hint' });
  const ptCount = h('span', { class: 'dg-count', 'aria-live': 'polite' });
  const selText = h('span', { class: 'dg-sel-text', 'aria-live': 'polite' });
  const delBtn = h('button', { type: 'button', class: 'text-btn dg-del', onClick: () => d.deleteSelected() }, 'Delete point');
  const selBox = h('div', { class: 'dg-sel' }, selText, delBtn);
  const clearBtn = h('button', { type: 'button', class: 'text-btn', onClick: () => d.clearPoints() }, 'Clear all');
  const backBtn = h('button', { type: 'button', class: 'secondary-btn', onClick: () => d.setStep('calibrate') }, 'Back to calibration');
  const ptBox = h('div', { class: 'dg-points', hidden: true }, ptHint, h('div', { class: 'dg-count-row' }, ptCount, clearBtn), selBox, h('div', { class: 'dg-actions' }, backBtn));

  const panel = h('div', { class: 'dg-panel' }, calBox, ptBox);

  // A typed value, or null.
  function value(m, k, field) {
    const el = inputs[`${m}:${k}:${field}`];
    const v = parseNumber(el ? el.value : '', 'auto');
    return v === null ? null : v;
  }

  // Back to empty fields and an open guide (a new photo).
  function reset() {
    for (const el of Object.values(inputs)) el.value = '';
    guideAuto = true;
    guide.open = true;
  }

  // The first marker was placed: the guide closes, unless it was opened or closed by hand.
  function markerPlaced() {
    if (guideAuto) { guideAuto = false; guide.open = false; }
  }

  function setUndoState(canUndo, canRedo) {
    undoBtn.disabled = !canUndo;
    redoBtn.disabled = !canRedo;
  }

  function render() {
    const {
      cal, points, method, active,
    } = d;
    const calibrating = d.step === 'calibrate';
    setText(titleEl, calibrating ? 'Calibrate' : 'Tap points');
    setHidden(calBox, !calibrating);
    setHidden(ptBox, calibrating);
    gridBtn.setAttribute('aria-pressed', String(d.showGrid));
    gridBtn.disabled = !cal.ok;
    doneBtn.disabled = !cal.ok || (!calibrating && !points.length);
    setText(doneBtn, doneButtonText(calibrating, points.length));
    setText(closeBtn.lastChild, d.confirmClose ? 'Discard?' : '');
    closeBtn.classList.toggle('is-confirm', !!d.confirmClose);

    if (calibrating) {
      for (const m of METHODS) methodBtns[m].setAttribute('aria-checked', String(m === method));
      setHidden(logRow, method === 'length');
      xLogSeg.set(d.xLog);
      yLogSeg.set(d.yLog);
      const pos = d.refPos[method];
      for (const [key, r] of Object.entries(refRows)) {
        const [m, k] = key.split(':');
        setHidden(r.row, m !== method);
        if (m !== method) continue;
        const isActive = k === active;
        r.row.classList.toggle('is-active', isActive);
        r.row.classList.toggle('is-error', !cal.ok && (cal.refs || []).includes(k) && !!pos[k]);
        r.btn.setAttribute('aria-pressed', String(isActive));
        setText(r.state, refStateText(!!pos[k], isActive));
      }
      for (const m of METHODS) setHidden(guideBodies[m], m !== method);
      setText(calHint, calHintText(REFS[method].every((k) => pos[k]), active));
      const status = calStatusOf(cal);
      setText(calStatus, status.text);
      calStatus.className = status.cls;
    } else {
      setText(ptHint, pointsHintText(points.length));
      setText(ptCount, pointCountText(points.length));
      clearBtn.hidden = !points.length;
      setText(clearBtn, d.confirmClear ? 'Tap again to clear' : 'Clear all');
      const p = d.selected >= 0 && points[d.selected];
      setHidden(selBox, !p);
      if (p && cal.ok) setText(selText, selectedPointText(cal, p));
    }
  }

  return {
    bar, tools, panel, value, reset, markerPlaced, setUndoState, render,
  };
}
