/**
 * Totals under each day header in Activity: the expenses listed that day, summed
 * in paise. Settlements move money between people rather than spend it, so they
 * are left out. `amountOf` says what a row counts for: in a shared space your
 * share, elsewhere the amount the row shows (null leaves the row out).
 */
import { paise, rupees } from './money';

type Row = { kind: 'expense' | 'settlement'; row: { id: string; date: string } };

/** The local day a row belongs to; the same day the header above it names. */
export const dayKey = (date: string) => new Date(date).toDateString();

/**
 * `partialLastDay`: more history is still to load, so the last day listed may be
 * missing entries. It gets no total until the next page arrives, rather than a
 * figure that later grows.
 */
export function dayTotals<T extends Row>(items: readonly T[], amountOf: (item: T) => number | null, partialLastDay: boolean): Map<string, number> {
  const sums = new Map<string, bigint>();
  for (const item of items) {
    const key = dayKey(item.row.date);
    if (!sums.has(key)) sums.set(key, 0n);
    if (item.kind !== 'expense') continue;
    const amount = amountOf(item);
    if (amount !== null) sums.set(key, sums.get(key)! + paise(amount));
  }
  if (partialLastDay && items.length) sums.delete(dayKey(items[items.length - 1].row.date));
  return new Map([...sums].map(([key, total]) => [key, rupees(total)]));
}
