const MINUS = '−';

/** @param {number} amount */
export function formatChips(amount) {
  const digits = Math.abs(amount).toLocaleString('en');
  return amount < 0 ? `${MINUS}${digits}` : digits;
}

/** Chip amount with an explicit sign, for wins and losses. */
export function formatSignedChips(amount) {
  return amount > 0 ? `+${formatChips(amount)}` : formatChips(amount);
}
