// Size limits for a project (Phase 12a, D68, D76). Pure module – no DOM access.
//
// Every text field of a project holds at most MAX_FIELD characters (an expression row and
// its small boxes, the Calc line, Solve inputs, fit starting values), and a project holds at
// most MAX_ROWS rows, notes and folders included. Typing stops at the limits, and warnings
// come first: a character count under a field from FIELD_COUNT_FROM, and a note under the
// list from ROWS_WARN_FROM. A project or link over the limits opens with the excess cut,
// and cutText says exactly what was cut, so nothing is cut silently.
import { MAX_NOTE, MAX_FOLDER_NAME } from './rows.js';
import { MAX_SETS } from '../data/table.js';
import { MAX_POINTS } from '../data/csv.js';

export const MAX_FIELD = 2000;
export const FIELD_COUNT_FROM = 1800;
export const MAX_ROWS = 500;
export const ROWS_WARN_FROM = 450;
export const MAX_FITS_OPENED = 20; // fits per data set in an opened project (the Data tab adds up to 8)
export const MAX_CUSTOM_MODEL = 500; // characters in a custom fit model
export const MAX_NAMED_VALUES = 50; // Solve's given values, a fit's starting values
export const MAX_SYSTEM = 12; // equations in a Solve system

// A fresh record of what deserialize cut: every count starts at 0.
export function newCuts() {
  return {
    rowsShortened: 0,
    rowsLeftOut: 0,
    notesShortened: 0,
    folderNamesShortened: 0,
    odePointsLeftOut: 0,
    historyShortened: 0,
    solveShortened: 0,
    setsLeftOut: 0,
    pointsLeftOut: 0,
    fitsLeftOut: 0,
    fitsShortened: 0,
    namesShortened: 0,
  };
}

export const anyCut = (cuts) => !!cuts && Object.values(cuts).some((n) => n > 0);

const grouped = (n) => n.toLocaleString('en-GB');
const plural = (n, one, many = `${one}s`) => `${grouped(n)} ${n === 1 ? one : many}`;

function listText(parts) {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

// “2 rows shortened to 2,000 characters and 40 rows left out (a project holds 500)”, or ''
// when nothing was cut. Counts only, never text from the project (D50).
export function cutText(cuts) {
  if (!anyCut(cuts)) return '';
  const c = cuts;
  const parts = [];
  if (c.rowsShortened) parts.push(`${plural(c.rowsShortened, 'row')} shortened to ${grouped(MAX_FIELD)} characters`);
  if (c.rowsLeftOut) parts.push(`${plural(c.rowsLeftOut, 'row')} left out (a project holds ${grouped(MAX_ROWS)})`);
  if (c.notesShortened) parts.push(`${plural(c.notesShortened, 'note')} shortened to ${grouped(MAX_NOTE)} characters`);
  if (c.folderNamesShortened) parts.push(`${plural(c.folderNamesShortened, 'folder name')} shortened to ${MAX_FOLDER_NAME} characters`);
  if (c.odePointsLeftOut) parts.push(`${plural(c.odePointsLeftOut, 'slope-field starting point')} left out`);
  if (c.historyShortened) parts.push(`${plural(c.historyShortened, 'Calc entry', 'Calc entries')} shortened`);
  if (c.solveShortened) parts.push('Solve inputs shortened');
  if (c.setsLeftOut) parts.push(`${plural(c.setsLeftOut, 'data set')} left out (a project holds ${MAX_SETS})`);
  if (c.pointsLeftOut) parts.push(`${plural(c.pointsLeftOut, 'data point')} left out (a data set holds ${grouped(MAX_POINTS)})`);
  if (c.fitsLeftOut) parts.push(`${plural(c.fitsLeftOut, 'fit')} left out`);
  if (c.fitsShortened) parts.push(`${plural(c.fitsShortened, 'fit')} with a shortened model or starting value`);
  if (c.namesShortened) parts.push(`${plural(c.namesShortened, 'data set or column name')} shortened`);
  return listText(parts);
}

// The note under the Graph tab's list: '' below ROWS_WARN_FROM rows.
export function rowLimitText(count) {
  if (count >= MAX_ROWS) return `${grouped(MAX_ROWS)} rows is the limit, so nothing more can be added. Delete some rows to add others.`;
  if (count >= ROWS_WARN_FROM) return `${grouped(count)} of ${grouped(MAX_ROWS)} rows used. A project holds at most ${grouped(MAX_ROWS)}.`;
  return '';
}

// The count under a text field, such as “1,834 / 2,000”, or '' while it isn't shown: from
// 90% of the limit (FIELD_COUNT_FROM for MAX_FIELD; 450 of a note's 500).
export function charCountText(length, max = MAX_FIELD) {
  return length >= Math.floor(max * 0.9) ? `${grouped(length)} / ${grouped(max)}` : '';
}
