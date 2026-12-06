// Warnings about saving (Phase 12b, D75, D77). Pure module – no DOM access.
//
// The work is saved in localStorage, which holds about 5 MB per site whatever the disk
// (Chrome 158: 5,242,308 characters; navigator.storage.estimate() reports on IndexedDB and
// the Cache API, not this, so it can't be used). The saved text's own length is measured
// instead, against a cautious STORAGE_ALLOWANCE, with a warning from STORAGE_WARN_FROM
// (80%). Browsers that allow less (some versions of Safari) fail a save sooner, and
// that is said too, with what to do about it.

export const STORAGE_ALLOWANCE = 5_000_000; // characters of saved text
export const STORAGE_WARN_FROM = 4_000_000;

const mb = (chars) => (chars / 1e6).toFixed(1);
const size = (chars) => (chars < 5e4 ? 'less than 0.1 MB' : `${mb(chars)} MB`);
const grouped = (n) => n.toLocaleString('en-GB');

// The data set with the most points, or null: the one worth exporting or trimming.
export function largestSet(state) {
  const sets = (state && state.data && state.data.sets) || [];
  let best = null;
  for (const set of sets) if (!best || set.points.length > best.points.length) best = set;
  return best && best.points.length ? best : null;
}

function trimAdvice(state) {
  const set = largestSet(state);
  if (!set) return '';
  return `, or trim or delete a large data set (the largest is “${set.name}”, ${grouped(set.points.length)} points)`;
}

// After a save (persist.js saveChecked: { ok, chars, reason }): what to tell the user, as
// { level, text }, or null when all is well. Levels: 'unavailable' and 'full' (the save
// failed: nothing since the last good save will survive a reload) and 'near' (saved, but
// over 80% of the allowance).
export function storageNotice(result, state) {
  if (!result) return null;
  if (!result.ok) {
    if (result.reason === 'full') {
      // Other pages on the same site (such as other projects at the same github.io address)
      // share the storage, so it can be full when this work is small.
      const why = result.chars < 1e6
        ? `, though your work takes ${size(result.chars)}: other pages on the same site share the storage`
        : ` (your work takes ${size(result.chars)})`;
      return {
        level: 'full',
        text: `Your latest changes aren’t saved: this browser’s storage for the site is full${why}. Save a project file to keep them${trimAdvice(state)}.`,
      };
    }
    return {
      level: 'unavailable',
      text: 'Your work isn’t being saved: this browser won’t let the page store it (private browsing, or storage turned off). Save a project file to keep it.',
    };
  }
  if (result.chars >= STORAGE_WARN_FROM) {
    return {
      level: 'near',
      text: `Storage is nearly full: your work takes ${mb(result.chars)} of about ${mb(STORAGE_ALLOWANCE)} MB. Save a project file${trimAdvice(state)}, so changes can still be saved.`,
    };
  }
  return null;
}
