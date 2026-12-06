// Saving and restoring state. serialize/deserialize are pure; load/save take a
// Storage-like object (localStorage in the browser) so they can be tested.
import { RIEMANN_METHODS } from '../numerics/riemann.js';
import {
  defaultState, defaultSolve, defaultData, newRow, newFit, FIT_MODELS, PALETTE, STATE_VERSION, MAX_ODE_POINTS,
} from './defaults.js';
import { newDataSet, MAX_SETS, DISPLAY_MODES } from '../data/table.js';
import { QUARTILE_METHODS } from '../data/summary.js';
import { MAX_POINTS } from '../data/csv.js';
import {
  normalizeRows, MAX_NOTE, MAX_FOLDER_NAME, ROW_KINDS,
} from './rows.js';
import {
  MAX_FIELD, MAX_ROWS, MAX_FITS_OPENED, MAX_CUSTOM_MODEL, MAX_NAMED_VALUES, MAX_SYSTEM, newCuts,
} from './limits.js';

export const STORAGE_KEY = 'graphcalc:v1';
export const AXIS_TYPES = ['linear', 'log'];
const MAX_HISTORY = 100;

const str = (v, fallback = '') => (typeof v === 'string' ? v : fallback);
const bool = (v, fallback = false) => (typeof v === 'boolean' ? v : fallback);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const oneOf = (v, options, fallback) => (options.includes(v) ? v : fallback);

// The same text as JSON.stringify of the whole state, built part by part so that the data
// sets (by far the largest part: 100,000 points are about 3 MB) are only serialised again
// when they change. Auto-save runs 400 ms after every keystroke (Phase 12b, D77); state is
// immutable, so an unchanged data object is the same object.
const dataJson = new WeakMap(); // data object -> its JSON
function serializedData(data) {
  if (!data || typeof data !== 'object') return JSON.stringify(serializeData(data));
  let json = dataJson.get(data);
  if (json === undefined) {
    json = JSON.stringify(serializeData(data));
    dataJson.set(data, json);
  }
  return json;
}

export function serialize(state) {
  const parts = [
    ['version', JSON.stringify(STATE_VERSION)],
    ['nextId', JSON.stringify(state.nextId)],
    ['rows', JSON.stringify(state.rows.map(serializeRow))],
    ['view', JSON.stringify(state.view)],
    ['settings', JSON.stringify(state.settings)],
    ['calc', JSON.stringify({ history: state.calc.history.slice(-MAX_HISTORY).map(historyEntry) })],
    ['solve', JSON.stringify(state.solve)],
    ['data', serializedData(state.data)],
    ['ui', JSON.stringify(state.ui)],
  ];
  // As JSON.stringify does, leave out what is undefined.
  return `{${parts.filter(([, v]) => v !== undefined).map(([k, v]) => `"${k}":${v}`).join(',')}}`;
}

// Notes and folders (Phase 10a) keep only their own fields, so they add little to a link.
// Expression rows leave out the fields that only folders use.
function serializeRow(row) {
  const kind = row.kind || 'expr';
  if (kind === 'note') {
    return {
      id: row.id, kind, text: row.text, folder: row.folder || 0,
    };
  }
  if (kind === 'folder') {
    return {
      id: row.id, kind, text: row.text, collapsed: !!row.collapsed,
    };
  }
  const { kind: _k, collapsed: _c, ...rest } = row;
  if (!rest.folder) delete rest.folder;
  return rest;
}

// Long lists from the Calc tab (Phase 9a) keep only their summary text when saved, so
// a few 10,000-element results can't fill the browser's storage.
export const MAX_SAVED_LIST = 500;
function historyEntry(h) {
  if (!h.list || h.list.length <= MAX_SAVED_LIST) return h;
  const { list, ...rest } = h;
  return rest;
}

// Points are stored as [x, y, σy, off] to keep saved data small.
function serializeData(data) {
  if (!data) return undefined;
  return {
    nextId: data.nextId,
    active: data.active,
    sets: data.sets.map((set) => ({
      ...set,
      points: set.points.map((p) => [p.x, p.y, p.s, p.off ? 1 : 0]),
    })),
  };
}

// Text cut to at most max characters (never between the two halves of an emoji); onCut()
// is called when anything was cut.
function capText(v, max, onCut) {
  const s = str(v);
  if (s.length <= max) return s;
  onCut();
  const end = /[\uD800-\uDBFF]/.test(s[max - 1]) ? max - 1 : max;
  return s.slice(0, end);
}

