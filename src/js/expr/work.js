// The work budget for Σ and Π (Phase 12a, D76). Pure module – no DOM access.
//
// One Σ or Π works out at most MAX_SERIES_TERMS terms (section 8). Each also charges its
// terms to the work account in force, which callers open around one round of work with
// withWork(): one row drawn once, one value worked out, one table or analysis panel, one
// solve, one fit. Once an account has run out, every Σ and Π in it gives NaN at once, so a
// round stays bounded however its series are nested or repeated (a Σ inside a Σ, inside a
// sequence's rule, or evaluated at thousands of points), and the caller says why with
// workMessage(). A series worked out with no account open gets one of its own
// (compile.js), so no single evaluation can run away either. Counting terms rather than
// time keeps the result the same on every device.

export const MAX_SERIES_TERMS = 1e6; // in one Σ or Π
export const WORK_BUDGET = 5e6; // terms in one round: about 0.15 s on a laptop

let account = null;

// exceeded: the budget ran out; tooMany: a Σ or Π over MAX_SERIES_TERMS gave NaN (the round
// goes on, as before Phase 12, but the caller can say why something is undefined).
export function newWorkAccount(budget = WORK_BUDGET) {
  return { left: budget, exceeded: false, tooMany: false };
}

// Run fn with acct as the account in force, restoring the previous one afterwards.
export function withWork(acct, fn) {
  const saved = account;
  account = acct;
  try {
    return fn();
  } finally {
    account = saved;
  }
}

export const hasWorkAccount = () => account !== null;

// True when the account in force has run out: results worked out now are not to be kept
// (sequence terms, cached curves).
export function workExceeded() {
  return !!(account && account.exceeded);
}

// Charge n units of work to the account in force. False when they don't fit: the account
// is marked as run out, and the caller gives NaN (or no result). With no account open,
// the caller is responsible for opening one (compile.js does), so this always fits.
export function chargeWork(n) {
  if (!account) return true;
  if (account.exceeded) return false;
  if (n > account.left) {
    account.exceeded = true;
    account.left = 0;
    return false;
  }
  account.left -= n;
  return true;
}

// A Σ or Π over MAX_SERIES_TERMS: noted on the account in force.
export function noteTooManyTerms() {
  if (account) account.tooMany = true;
}

// What to tell the user when an account ran out (or had a series over MAX_SERIES_TERMS),
// by where the work was done; '' when neither happened.
const BUDGET = '5 million';
const TERMS = '1,000,000';
export function workMessage(acct, where) {
  if (!acct) return '';
  if (acct.exceeded) {
    switch (where) {
      case 'draw': return `Not drawn: drawing this needs more than ${BUDGET} Σ/Π terms (the limit for one row). Use fewer terms`;
      case 'panel': return `Some values below need more than ${BUDGET} Σ/Π terms (the limit for one row), so they show as undefined`;
      case 'solve': return `Too much work: solving this needs more than ${BUDGET} Σ/Π terms (the limit). Use fewer terms`;
      case 'fit': return `Too much work: fitting this model needs more than ${BUDGET} Σ/Π terms (the limit). Use fewer terms or fewer points`;
      case 'answer': return `Too much work: this needs more than ${BUDGET} Σ/Π terms (the limit for one answer). Use fewer terms`;
      default: return `Undefined: working this out needs more than ${BUDGET} Σ/Π terms (the limit). Use fewer terms`;
    }
  }
  if (acct.tooMany) return `A Σ or Π works out at most ${TERMS} terms, so this is undefined where it would need more`;
  return '';
}
