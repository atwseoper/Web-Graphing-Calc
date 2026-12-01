// Every built-in example (Phase 10b, D73) opens cleanly: it parses, no row has an error or
// a warning, every fit converges, and the gallery's list matches the files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { defaultState } from '../src/js/state/defaults.js';
import { openProject } from '../src/js/state/share.js';
import { analyse } from '../src/js/expr/model.js';
import { runFit } from '../src/js/fit/run.js';
import { parseExamples, MAX_TITLE, MAX_DESCRIPTION } from '../src/js/state/examples.js';

const DIR = new URL('../src/examples/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', DIR), 'utf8'));
const read = (file) => readFileSync(new URL(file, DIR), 'utf8');

test('the gallery lists every example file once, with a title, description and frame', () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith('.json') && f !== 'index.json').sort();
  assert.deepEqual(index.map((e) => e.file).sort(), files);
  assert.ok(index.length >= 8 && index.length <= 12, `${index.length} examples`);
  const list = parseExamples(index.map((e) => ({ ...e, project: JSON.parse(read(e.file)) })));
  assert.equal(list.length, index.length, 'every entry is valid');
  for (const e of list) {
    assert.ok(e.title.length <= MAX_TITLE && e.description.length <= MAX_DESCRIPTION, e.file);
    const [x0, x1, y0, y1] = e.frame;
    assert.ok(x1 > x0 && y1 > y0, `${e.file}: frame`);
  }
});

for (const entry of index) {
  test(`example ${entry.file} opens with no errors or warnings`, () => {
    const r = openProject(defaultState(), read(entry.file));
    assert.equal(r.error, undefined);
    const { state } = r;
    assert.ok(state.rows.length > 0);
    // Nothing in the file is dropped when it opens (rows, data sets, fits, points).
    const raw = JSON.parse(read(entry.file));
    assert.equal(state.rows.length, raw.rows.length, `${entry.file}: rows`);
    const rawSets = (raw.data && raw.data.sets) || [];
    assert.deepEqual(state.data.sets.map((s) => [s.points.length, s.fits.length]), rawSets.map((s) => [s.points.length, s.fits.length]), `${entry.file}: data`);
    const a = analyse(state.rows, state.settings, () => state.data);
    state.rows.forEach((row, i) => {
      const res = a.rows[i];
      assert.notEqual(res.kind, 'error', `${entry.file}: "${row.text}": ${res.error && res.error.message}`);
      assert.equal(res.warning, undefined, `${entry.file}: "${row.text}": ${res.warning}`);
      if (row.kind === 'expr') assert.notEqual(res.kind, 'empty', `${entry.file}: empty row`);
    });
    for (const set of state.data.sets) {
      for (const fit of set.fits) {
        const out = runFit(a, set, fit);
        assert.ok(!out.error && !out.empty, `${entry.file}: ${fit.model} fit: ${out.error}`);
      }
    }
    // An example opens counting list positions either way (D61).
    const zero = openProject({ ...defaultState(), settings: { ...defaultState().settings, listIndex: '0' } }, read(entry.file));
    assert.equal(zero.error, undefined);
  });
}