// Parse saved JSON, validating every field and falling back to defaults.
export function deserialize(json) {
  return deserializeWithCuts(json).state;
}

// The same, with a record of what was cut to fit the size limits (Phase 12a, D68): every
// text field at MAX_FIELD characters, at most MAX_ROWS rows, and the data limits.
// Returns { state, cuts } (cuts: counts, see limits.js, which cutText puts into words).
export function deserializeWithCuts(json) {
  const cuts = newCuts();
  const d = defaultState();
  let raw;
  try {
    raw = JSON.parse(json);
  } catch {
    return { state: d, cuts };
  }
  if (!raw || typeof raw !== 'object' || raw.version !== STATE_VERSION) return { state: d, cuts };

  const rows = [];
  const seen = new Set();
  if (Array.isArray(raw.rows)) {
    for (const r of raw.rows) {
      if (!r || typeof r !== 'object' || !Number.isInteger(r.id) || seen.has(r.id)) continue;
      seen.add(r.id);
      if (rows.length >= MAX_ROWS) {
        cuts.rowsLeftOut++;
        continue;
      }
      const kind = oneOf(r.kind, ROW_KINDS, 'expr');
      const color = /^#[0-9a-f]{6}$/i.test(r.color) ? r.color : PALETTE[rows.length % PALETTE.length];
      const folder = Number.isInteger(r.folder) && r.folder > 0 ? r.folder : 0;
      if (kind !== 'expr') {
        // Notes and folders are plain text (D72), capped at their lengths, with no colour.
        const text = kind === 'note'
          ? capText(r.text, MAX_NOTE, () => { cuts.notesShortened++; })
          : capText(r.text, MAX_FOLDER_NAME, () => { cuts.folderNamesShortened++; });
        const row = newRow(r.id, '', text, kind);
        if (kind === 'note') row.folder = folder;
        else row.collapsed = bool(r.collapsed);
        rows.push(row);
        continue;
      }
      let shortened = false;
      const field = (v) => capText(v, MAX_FIELD, () => { shortened = true; });
      const row = newRow(r.id, color, field(r.text));
      row.folder = folder;
      row.hidden = bool(r.hidden);
      row.domainMin = field(r.domainMin);
      row.domainMax = field(r.domainMax);
      row.showTable = bool(r.showTable);
      row.tableStart = field(r.tableStart);
      row.tableStep = field(r.tableStep);
      row.sliderMin = field(r.sliderMin);
      row.sliderMax = field(r.sliderMax);
      row.sliderStep = field(r.sliderStep);
      row.showAnalysis = bool(r.showAnalysis);
      row.showDeriv = bool(r.showDeriv);
      row.atX = field(r.atX);
      row.intFrom = field(r.intFrom);
      row.intTo = field(r.intTo);
      row.riemann = RIEMANN_METHODS.includes(r.riemann) ? r.riemann : '';
      row.riemannN = field(r.riemannN);
      row.taylor = bool(r.taylor);
      row.taylorN = field(r.taylorN);
      row.taylorAt = field(r.taylorAt);
      row.secant = bool(r.secant);
      row.secantH = field(r.secantH);
      row.sequence = bool(r.sequence);
      row.cobweb = bool(r.cobweb);
      row.cobwebN = field(r.cobwebN);
      if (Array.isArray(r.odePoints)) {
        const points = r.odePoints.filter((p) => Array.isArray(p) && num(p[0]) !== null && num(p[1]) !== null);
        cuts.odePointsLeftOut += Math.max(0, points.length - MAX_ODE_POINTS);
        row.odePoints = points.slice(0, MAX_ODE_POINTS).map((p) => [p[0], p[1]]);
      }
      if (shortened) cuts.rowsShortened++;
      rows.push(row);
    }
  }
  const maxId = rows.reduce((m, r) => Math.max(m, r.id), 0);

  let view = null;
  if (raw.view && typeof raw.view === 'object') {
    const v = { cx: num(raw.view.cx), cy: num(raw.view.cy), scaleX: num(raw.view.scaleX), scaleY: num(raw.view.scaleY) };
    // The view is in axis coordinates (log10 on a log axis, Phase 7a), so it records
    // which axes were log; the graph converts it if the settings say otherwise.
    if (v.cx !== null && v.cy !== null && v.scaleX > 0 && v.scaleY > 0) {
      view = { ...v, logX: bool(raw.view.logX), logY: bool(raw.view.logY) };
    }
  }

  const s = raw.settings || {};
  const history = Array.isArray(raw.calc && raw.calc.history)
    ? raw.calc.history
      .filter((h) => h && typeof h.input === 'string')
      .slice(-MAX_HISTORY)
      .map((h) => {
        let shortened = false;
        const field = (v, max = MAX_FIELD) => capText(v, max, () => { shortened = true; });
        const entry = { input: field(h.input), output: field(h.output), value: num(h.value), error: bool(h.error) };
        if (Array.isArray(h.list) && h.list.length <= MAX_SAVED_LIST) entry.list = h.list.map((v) => (typeof v === 'number' ? v : NaN));
        if (typeof h.note === 'string' && h.note) entry.note = field(h.note, 300);
        if (Number.isInteger(h.count) && h.count >= 0) entry.count = h.count;
        if (shortened) cuts.historyShortened++;
        return entry;
      })
    : [];

  const state = {
    version: STATE_VERSION,
    nextId: Math.max(Number.isInteger(raw.nextId) ? raw.nextId : 0, maxId + 1),
    rows: rows.length ? normalizeRows(rows) : d.rows,
    view,
    settings: {
      angle: oneOf(s.angle, ['rad', 'deg'], 'rad'),
      grid: oneOf(s.grid, ['cartesian', 'polar'], 'cartesian'),
      keypad: oneOf(s.keypad, ['auto', 'always', 'never'], 'auto'),
      pretty: oneOf(s.pretty, ['on', 'off'], 'on'),
      xAxis: oneOf(s.xAxis, AXIS_TYPES, 'linear'),
      yAxis: oneOf(s.yAxis, AXIS_TYPES, 'linear'),
      quartiles: oneOf(s.quartiles, QUARTILE_METHODS, 'ti'),
      listIndex: oneOf(s.listIndex, ['1', '0'], '1'),
    },
    calc: { history },
    solve: deserializeSolve(raw.solve, cuts),
    data: deserializeData(raw.data, cuts),
    ui: { tab: oneOf(raw.ui && raw.ui.tab, ['graph', 'solve', 'data', 'calc'], 'graph') },
  };
  return { state, cuts };
}

