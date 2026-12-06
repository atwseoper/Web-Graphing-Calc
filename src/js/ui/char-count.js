// The character count under a capped text field (D68, D72, Phase 12a): hidden until the
// text reaches 90% of its limit, then “1,834 / 2,000”, red once full.
import { h, setText, setHidden } from './dom.js';
import { charCountText } from '../state/limits.js';

export function createCharCount() {
  return h('div', { class: 'char-count', hidden: true, 'aria-live': 'polite' });
}

export function renderCharCount(el, length, max) {
  const text = charCountText(length, max);
  setHidden(el, !text);
  if (text) setText(el, text);
  el.classList.toggle('is-full', length >= max);
}

// Keep a count under an input or textarea up to date as it is typed in (and when its value
// is set from code: call the returned function).
export function attachCharCount(input, el, max) {
  const update = () => renderCharCount(el, input.value.length, max);
  input.addEventListener('input', update);
  update();
  return update;
}
