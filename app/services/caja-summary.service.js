'use strict';

/** Returns the signed contribution of a cash ledger entry to a concept total. */
function cashCategoryContribution(kind, direction, amount, reversal = false) {
  const value = Number(amount) || 0;
  const incoming = direction === 'IN';
  const baseSign = kind === 'sale'
    ? (incoming ? 1 : -1)
    : (incoming ? -1 : 1);
  return baseSign * value * (reversal ? -1 : 1);
}

module.exports = { cashCategoryContribution };
