// Lists for analyse (Phase 9a, split out in Phase 14a): expanding the lists in a row or a
// definition, data-set columns such as D_1.x (9a-2), and the warnings lists give. Pure
// module – no DOM access.
//
// Warnings from expanding lists go to the row being worked on: a definition's own row
// while it is resolved, otherwise the row being classified.
//
// Adds to the scope (see shared.js):
//   listEnv                    the environment lists.js expands in (its warn is swapped by
//                              evaluate, which collects its own warnings)
//   expandNode(node, locals)   { node } | { list, labels }
//   warnRow(i, message)        a warning for row i from anywhere ('' does nothing)
//   withWarnings(i, fn)        runs fn with list warnings going to row i (null: nowhere)
//   warningOf(i)               row i's warnings joined into one text, or undefined
//   dataColumn(name, col, node)   a data set's x or y column as a list
// Uses from other stages: listValues, functionInfo, makeCtx (resolve.js).
import { ExprError } from '../errors.js';
import { compile } from '../compile.js';
import { isConstantName } from '../builtins.js';
import { expand } from '../lists.js';
import { expressionColumn } from '../../data/summary.js';

export function installExpand(scope) {
  const { defs, angle, base, data } = scope;
  const warningsByRow = new Map(); // row index -> Set of messages
  let warnTo = null;

  function warnRow(i, message) {
    if (!message || i === null || i === undefined) return;
    if (!warningsByRow.has(i)) warningsByRow.set(i, new Set());
    warningsByRow.get(i).add(message);
  }

  function withWarnings(index, fn) {
    const saved = warnTo;
    warnTo = index;
    try {
      return fn();
    } finally {
      warnTo = saved;
    }
  }

  const listEnv = {
    angle,
    base,
    listVar: (name) => scope.listValues(name),
    func: (name) => scope.functionInfo(name),
    constant(node) {
      return compile(node, scope.makeCtx())([]);
    },
    column(set, col, node) {
      return dataColumn(set, col, node);
    },
    defined: (n) => defs.has(n) || isConstantName(n) || n === 'Ans',
    warn(message) {
      if (warnTo === null) return;
      if (!warningsByRow.has(warnTo)) warningsByRow.set(warnTo, new Set());
      warningsByRow.get(warnTo).add(message);
    },
  };

  // D_1.x: data set 1's x column; D.x when there is only one data set (D61). data is the
  // Data tab's { sets }, or a function giving it (the Calc and Solve tabs see data sets
  // added since the analysis was made).
  function dataColumn(name, col, node) {
    const current = typeof data === 'function' ? data() : data;
    const sets = (current && current.sets) || [];
    const ref = (s) => `D_${s.id}.${col}`;
    let set;
    if (name === 'D') {
      if (!sets.length) throw new ExprError('There are no data sets yet – add one in the Data tab', node.start, node.end);
      if (sets.length > 1) {
        const some = sets.slice(0, 3).map(ref).join(', ');
        throw new ExprError(`There are ${sets.length} data sets, so say which: ${some}${sets.length > 3 ? ' …' : ''}`, node.start, node.end);
      }
      [set] = sets;
    } else {
      const m = /^D_(\d+)$/.exec(name);
      if (!m) throw new ExprError(`Data sets are numbered: write D_1.${col}, D_2.${col} …`, node.start, node.end);
      set = sets.find((s) => s.id === Number(m[1]));
      if (!set) {
        const known = sets.length ? ` (there ${sets.length === 1 ? 'is' : 'are'} ${sets.slice(0, 3).map((s) => `D_${s.id}`).join(', ')})` : ' – add one in the Data tab';
        throw new ExprError(`There's no data set ${name}${known}`, node.start, node.end);
      }
    }
    return expressionColumn(set, col);
  }

  function expandNode(node, locals = []) {
    return expand(node, listEnv, { locals });
  }

  function warningOf(i) {
    const w = warningsByRow.get(i);
    return w && w.size ? [...w].join('. ') : undefined;
  }

  Object.assign(scope, {
    listEnv, expandNode, warnRow, withWarnings, warningOf, dataColumn,
  });
}
