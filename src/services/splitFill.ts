import { amountError, parsePaise } from './financialInputs';

/** One person's share in "By amount". `manual`: the person typed it, so it is never changed for them. */
export type SplitShare = { id: string; amount: string; manual?: boolean };

const rupeeText = (paise: bigint) => `${paise / 100n}.${String(paise % 100n).padStart(2, '0')}`;

/**
 * Fills the shares nobody typed with an equal part of what is left of the total.
 * Paise that don't divide go to the payer, as in an equal split, or else to the first
 * filled share. Until something is typed, or while an amount can't be read, they stay empty.
 */
export function fillShares(total: string, shares: readonly SplitShare[], payer: string): SplitShare[] {
  const typed = shares.filter((share) => share.manual);
  const open = shares.filter((share) => !share.manual);
  const readable = typed.length > 0 && !amountError(total) && typed.every(({ amount }) => amount.trim() === '' || !amountError(amount, true));
  if (!open.length) return [...shares];
  if (!readable) return shares.map((share) => share.manual ? share : { ...share, amount: '' });
  const used = typed.reduce((sum, { amount }) => sum + (amount.trim() === '' ? 0n : parsePaise(amount, true)), 0n);
  const whole = parsePaise(total);
  const left = whole > used ? whole - used : 0n;
  const count = BigInt(open.length);
  const extraTo = (open.find(({ id }) => id === payer) ?? open[0]).id;
  return shares.map((share) => share.manual ? share
    : { ...share, amount: rupeeText(left / count + (share.id === extraTo ? left % count : 0n)) });
}

/** Typing one share. Between two people the other one always follows, even if it was typed before. */
export function typeShare(shares: readonly SplitShare[], id: string, amount: string): SplitShare[] {
  return shares.map((share) => share.id === id ? { id, amount, manual: true }
    : shares.length === 2 ? { ...share, manual: false } : share);
}

/** Leaving a share empty hands it back to be filled; not while it is being retyped. */
export function leaveShare(shares: readonly SplitShare[], id: string): SplitShare[] {
  return shares.map((share) => share.id === id && share.manual && share.amount.trim() === '' ? { ...share, manual: false } : share);
}