// Named values ({ a: '2' }): at most MAX_NAMED_VALUES of them, each at most MAX_FIELD
// characters, names of at most 8. onCut() is called when anything was cut.
function namedValues(raw, onCut) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  let n = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v !== 'string' || k.length > 8) continue;
    if (n >= MAX_NAMED_VALUES) {
      onCut();
      break;
    }
    out[k] = capText(v, MAX_FIELD, onCut);
    n++;
  }
  return out;
}

const COLOR = /^#[0-9a-f]{6}$/i;
const cell = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function deserializeData(raw, cuts) {
  const d = defaultData();
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.sets)) return d;
  const ids = new Set();
  let maxId = 0;
  const takeId = (id) => {
    if (!Number.isInteger(id) || id < 1 || ids.has(id)) return null;
    ids.add(id);
    maxId = Math.max(maxId, id);
    return id;
  };
  const sets = [];
  for (const r of raw.sets) {
    if (!r || typeof r !== 'object' || !Array.isArray(r.points)) continue;
    if (sets.length >= MAX_SETS) {
      cuts.setsLeftOut++;
      continue;
    }
    const id = takeId(r.id);
    if (id === null) continue;
    const points = [];
    cuts.pointsLeftOut += Math.max(0, r.points.length - MAX_POINTS);
    for (const p of r.points.slice(0, MAX_POINTS)) {
      if (!Array.isArray(p)) continue;
      const s = cell(p[2]);
      points.push({ x: cell(p[0]), y: cell(p[1]), s: s !== null && s > 0 ? s : null, off: p[3] === 1 });
    }
    const fits = [];
    if (Array.isArray(r.fits)) {
      cuts.fitsLeftOut += Math.max(0, r.fits.length - MAX_FITS_OPENED);
      for (const f of r.fits.slice(0, MAX_FITS_OPENED)) {
        if (!f || typeof f !== 'object') continue;
        const fid = takeId(f.id);
        if (fid === null || !FIT_MODELS.includes(f.model)) continue;
        let shortened = false;
        const onCut = () => { shortened = true; };
        const start = namedValues(f.start, onCut);
        const custom = capText(f.custom, MAX_CUSTOM_MODEL, onCut);
        if (shortened) cuts.fitsShortened++;
        fits.push(newFit(fid, COLOR.test(f.color) ? f.color : PALETTE[fits.length % PALETTE.length], f.model, {
          hidden: bool(f.hidden),
          degree: Number.isInteger(f.degree) && f.degree >= 2 && f.degree <= 6 ? f.degree : 2,
          custom,
          start,
          weighted: bool(f.weighted, true),
          bands: oneOf(f.bands, ['none', 'conf', 'both'], 'none'),
          residuals: bool(f.residuals),
        }));
      }
    }
    let renamed = false;
    const name = (v, max, fallback) => capText(typeof v === 'string' ? v : fallback, max, () => { renamed = true; });
    const setName = name(r.name, 60, '') || `Data ${id}`;
    const xName = name(r.xName, 40, 'x') || 'x';
    const yName = name(r.yName, 40, 'y') || 'y';
    if (renamed) cuts.namesShortened++;
    sets.push(newDataSet(id, COLOR.test(r.color) ? r.color : PALETTE[sets.length % PALETTE.length], setName, points, {
      hidden: bool(r.hidden),
      decimal: oneOf(r.decimal, ['point', 'comma'], 'point'),
      xName,
      yName,
      hasSigma: bool(r.hasSigma),
      display: oneOf(r.display, DISPLAY_MODES, 'scatter'),
      histColumn: oneOf(r.histColumn, ['x', 'y'], 'x'),
      binWidth: num(r.binWidth) > 0 ? r.binWidth : null,
      fits,
    }));
  }
  const active = sets.some((s) => s.id === raw.active) ? raw.active : sets.length ? sets[0].id : null;
  return { sets, nextId: Math.max(Number.isInteger(raw.nextId) ? raw.nextId : 1, maxId + 1), active };
}

