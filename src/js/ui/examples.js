// The examples gallery (Phase 10b, D73): the list of built-in projects, read from the page
// (inlined by the build) or, in development, fetched from src/examples/.
import { h } from './dom.js';
import { parseExamples } from '../state/examples.js';

let cached = null;

export function loadExamples() {
  if (!cached) {
    cached = (async () => {
      const el = document.getElementById('examples-data');
      const text = el ? el.textContent.trim() : '';
      if (text) {
        try {
          return parseExamples(JSON.parse(text));
        } catch {
          return [];
        }
      }
      // Development (unbundled): the files are served beside the page.
      try {
        const index = await (await fetch('examples/index.json')).json();
        const full = await Promise.all(index.map(async (e) => ({ ...e, project: await (await fetch(`examples/${e.file}`)).json() })));
        return parseExamples(full);
      } catch {
        return [];
      }
    })();
  }
  return cached;
}

// The gallery's list, for the help dialog: a button for each example.
export function examplesList(onOpen) {
  const list = h('ul', { class: 'examples-list' }, h('li', { class: 'examples-loading' }, 'Loading…'));
  loadExamples().then((examples) => {
    if (!examples.length) {
      list.replaceChildren(h('li', { class: 'examples-loading' }, 'The examples couldn’t be loaded.'));
      return;
    }
    list.replaceChildren(...examples.map((ex) => h('li', {},
      h('button', { type: 'button', class: 'example-card', onClick: () => onOpen(ex) },
        h('span', { class: 'example-title' }, ex.title),
        h('span', { class: 'example-desc' }, ex.description)))));
  });
  return list;
}
