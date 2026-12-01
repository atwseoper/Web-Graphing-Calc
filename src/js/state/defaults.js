// Default state, colour palette and row helpers.

// Curve colours chosen to read well on both light and dark backgrounds and to stay
// distinguishable for common colour-vision deficiencies (blue/orange/teal lead).
export const PALETTE = ['#2f6fed', '#e8590c', '#0f9d8a', '#c2255c', '#7048e8', '#5c940d', '#d6336c', '#1098ad'];

export const STATE_VERSION = 1;
export const MAX_ODE_POINTS = 12;

export function newRow(id, color, text = '', kind = 'expr') {
  return {
    id, text, color, hidden: false,
    // Phase 10a (D72): 'expr' | 'note' | 'folder', the folder the row is in (0 = none), and
    // whether a folder is collapsed in the list. See state/rows.js.
    kind, folder: 0, collapsed: false,
    domainMin: '', domainMax: '',
    showTable: false, tableStart: '', tableStep: '',
    sliderMin: '', sliderMax: '', sliderStep: '',
    showAnalysis: false, showDeriv: false, atX: '', intFrom: '', intTo: '',
    // Visual calculus (Phase 6b): Riemann sums ('' = off, or 'left' | 'right' | 'mid' |
    // 'trap') with n rectangles, a Taylor polynomial of a degree about a point, and a
    // secant through x and x + h.
    riemann: '', riemannN: '', taylor: false, taylorN: '', taylorAt: '', secant: false, secantH: '',
    odePoints: [], // [[x, y], …]: starting points of solution curves (slope fields)
    // Sequences (Phase 9b): "Plot as sequence" (points at whole numbers) for y = f(x) and
    // u(n) = … rows, and a cobweb diagram of n steps for first-order recurrences.
    sequence: false, cobweb: false, cobwebN: '',
  };
}

export function defaultSolve() {
  return {
    mode: 'equation', // 'equation' | 'polynomial' | 'system'
    equation: '', solveFor: '', given: {}, from: '', to: '',
    polynomial: '',
    system: ['', ''],
  };
}

export function defaultData() {
  return { sets: [], nextId: 1, active: null };
}

// Fit models (D27). 'poly' uses degree; 'custom' uses the model text.
export const FIT_MODELS = ['line', 'poly', 'exp', 'power', 'log', 'logistic', 'sin', 'gauss', 'custom'];

export function newFit(id, color, model = 'line', extra = {}) {
  return {
    id, model, color, hidden: false,
    degree: 2, custom: '', start: {},
    weighted: true, // use σy when the data set has it
    bands: 'none', // 'none' | 'conf' | 'both'
    residuals: false,
    ...extra,
  };
}

// Every colour in use: expression rows, data sets and their fits.
export function usedColors(state) {
  const out = state.rows.filter((r) => !r.kind || r.kind === 'expr').map((r) => ({ color: r.color }));
  for (const set of (state.data && state.data.sets) || []) {
    out.push({ color: set.color });
    for (const f of set.fits) out.push({ color: f.color });
  }
  return out;
}

// The least-used palette colour, in palette order.
export function nextColor(rows) {
  const counts = new Map(PALETTE.map((c) => [c, 0]));
  for (const r of rows) {
    if (r.kind && r.kind !== 'expr') continue; // notes and folders have no colour of their own
    if (counts.has(r.color)) counts.set(r.color, counts.get(r.color) + 1);
  }
  let best = PALETTE[0];
  for (const c of PALETTE) if (counts.get(c) < counts.get(best)) best = c;
  return best;
}

export function defaultState() {
  return {
    version: STATE_VERSION,
    nextId: 3,
    rows: [newRow(1, PALETTE[0], 'y = sin(x)'), newRow(2, PALETTE[1])],
    view: null, // null = home view for the current screen size
    settings: {
      angle: 'rad', grid: 'cartesian', keypad: 'auto', pretty: 'on', xAxis: 'linear', yAxis: 'linear', quartiles: 'ti',
      // List positions count from 1 or 0 (D61): the device's setting, like the keypad.
      listIndex: '1',
    },
    calc: { history: [] },
    solve: defaultSolve(),
    data: defaultData(),
    ui: { tab: 'graph' },
  };
}
