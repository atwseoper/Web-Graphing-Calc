// Zero-dependency ES-module bundler for this project.
//
// It supports a deliberately small subset of module syntax, which all source
// files must stick to:
//   import { a, b as c } from './x.js';
//   import * as ns from './x.js';
//   import './x.js';                       (side effects only)
//   export function f() {}   export async function f() {}   export function* g() {}
//   export class C {}
//   export const x = ...;  export let y = ...;  (one name per statement)
//   export { a, b as c };
// Not supported (the bundler throws): default imports/exports, re-exports
// ("export ... from"), bare/package specifiers, dynamic import(), import cycles.
// Exported bindings are snapshotted at module end, so do not reassign an
// exported `let` after the module has loaded.
//
// Each module becomes a function that is run the first time it is imported (Phase 14c),
// in the same order as ES modules would run. That lets one script hold two programs:
// with { workerEntry }, the script runs the worker entry when it is loaded in a Web
// Worker and the main entry otherwise, and only the modules the running entry imports are
// evaluated (a worker never runs the page's DOM code). With { sourceModule }, that
// module is replaced by one exporting appSource(): the script's own text, ready to run,
// so the page can start a worker from a blob of itself instead of a second copy of the
// code (the page stays one file).

import { readFileSync } from 'node:fs';
import { dirname, resolve, relative } from 'node:path';

const IMPORT_RE = /^[ \t]*import\s+(?:(\{[^}]*\})|\*\s+as\s+([A-Za-z_$][\w$]*)|([A-Za-z_$][\w$]*))?\s*(?:from\s*)?(['"])([^'"]+)\4\s*;?[ \t]*$/gm;
const EXPORT_DECL_RE = /^([ \t]*)export\s+(async\s+function\s*\*?|function\s*\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm;
const EXPORT_LIST_RE = /^[ \t]*export\s*\{([^}]*)\}\s*(from\s*['"][^'"]+['"])?\s*;?[ \t]*$/gm;
const EXPORT_DEFAULT_RE = /^[ \t]*export\s+default\b/m;
const EXPORT_STAR_RE = /^[ \t]*export\s*\*/m;

function parseSpecList(braced) {
  // "{ a, b as c }" -> [{ imported: 'a', local: 'a' }, { imported: 'b', local: 'c' }]
  return braced
    .replace(/[{}]/g, '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const m = s.match(/^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/);
      if (!m) throw new Error(`Cannot parse import/export specifier "${s}"`);
      return { imported: m[1], local: m[2] || m[1] };
    });
}

export function bundle(entryPath, { root = dirname(entryPath), workerEntry = null, sourceModule = null } = {}) {
  const sourcePath = sourceModule ? resolve(sourceModule) : null;
  const modules = new Map(); // absPath -> { id, code }
  const visiting = new Set();
  const order = [];

  function load(absPath, from) {
    if (modules.has(absPath)) return modules.get(absPath);
    if (visiting.has(absPath)) {
      throw new Error(`Import cycle detected involving ${relative(root, absPath)} (imported from ${relative(root, from)})`);
    }
    visiting.add(absPath);
    let src;
    try {
      src = readFileSync(absPath, 'utf8');
    } catch {
      throw new Error(`Cannot read module ${relative(root, absPath)}${from ? ` (imported from ${relative(root, from)})` : ''}`);
    }
    const rel = relative(root, absPath);
    if (absPath === sourcePath) {
      src = '// Replaced by the bundler: the bundled script itself, to start a worker from.\n'
        + 'export function appSource() {\n  return `(${__app.toString()})();\\n`;\n}\n';
    }
    if (EXPORT_DEFAULT_RE.test(src)) throw new Error(`${rel}: default exports are not supported`);
    if (EXPORT_STAR_RE.test(src)) throw new Error(`${rel}: "export *" is not supported`);
    if (/\bimport\s*\(/.test(src)) throw new Error(`${rel}: dynamic import() is not supported`);

    // Imports
    const deps = [];
    let code = src.replace(IMPORT_RE, (_all, braced, ns, def, _q, spec) => {
      if (def) throw new Error(`${rel}: default import "${def}" is not supported`);
      if (!spec.startsWith('.')) throw new Error(`${rel}: only relative imports are supported ("${spec}")`);
      const depPath = resolve(dirname(absPath), spec);
      deps.push(depPath);
      const dep = load(depPath, absPath);
      if (braced) {
        const parts = parseSpecList(braced).map(({ imported, local }) =>
          imported === local ? local : `${imported}: ${local}`);
        return `const { ${parts.join(', ')} } = __req('${dep.id}');`;
      }
      if (ns) return `const ${ns} = __req('${dep.id}');`;
      return `__req('${dep.id}'); // side-effect import ${spec}`;
    });

    // Exports
    const exported = []; // { exported, local }
    code = code.replace(EXPORT_LIST_RE, (_all, list, from) => {
      if (from) throw new Error(`${rel}: re-exports ("export ... from") are not supported`);
      for (const { imported, local } of parseSpecList(`{${list}}`)) {
        exported.push({ exported: local, local: imported });
      }
      return '';
    });
    code = code.replace(EXPORT_DECL_RE, (_all, indent, kind, name) => {
      exported.push({ exported: name, local: name });
      return `${indent}${kind} ${name}`;
    });
    if (/^[ \t]*export\b/m.test(code)) {
      throw new Error(`${rel}: unsupported export form near "${code.match(/^[ \t]*export\b.*$/m)[0].trim()}"`);
    }

    const id = `__m${modules.size}_${rel.replace(/[^\w]/g, '_')}`;
    const ret = exported.map((e) => (e.exported === e.local ? e.local : `${e.exported}: ${e.local}`));
    const wrapped =
      `// ---- ${rel} ----\n` +
      `__defs.${id} = () => {\n${code.trimEnd()}\nreturn Object.freeze({ ${ret.join(', ')} });\n};\n`;
    const mod = { id, code: wrapped, deps };
    visiting.delete(absPath);
    modules.set(absPath, mod);
    order.push(mod);
    return mod;
  }

  const main = load(resolve(entryPath), null);
  const worker = workerEntry ? load(resolve(workerEntry), null) : null;
  // A dedicated worker has importScripts and no document.
  const start = worker
    ? `__req(typeof document === 'undefined' && typeof importScripts === 'function' ? '${worker.id}' : '${main.id}');`
    : `__req('${main.id}');`;
  return `(function __app() {\n"use strict";\n`
    + 'const __defs = Object.create(null);\n'
    + 'const __mods = Object.create(null);\n'
    + 'function __req(id) {\n  let m = __mods[id];\n  if (!m) { m = __defs[id](); __mods[id] = m; }\n  return m;\n}\n'
    + `${order.map((m) => m.code).join('\n')}\n${start}\n})();\n`;
}
