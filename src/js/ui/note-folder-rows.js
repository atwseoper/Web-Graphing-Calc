// Note and folder rows in the Graph tab's list (Phase 10a, D72). A note is plain text and
// is only ever shown as text (a textarea's value: no HTML, no links); a folder is a name
// with buttons to collapse it and to hide or show everything in it.
import { h, setText, setHidden } from './dom.js';
import { ICONS } from './icons.js';
import {
  MAX_NOTE, MAX_FOLDER_NAME, folderRows, folderVisibility, isExpr,
} from '../state/rows.js';

const COUNT_FROM = 0.9; // show "450 / 500" from 90% of the limit, as other capped fields do (D68)

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Keys shared by notes and folder names. `nav` gets -1 / +1 to move focus, `nudge` -1 / +1
// to move the row (Alt+↑ / Alt+↓), and `removeEmpty` deletes a row that has been emptied.
function commonKeys(el, { id, nav, nudge, removeEmpty }, multiline) {
  el.addEventListener('keydown', (e) => {
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      nudge(id, e.key === 'ArrowUp' ? -1 : 1);
      return;
    }
    if (e.key === 'Backspace' && el.value === '' && removeEmpty(id)) {
      e.preventDefault();
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const up = e.key === 'ArrowUp';
      // In a note, ↑ and ↓ move between its lines first.
      if (multiline) {
        const before = el.value.slice(0, el.selectionStart);
        const after = el.value.slice(el.selectionEnd);
        if (up ? before.includes('\n') : after.includes('\n')) return;
      }
      if (nav(id, up ? -1 : 1)) e.preventDefault();
    }
  });
}

function counter() {
  return h('div', { class: 'char-count', hidden: true, 'aria-live': 'polite' });
}

function renderCount(el, length, max) {
  const show = length >= Math.floor(max * COUNT_FROM);
  setHidden(el, !show);
  if (show) setText(el, `${length} / ${max}`);
  el.classList.toggle('is-full', length >= max);
}

// Grow a note to fit its text, when its text or width has changed since it was last fitted.
// This needs the note on screen: in a hidden tab the textarea has no width and a
// scrollHeight of 0, and fitting it there shrank it to one line (the list renders before
// the Graph tab is shown again). So a note that isn't on screen keeps its height, and the
// list fits its notes again when it comes back on screen (createExprList).
export function fitNote(e) {
  const area = e.input;
  const width = area.clientWidth;
  if (!width) return; // not on screen: a hidden tab, a closed folder, or not in the page yet
  const key = `${width}:${area.value}`;
  if (key === e.fitted) return;
  e.fitted = key;
  area.style.height = 'auto';
  area.style.height = `${Math.max(area.scrollHeight, 44)}px`;
}

export function createNoteEls(row, ctx) {
  const { id } = row;
  const input = h('textarea', {
    class: 'note-input', rows: '1', maxlength: String(MAX_NOTE), 'aria-label': 'Note', placeholder: 'Note',
    autocapitalize: 'sentences', spellcheck: 'true',
  });
  const count = counter();
  commonKeys(input, { ...ctx, id }, true);
  const li = h('li', { class: 'expr-row note-row', dataset: { id: String(id) } },
    h('div', { class: 'row-left', 'data-drag': '', title: 'Hold and drag to move' },
      h('span', { class: 'row-icon', html: ICONS.note })),
    h('div', { class: 'expr-main' }, input, count),
    h('div', { class: 'row-actions' },
      h('button', {
        class: 'row-btn', type: 'button', html: ICONS.close, 'aria-label': 'Delete note', onClick: () => ctx.remove(id),
      })));
  const e = {
    kind: 'note', li, input, count, fitted: '',
  };
  input.addEventListener('input', () => {
    ctx.updateRow(id, { text: input.value.slice(0, MAX_NOTE) });
    fitNote(e);
  });
  return e;
}

export function renderNote(e, row) {
  if (e.input.value !== row.text) e.input.value = row.text;
  fitNote(e);
  renderCount(e.count, row.text.length, MAX_NOTE);
}

export function createFolderEls(row, ctx) {
  const { id } = row;
  const toggle = h('button', {
    class: 'folder-toggle', type: 'button', html: ICONS.chevron, 'aria-expanded': 'true',
    onClick: () => {
      const r = ctx.rowById(id);
      if (r) ctx.updateRow(id, { collapsed: !r.collapsed });
    },
  });
  const input = h('input', {
    class: 'folder-name', type: 'text', maxlength: String(MAX_FOLDER_NAME), 'aria-label': 'Folder name', placeholder: 'Folder name',
    autocomplete: 'off', autocapitalize: 'sentences', enterkeyhint: 'next',
  });
  input.addEventListener('input', () => ctx.updateRow(id, { text: input.value.slice(0, MAX_FOLDER_NAME) }));
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      ctx.insertAfter(id); // the folder's first row
    }
  });
  commonKeys(input, { ...ctx, id }, false);
  const summary = h('div', { class: 'folder-summary' });
  const count = counter();
  const eye = h('button', {
    class: 'row-btn folder-eye', type: 'button',
    onClick: () => ctx.toggleHidden(id),
  });
  const li = h('li', { class: 'expr-row folder-row', dataset: { id: String(id) } },
    h('div', { class: 'row-left', 'data-drag': '', title: 'Tap to open or close · hold and drag to move' }, toggle),
    h('div', { class: 'expr-main' }, input, count, summary),
    h('div', { class: 'row-actions' },
      eye,
      h('button', {
        class: 'row-btn', type: 'button', html: ICONS.close, 'aria-label': 'Delete folder (its rows stay)', onClick: () => ctx.remove(id),
      })));
  return {
    kind: 'folder', li, input, toggle, eye, summary, count, eyeState: '',
  };
}

export function renderFolder(e, row, rows) {
  if (e.input.value !== row.text) e.input.value = row.text;
  e.li.classList.toggle('is-collapsed', !!row.collapsed);
  e.toggle.setAttribute('aria-expanded', String(!row.collapsed));
  const name = row.text.trim() || 'folder';
  e.toggle.setAttribute('aria-label', `${row.collapsed ? 'Open' : 'Close'} ${name}`);
  const kids = folderRows(rows, row.id);
  let text = '';
  if (!kids.length) text = 'Empty: drag rows here, or press Enter in the name to add one';
  else if (row.collapsed) {
    const exprs = kids.filter(isExpr).length;
    const notes = kids.length - exprs;
    text = [exprs ? plural(exprs, 'row') : '', notes ? plural(notes, 'note') : ''].filter(Boolean).join(', ');
  }
  setText(e.summary, text);
  setHidden(e.summary, !text);
  const vis = folderVisibility(rows, row.id);
  setHidden(e.eye, vis === 'none');
  if (vis !== e.eyeState) {
    e.eyeState = vis;
    e.eye.innerHTML = vis === 'hidden' ? ICONS.eyeOff : ICONS.eye;
    e.eye.classList.toggle('is-some', vis === 'some');
    e.eye.setAttribute('aria-label', vis === 'hidden' ? 'Show everything in this folder' : 'Hide everything in this folder');
    e.eye.setAttribute('aria-pressed', String(vis !== 'hidden'));
  }
  renderCount(e.count, row.text.length, MAX_FOLDER_NAME);
}
