// Shared bits for the text boxes of the Graph tab's rows (Phase 14b).
import { MAX_FIELD } from '../../state/limits.js';

// Every text box of a row stops at MAX_FIELD characters (D68, Phase 12a).
export const INPUT_ATTRS = {
  autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'next',
  maxlength: String(MAX_FIELD),
};

// Set a box's value only when it differs, so the caret isn't moved while typing.
export function syncInput(input, value) {
  if (input.value !== value) input.value = value;
}
