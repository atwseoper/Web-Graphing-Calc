// A small message at the top of the screen, with an optional action ("Undo").
//
// One toast shows at a time. A lasting toast (`lasting: true`, such as "New version ·
// Reload" or a failed save, Phase 12b) has no timer and stays until it is tapped or closed;
// if another toast takes its place for a moment, it comes back when that one goes. Each
// lasting toast has a key (`key`, or its text): showing one again with the same key
// replaces it, closeToast(key) takes it away, and onClose() is called when the user closes
// it (× or its action).
import { h } from './dom.js';

let current = null; // { el, dismiss, key }
const lasting = new Map(); // key -> { text, options } of lasting toasts not yet closed

// Show the most recent lasting toast still waiting, if nothing else is showing.
function bringBack() {
  if (current || !lasting.size) return;
  const [, last] = [...lasting].pop();
  showToast(last.text, last.options);
}

export function showToast(text, options = {}) {
  const { action = null, ms = 6000 } = options;
  const isLasting = !!options.lasting;
  const key = isLasting ? options.key || text : null;
  if (isLasting) {
    lasting.delete(key); // the newest goes last, so it is the one brought back
    lasting.set(key, { text, options });
  }
  if (current) current.dismiss({ replaced: true });
  const el = h('div', { class: 'toast', role: 'status' }, h('span', { class: 'toast-text' }, text));
  let timer = 0;
  const dismiss = ({ replaced = false, closed = false, quiet = false } = {}) => {
    clearTimeout(timer);
    el.remove();
    if (current && current.el === el) current = null;
    if (isLasting && closed && lasting.has(key) && lasting.get(key).text === text) {
      lasting.delete(key);
      if (!quiet && options.onClose) options.onClose();
    }
    // A toast went away on its own or was closed: bring back a lasting one.
    if (!replaced) bringBack();
  };
  // The buttons stay together: beside a short message, under a long one.
  const buttons = h('div', { class: 'toast-buttons' });
  if (action) {
    buttons.append(h('button', {
      type: 'button', class: 'toast-action',
      onClick: () => {
        dismiss({ closed: true });
        action.onClick();
      },
    }, action.label));
  }
  buttons.append(h('button', { type: 'button', class: 'toast-close', 'aria-label': 'Dismiss', onClick: () => dismiss({ closed: true }) }, '×'));
  el.append(buttons);
  document.body.append(el);
  if (!isLasting) timer = setTimeout(dismiss, ms);
  current = { el, dismiss, key };
  return () => dismiss({ closed: true });
}

// Take away a lasting toast (showing or waiting) because it no longer applies; its onClose
// isn't called, since the user didn't close it.
export function closeToast(key) {
  if (current && current.key === key) {
    current.dismiss({ closed: true, quiet: true });
    return;
  }
  lasting.delete(key);
}
