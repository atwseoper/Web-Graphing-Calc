// Row kinds, folders and reordering (Phase 10a, D72). Pure module – no DOM access.
//
// The Graph tab's rows are one flat array. A row has a kind:
//   'expr'    an expression (the default; rows saved before Phase 10 have no kind)
//   'note'    plain text, at most MAX_NOTE characters, never evaluated
//   'folder'  a named group, at most MAX_FOLDER_NAME characters, one level deep
// A row in a folder has `folder` set to the folder's id (0 = not in a folder). Folders are
// never in folders, and a folder's rows always come straight after it, in order:
// normalizeRows() restores this after anything that could break it.
//
// Reordering works in "slots" of the list as shown: the rows that are visible (rows in a
// collapsed folder aren't), leaving out the row being moved (and, for a folder, its rows).
// Slot k means "before the k-th of those rows"; slot n (their count) means "at the end".

export const ROW_KINDS = ['expr', 'note', 'folder'];
export const MAX_NOTE = 500;
export const MAX_FOLDER_NAME = 40;

export const kindOf = (row) => (row && (row.kind === 'note' || row.kind === 'folder') ? row.kind : 'expr');
export const isExpr = (row) => kindOf(row) === 'expr';
export const isFolder = (row) => kindOf(row) === 'folder';
export const isNote = (row) => kindOf(row) === 'note';
const parentOf = (row) => (row && Number.isInteger(row.folder) && row.folder > 0 ? row.folder : 0);

// Folders first-level only, every row's folder a real folder, and each folder's rows straight
// after it. Returns the same array when nothing needed changing.
export function normalizeRows(rows) {
  const folders = new Set(rows.filter(isFolder).map((r) => r.id));
  let changed = false;
  const fixed = rows.map((r) => {
    const p = parentOf(r);
    const want = isFolder(r) || !folders.has(p) ? 0 : p;
    if (want === (r.folder || 0)) return r;
    changed = true;
    return { ...r, folder: want };
  });
  const children = new Map();
  for (const r of fixed) {
    const p = parentOf(r);
    if (!p) continue;
    if (!children.has(p)) children.set(p, []);
    children.get(p).push(r);
  }
  const out = [];
  for (const r of fixed) {
    if (parentOf(r)) continue;
    out.push(r);
    if (isFolder(r) && children.has(r.id)) out.push(...children.get(r.id));
  }
  if (!changed && out.every((r, i) => r === rows[i])) return rows;
  return out;
}

// The rows of a folder, in order.
export function folderRows(rows, folderId) {
  return rows.filter((r) => parentOf(r) === folderId);
}

// The ids that move together with row `id`: the row, and a folder's rows.
export function blockIds(rows, id) {
  const row = rows.find((r) => r.id === id);
  if (!row) return [];
  return isFolder(row) ? [id, ...folderRows(rows, id).map((r) => r.id)] : [id];
}

function collapsedFolders(rows) {
  return new Set(rows.filter((r) => isFolder(r) && r.collapsed).map((r) => r.id));
}

// The rows the list shows: everything except the rows of collapsed folders.
export function displayRows(rows) {
  const collapsed = collapsedFolders(rows);
  return rows.filter((r) => !collapsed.has(parentOf(r)));
}

// Whether a row is shown in the list.
export function isShown(rows, row) {
  const p = parentOf(row);
  if (!p) return true;
  const f = rows.find((r) => r.id === p);
  return !(f && f.collapsed);
}

// The visible rows other than row `id`'s block: the rows slots count.
export function slotRows(rows, id) {
  const block = new Set(blockIds(rows, id));
  return displayRows(rows).filter((r) => !block.has(r.id));
}

// The slot row `id` is in now.
export function slotOf(rows, id) {
  const shown = displayRows(rows);
  const block = new Set(blockIds(rows, id));
  let k = 0;
  for (const r of shown) {
    if (r.id === id) return k;
    if (!block.has(r.id)) k++;
  }
  return k;
}

// Where row `id` would land if dropped in `slot`: { after, folder }. `after` is the id of
// the row it goes after in the full list (null: the very start); `folder` is the folder it
// joins (0: none).
//
// A row dropped where it already is stays as it is. Otherwise, a row dropped straight
// under an open folder, or among its rows (including just after the last one), joins that
// folder. Under a collapsed folder it goes after the folder and
// all its rows, outside it. A folder never goes into a folder: dropped inside one, it goes
// after that folder's rows.
export function dropTarget(rows, id, slot) {
  const row = rows.find((r) => r.id === id);
  if (!row) return null;
  const list = slotRows(rows, id);
  const s = Math.max(0, Math.min(list.length, Math.round(slot)));
  // Dropped where it was: nothing changes (not even joining the folder just above it).
  if (s === slotOf(rows, id)) {
    const i = rows.indexOf(row);
    return { after: i > 0 ? rows[i - 1].id : null, folder: parentOf(row), same: true };
  }
  const above = s > 0 ? list[s - 1] : null;
  if (!above) return { after: null, folder: 0 };
  const lastOf = (folderId) => {
    const kids = folderRows(rows, folderId).filter((r) => r.id !== id);
    return kids.length ? kids[kids.length - 1].id : folderId;
  };
  if (isFolder(above)) {
    if (isFolder(row) || above.collapsed) return { after: lastOf(above.id), folder: 0 };
    return { after: above.id, folder: above.id };
  }
  const p = parentOf(above);
  if (p) {
    if (isFolder(row)) return { after: lastOf(p), folder: 0 };
    return { after: above.id, folder: p };
  }
  return { after: above.id, folder: 0 };
}

