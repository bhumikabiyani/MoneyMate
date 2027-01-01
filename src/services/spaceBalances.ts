import type { BalanceDetail, Debt } from '../types';
import { paise, rupees } from './money';

type BalanceSplit = { expense_id: string; user_id: string; amount_owed: number };

/**
 * Computes per-member balances and debt transfers using integer paise.
 * Include former members in the input when they have historical activity.
 */
export function computeGroupBalances(
  members: { id: string; name: string; avatar: string }[],
  expenses: { id: string; paid_by: string; amount: number }[],
  settlements: { paid_by: string; paid_to: string; amount: number }[],
  splits: BalanceSplit[],
  minimumPaise = 1n,
): { balances: BalanceDetail[]; debts: Debt[] } {
  const netBalances: Record<string, bigint> = Object.create(null);
  for (const m of members) {
    netBalances[m.id] = 0n;
  }

  const splitsByExpense = new Map<string, BalanceSplit[]>();
  for (const split of splits) {
    let list = splitsByExpense.get(split.expense_id);
    if (!list) {
      list = [];
      splitsByExpense.set(split.expense_id, list);
    }
    list.push(split);
  }

  // 1. Expenses & splits
  for (const expense of expenses) {
    if (netBalances[expense.paid_by] !== undefined) {
      netBalances[expense.paid_by] += paise(expense.amount);
    }
    const expenseSplits = splitsByExpense.get(expense.id);
    if (!expenseSplits) continue;
    for (const split of expenseSplits) {
      if (netBalances[split.user_id] !== undefined) {
        netBalances[split.user_id] -= paise(split.amount_owed);
      }
    }
  }

  // 2. Settlements
  for (const settlement of settlements) {
    if (netBalances[settlement.paid_by] !== undefined) {
      netBalances[settlement.paid_by] += paise(settlement.amount);
    }
    if (netBalances[settlement.paid_to] !== undefined) {
      netBalances[settlement.paid_to] -= paise(settlement.amount);
    }
  }

  const netByMember = members.map((member) => ({ id: member.id, name: member.name, avatar: member.avatar, net: netBalances[member.id] }));
  const balances: BalanceDetail[] = netByMember.map(({ id, name, avatar, net }) => ({
    user_id: id, name, avatar, net_balance: rupees(net),
  }));
  const order = (a: { remaining: bigint }, b: { remaining: bigint }) =>
    a.remaining === b.remaining ? 0 : a.remaining > b.remaining ? -1 : 1;
  const creditors = netByMember.filter((row) => row.net >= minimumPaise)
    .map((row) => ({ ...row, remaining: row.net })).sort(order);
  const debtors = netByMember.filter((row) => -row.net >= minimumPaise)
    .map((row) => ({ ...row, remaining: -row.net })).sort(order);
  const debts: Debt[] = [];
  let creditorIndex = 0;
  let debtorIndex = 0;

  while (creditorIndex < creditors.length && debtorIndex < debtors.length) {
    const creditor = creditors[creditorIndex];
    const debtor = debtors[debtorIndex];
    const amount = creditor.remaining < debtor.remaining ? creditor.remaining : debtor.remaining;
    debts.push({ from: debtor.id, from_name: debtor.name, to: creditor.id, to_name: creditor.name, amount: rupees(amount) });
    creditor.remaining -= amount;
    debtor.remaining -= amount;
    if (creditor.remaining < minimumPaise) creditorIndex++;
    if (debtor.remaining < minimumPaise) debtorIndex++;
  }

  return { balances, debts };
}
