// Telling the user how saving is going (Phase 12b, D77), after each auto-save.
//
// A failed save gets a lasting warning with “Save project file”: until saving works again
// (it then goes by itself), or until the user closes it, after which it comes back if saves
// are still failing two minutes later. Getting near the limit gets a short warning, once
// each time the work grows past 80% of it.
import { showToast, closeToast } from './toast.js';
import { storageNotice } from '../state/storage.js';

const KEY = 'storage';
const AGAIN_AFTER_MS = 2 * 60 * 1000;

export function createStorageStatus({ saveProjectFile, now = () => Date.now() }) {
  let shown = null; // the text of the lasting warning showing (or waiting), if any
  let closedAt = -Infinity; // when the user last closed it
  let near = false; // warned about being near the limit since last below it

  function update(result, state) {
    const notice = storageNotice(result, state);
    const failed = notice && notice.level !== 'near';
    if (!failed) {
      if (shown) closeToast(KEY);
      shown = null;
      closedAt = -Infinity;
      if (notice && !near) {
        showToast(notice.text, { ms: 15000, action: { label: 'Save project file', onClick: saveProjectFile } });
      }
      near = !!notice;
      return;
    }
    if (shown === notice.text || now() - closedAt < AGAIN_AFTER_MS) return;
    shown = notice.text;
    showToast(notice.text, {
      lasting: true,
      key: KEY,
      action: { label: 'Save project file', onClick: saveProjectFile },
      onClose: () => {
        shown = null;
        closedAt = now();
      },
    });
  }

  return { update };
}