// Move row `id` (and a folder's rows with it) to `slot`. Returns the same array when the
// row doesn't move.
export function moveRow(rows, id, slot) {
  const target = dropTarget(rows, id, slot);
  if (!target || target.same) return rows;
  const block = new Set(blockIds(rows, id));
  const moving = rows.filter((r) => block.has(r.id)).map((r) => (r.id === id && !isFolder(r) && (r.folder || 0) !== target.folder ? { ...r, folder: target.folder } : r));
  const rest = rows.filter((r) => !block.has(r.id));
  const at = target.after === null ? 0 : rest.findIndex((r) => r.id === target.after) + 1;
  const out = normalizeRows([...rest.slice(0, at), ...moving, ...rest.slice(at)]);
  return out.length === rows.length && out.every((r, i) => r === rows[i]) ? rows : out;
}

// Move row `id` one place up (-1) or down (+1) in the list as shown.
export function nudgeRow(rows, id, delta) {
  const slot = slotOf(rows, id) + delta;
  if (slot < 0 || slot > slotRows(rows, id).length) return rows;
  return moveRow(rows, id, slot);
}

// Insert `row` after row `afterId` (null: at the end, outside any folder). A row inserted
// after a folder's name goes first in that folder, which opens; after a row in a folder,
// it joins that folder. A folder inserted inside a folder goes after it.
export function insertRow(rows, afterId, row) {
  let at = rows.length;
  let folder = 0;
  let list = rows;
  const after = afterId == null ? null : rows.find((r) => r.id === afterId);
  if (after) {
    at = rows.indexOf(after) + 1;
    if (isFolder(after)) {
      folder = after.id;
      if (after.collapsed) list = rows.map((r) => (r === after ? { ...r, collapsed: false } : r));
    } else folder = parentOf(after);
  }
  if (isFolder(row) && folder) {
    const last = folderRows(rows, folder).pop();
    at = last ? rows.indexOf(last) + 1 : rows.findIndex((r) => r.id === folder) + 1;
    folder = 0;
  }
  const placed = isFolder(row) ? { ...row, folder: 0 } : { ...row, folder };
  return normalizeRows([...list.slice(0, at), placed, ...list.slice(at)]);
}

// Delete row `id`. A folder's rows stay where they are, outside any folder, unless
// `withRows` is set (D74): then they go too.
export function deleteRow(rows, id, { withRows = false } = {}) {
  const row = rows.find((r) => r.id === id);
  if (!row) return rows;
  if (isFolder(row) && withRows) return rows.filter((r) => r.id !== id && parentOf(r) !== id);
  const left = rows.filter((r) => r.id !== id);
  if (!isFolder(row)) return left;
  return left.map((r) => (parentOf(r) === id ? { ...r, folder: 0 } : r));
}

const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;

// What a folder holds, as the list shows it: expressions are "rows" and notes are counted
// apart. "3 rows, 1 note" for a collapsed folder; `and` joins the two otherwise ("3 rows and
// 1 note" in the delete dialog, D74). '' for an empty folder.
export function folderContentsText(rows, folderId, and = ', ') {
  const kids = folderRows(rows, folderId);
  const exprs = kids.filter(isExpr).length;
  const notes = kids.length - exprs;
  return [exprs ? plural(exprs, 'row') : '', notes ? plural(notes, 'note') : ''].filter(Boolean).join(and);
}

// A folder's eye: 'shown' when every graph in it is visible, 'hidden' when none is, 'some'
// otherwise, and 'none' for a folder with no rows that can be hidden.
export function folderVisibility(rows, folderId) {
  const kids = folderRows(rows, folderId).filter(isExpr);
  if (!kids.length) return 'none';
  const hidden = kids.filter((r) => r.hidden).length;
  if (hidden === 0) return 'shown';
  return hidden === kids.length ? 'hidden' : 'some';
}

// Tapping a folder's eye hides everything in it, or shows everything if all of it is hidden.
export function toggleFolderHidden(rows, folderId) {
  const hide = folderVisibility(rows, folderId) !== 'hidden';
  let changed = false;
  const out = rows.map((r) => {
    if (parentOf(r) !== folderId || !isExpr(r) || r.hidden === hide) return r;
    changed = true;
    return { ...r, hidden: hide };
  });
  return changed ? out : rows;
}

// The analysis only depends on expression rows and their positions: notes and folders
// can change (typing a note, collapsing a folder) without working everything out again.
export function sameForAnalysis(a, b) {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    const ka = kindOf(a[i]);
    if (ka === 'expr' || kindOf(b[i]) !== ka) return false;
  }
  return true;
}

// Typing `"` at the start of an empty expression row turns it into a note (Q20). Returns
// the note's text, or null when the row stays an expression.
export function noteFromTyping(before, after) {
  if (before.trim() !== '' || !after.startsWith('"')) return null;
  return after.slice(1).slice(0, MAX_NOTE);
}