function deserializeSolve(raw, cuts) {
  const d = defaultSolve();
  if (!raw || typeof raw !== 'object') return d;
  const onCut = () => { cuts.solveShortened = 1; };
  const field = (v) => capText(v, MAX_FIELD, onCut);
  const given = namedValues(raw.given, onCut);
  let system = d.system;
  if (Array.isArray(raw.system)) {
    const all = raw.system.filter((t) => typeof t === 'string');
    if (all.length > MAX_SYSTEM) onCut();
    system = all.slice(0, MAX_SYSTEM).map(field);
    if (!system.length) system = d.system;
  }
  return {
    mode: oneOf(raw.mode, ['equation', 'polynomial', 'system'], 'equation'),
    equation: field(raw.equation),
    solveFor: field(raw.solveFor),
    given,
    from: field(raw.from),
    to: field(raw.to),
    polynomial: field(raw.polynomial),
    system,
  };
}

export function load(storage) {
  return loadWithCuts(storage).state;
}

// The saved work, with what was cut to fit the size limits ({ state, cuts }): work saved
// before Phase 12 can be over them.
export function loadWithCuts(storage) {
  try {
    const json = storage.getItem(STORAGE_KEY);
    return json ? deserializeWithCuts(json) : { state: defaultState(), cuts: newCuts() };
  } catch {
    return { state: defaultState(), cuts: newCuts() };
  }
}

export function save(storage, state) {
  return saveChecked(storage, state).ok;
}

// Save, and say how it went (Phase 12b, D77): { ok, chars, reason } with chars the length of
// the saved text (what localStorage counts) and reason, when it failed, 'full' (the
// browser's storage for the site is full: other pages on the same site share it) or
// 'unavailable' (storage refused altogether, such as turned off).
export function saveChecked(storage, state) {
  let json;
  try {
    json = serialize(state);
  } catch {
    return { ok: false, chars: 0, reason: 'unavailable' };
  }
  if (!storage) return { ok: false, chars: json.length, reason: 'unavailable' };
  try {
    storage.setItem(STORAGE_KEY, json);
    return { ok: true, chars: json.length, reason: null };
  } catch (e) {
    // Keep working either way; the caller tells the user.
    return { ok: false, chars: json.length, reason: isQuotaError(e) ? 'full' : 'unavailable' };
  }
}

function isQuotaError(e) {
  return !!e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014);
}
