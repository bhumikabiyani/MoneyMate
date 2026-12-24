/**
 * Whether a settlement just recorded clears a debt, for the "all square" moment.
 * Judged against the debts on screen when it was saved (who owes whom), so it
 * says what the person did, not what a later refresh shows.
 */
import { paise } from './money';

export type Debt = { from: string; to: string; amount: number };
export type Settled = { title: string; subtitle: string };

export function settledOutcome(debts: readonly Debt[], payment: { p_paid_by: string; p_paid_to: string; p_amount: number },
  accountId: string, spaceName: string, nameOf: (id: string) => string): Settled | null {
  const debt = debts.find((row) => row.from === payment.p_paid_by && row.to === payment.p_paid_to);
  if (!debt || paise(debt.amount) !== paise(payment.p_amount)) return null;
  const others = debts.filter((row) => row !== debt && paise(row.amount) > 0n);
  const other = payment.p_paid_by === accountId ? payment.p_paid_to : payment.p_paid_to === accountId ? payment.p_paid_by : null;
  const pair = other ? `You and ${nameOf(other)} are all square` : `${nameOf(payment.p_paid_by)} and ${nameOf(payment.p_paid_to)} are all square`;
  return others.length
    ? { title: 'Settled up', subtitle: pair }
    : { title: `${spaceName} is all square`, subtitle: 'Nobody owes anybody here' };
}
