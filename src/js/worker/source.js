// The bundled app's own text, for starting the Web Worker from a blob of the page itself
// (Phase 14c, D89). build/bundle.mjs replaces this module with one that returns the
// script's text; unbundled (in development) there is none, and the worker is started from
// js/worker/entry.js as a module worker instead.
export function appSource() {
  return null;
}
