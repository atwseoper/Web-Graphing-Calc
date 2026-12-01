// Dragging rows to reorder them (Phase 10a, D72). The left-hand column of every row (the
// colour swatch, row number, note icon or folder arrow, marked with grip dots) is its drag
// handle: with a mouse, press and move; on touch, press and hold for a moment first, so an
// ordinary swipe still scrolls the list. A tap still does the button's usual job. Where a
// row lands is worked out by state/rows.js, in "slots" of the list as shown.
import { h } from './dom.js';
import { blockIds, slotRows, slotOf, dropTarget } from '../state/rows.js';

const HOLD_MS = 350; // touch: how long to hold before the row lifts
const SLOP_TOUCH = 10; // px a finger may wander while holding before it counts as scrolling
const SLOP_MOUSE = 4; // px the mouse must move before a press becomes a drag
const EDGE = 48; // px from the scroller's edge where the list scrolls by itself
const MAX_SCROLL = 14; // px per frame at the very edge

function scrollParent(el) {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return document.scrollingElement || document.documentElement;
}

export function createRowDrag({ listEl, getRows, onMove }) {
  const indicator = h('div', { class: 'drop-indicator', hidden: true, 'aria-hidden': 'true' });
  let pending = null; // { id, pointerId, x0, y0, x, y, type, timer, handle }
  let drag = null; // { id, rows, block, others, startSlot, slot, y0, scroller, scroll0, raf, handle, pointerId }
  let suppressClickUntil = 0;

  const liOf = (id) => listEl.querySelector(`li[data-id="${id}"]`);
  const listY = (clientY) => clientY - listEl.getBoundingClientRect().top;

  function cancelPending() {
    if (pending) clearTimeout(pending.timer);
    pending = null;
  }

  listEl.addEventListener('pointerdown', (e) => {
    if (drag || pending || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const handle = e.target.closest('[data-drag]');
    const li = handle && handle.closest('li[data-id]');
    if (!li || !listEl.contains(li)) return;
    pending = {
      id: Number(li.dataset.id), pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, type: e.pointerType, handle,
    };
    if (e.pointerType !== 'mouse') pending.timer = setTimeout(() => start(), HOLD_MS);
  });

  window.addEventListener('pointermove', (e) => {
    if (drag && e.pointerId === drag.pointerId) {
      drag.y = e.clientY;
      update();
      return;
    }
    if (!pending || e.pointerId !== pending.pointerId) return;
    pending.x = e.clientX;
    pending.y = e.clientY;
    const moved = Math.hypot(e.clientX - pending.x0, e.clientY - pending.y0);
    if (pending.type === 'mouse') {
      if (moved > SLOP_MOUSE) start();
    } else if (moved > SLOP_TOUCH) cancelPending(); // a swipe: let the list scroll
  });

  const finish = (e, commit) => {
    if (pending && (!e || e.pointerId === pending.pointerId)) cancelPending();
    if (drag && (!e || e.pointerId === drag.pointerId)) end(commit);
  };
  window.addEventListener('pointerup', (e) => finish(e, true));
  window.addEventListener('pointercancel', (e) => finish(e, false));
  window.addEventListener('blur', () => finish(null, false));
  window.addEventListener('keydown', (e) => {
    if (drag && e.key === 'Escape') {
      e.preventDefault();
      end(false);
    }
  }, true);
  // Once a row has lifted, the finger moves it instead of scrolling the list.
  listEl.addEventListener('touchmove', (e) => {
    if (drag) e.preventDefault();
  }, { passive: false });
  // A long press on the handle shouldn't open a context menu, and the tap that ends a drag
  // shouldn't also toggle the row.
  listEl.addEventListener('contextmenu', (e) => {
    if (e.target.closest('[data-drag]')) e.preventDefault();
  });
  listEl.addEventListener('click', (e) => {
    if (Date.now() < suppressClickUntil && e.target.closest('[data-drag]')) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  function start() {
    const p = pending;
    cancelPending();
    const rows = getRows();
    if (!p || !rows.some((r) => r.id === p.id)) return;
    const block = blockIds(rows, p.id).map(liOf).filter((el) => el && !el.hidden);
    const others = slotRows(rows, p.id).map((r) => liOf(r.id)).filter(Boolean);
    if (!block.length) return;
    const scroller = scrollParent(listEl);
    drag = {
      id: p.id, rows, block, others, pointerId: p.pointerId, handle: p.handle,
      startSlot: slotOf(rows, p.id), slot: slotOf(rows, p.id),
      y0: listY(p.y0), y: p.y, scroller, raf: 0,
    };
    try {
      p.handle.setPointerCapture(p.pointerId);
    } catch { /* the pointer has already gone */ }
    if (document.activeElement instanceof HTMLElement && listEl.contains(document.activeElement)) document.activeElement.blur();
    if (navigator.vibrate) {
      try {
        navigator.vibrate(12);
      } catch { /* not allowed */ }
    }
    listEl.classList.add('is-reordering');
    for (const el of block) el.classList.add('is-dragging');
    listEl.append(indicator);
    indicator.hidden = false;
    update();
    tick();
  }

  // Keep scrolling while the pointer is held near the top or bottom of the list's scroller.
  function tick() {
    if (!drag) return;
    const r = drag.scroller.getBoundingClientRect();
    const top = Math.max(r.top, 0);
    const bottom = Math.min(r.bottom, window.innerHeight);
    let dy = 0;
    if (drag.y < top + EDGE) dy = -MAX_SCROLL * Math.min(1, (top + EDGE - drag.y) / EDGE);
    else if (drag.y > bottom - EDGE) dy = MAX_SCROLL * Math.min(1, (drag.y - (bottom - EDGE)) / EDGE);
    if (dy) {
      const before = drag.scroller.scrollTop;
      drag.scroller.scrollTop += dy;
      if (drag.scroller.scrollTop !== before) update();
    }
    drag.raf = requestAnimationFrame(tick);
  }

  function update() {
    const y = listY(drag.y);
    const dy = y - drag.y0;
    for (const el of drag.block) el.style.transform = `translateY(${dy}px)`;
    // The slot: how many of the other rows have their middle above the pointer.
    let slot = 0;
    for (const el of drag.others) if (el.offsetTop + el.offsetHeight / 2 < y) slot++;
    drag.slot = slot;
    let lineY;
    if (!drag.others.length) lineY = drag.block[0].offsetTop;
    else if (slot === 0) lineY = drag.others[0].offsetTop;
    else {
      const prev = drag.others[slot - 1];
      lineY = prev.offsetTop + prev.offsetHeight;
    }
    const target = dropTarget(drag.rows, drag.id, slot);
    indicator.style.top = `${lineY - 1}px`;
    indicator.classList.toggle('is-in-folder', !!(target && target.folder));
  }

  function end(commit) {
    const d = drag;
    drag = null;
    cancelAnimationFrame(d.raf);
    try {
      d.handle.releasePointerCapture(d.pointerId);
    } catch { /* already released */ }
    for (const el of d.block) {
      el.style.transform = '';
      el.classList.remove('is-dragging');
    }
    listEl.classList.remove('is-reordering');
    indicator.hidden = true;
    indicator.remove();
    suppressClickUntil = Date.now() + 400;
    if (commit && d.slot !== d.startSlot) onMove(d.id, d.slot);
  }

  return { isDragging: () => !!drag };
}
