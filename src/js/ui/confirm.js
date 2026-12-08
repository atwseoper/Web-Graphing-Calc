// A short question in a card, answered with one of a few buttons (D74): deleting a folder
// that has rows in it ("keep them, or delete them too?") and opening a shared link ("Open a
// shared project?", D47; on this card since Phase 14c).
//
// A bottom sheet on phones, centred above; focus stays on the buttons and the first one
// (Cancel) has it first; Escape or a tap on the backdrop answers with the first button's
// value. All text is set as text.
import { h } from './dom.js';

const BUTTON_CLASS = { secondary: 'secondary-btn', primary: 'primary-btn', danger: 'secondary-btn danger-outline-btn' };

export function createConfirm({ backdrop }) {
  const dialog = backdrop.querySelector('.confirm-dialog');
  const base = backdrop.id;
  dialog.setAttribute('aria-labelledby', `${base}-title`);

  let buttons = [];
  let cancelValue = null;
  let resolvePending = null;
  let returnFocus = null;

  function finish(answer) {
    if (!resolvePending) return;
    const resolve = resolvePending;
    resolvePending = null;
    backdrop.hidden = true;
    // Inputs aren't refocused, so the keypad stays closed.
    if (returnFocus && returnFocus.isConnected && !(returnFocus instanceof HTMLInputElement)) returnFocus.focus();
    returnFocus = null;
    resolve(answer);
  }

  // text: the question or summary, in bold. lead: a plain paragraph before it; warning: a
  // line in orange after it (what opening an over-size link would cut); note: small print.
  // actions: [{ label, value, kind: 'secondary' | 'primary' | 'danger' }], Cancel first.
  // Resolves to the value of the button pressed (the first one's for Escape, the backdrop,
  // or a newer question taking its place).
  function ask({ title, lead = '', text, warning = '', note = '', actions }) {
    if (resolvePending) {
      const previous = resolvePending;
      resolvePending = null;
      previous(cancelValue);
    } else {
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    cancelValue = actions[0].value;
    buttons = actions.map(({ label, value, kind = 'secondary' }) => h('button', {
      type: 'button', class: BUTTON_CLASS[kind] || BUTTON_CLASS.secondary, onClick: () => finish(value),
    }, label));
    const parts = [
      lead && h('p', { id: `${base}-lead` }, lead),
      h('p', { class: 'confirm-summary', id: `${base}-text` }, text),
      warning && h('p', { class: 'confirm-warning', id: `${base}-warning` }, warning),
      note && h('p', { class: 'confirm-note', id: `${base}-note` }, note),
    ].filter(Boolean);
    dialog.setAttribute('aria-describedby', parts.map((p) => p.id).join(' '));
    dialog.replaceChildren(
      h('h2', { id: `${base}-title` }, title),
      ...parts,
      h('div', { class: `confirm-actions${buttons.length > 2 ? ' is-many' : ''}` }, ...buttons),
    );
    backdrop.hidden = false;
    buttons[0].focus();
    return new Promise((resolve) => { resolvePending = resolve; });
  }

  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) finish(cancelValue); });
  document.addEventListener('keydown', (e) => {
    if (backdrop.hidden) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      finish(cancelValue);
    } else if (e.key === 'Tab') {
      // Keep focus on the buttons, in a loop.
      e.preventDefault();
      const i = buttons.indexOf(document.activeElement);
      const n = buttons.length;
      const next = i < 0 ? (e.shiftKey ? n - 1 : 0) : (i + (e.shiftKey ? n - 1 : 1)) % n;
      buttons[next].focus();
    }
  }, true);
  // Anything that tries to take focus elsewhere while the card is open gets it back.
  document.addEventListener('focusin', (e) => {
    if (!backdrop.hidden && !dialog.contains(e.target) && buttons.length) buttons[0].focus();
  });

  return {
    ask,
    cancel: () => finish(cancelValue),
    isOpen: () => !backdrop.hidden,
  };
}
