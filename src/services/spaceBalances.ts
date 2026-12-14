import type { BalanceDetail, Debt } from '../types';

type BalanceSplit = { expense_id: string; user_id: string; amount_owed: number };

/**
 * Computes each member's net balance and the simplified list of debts for one group.
 *
 * Behaviour is identical to the original in-line implementation of
 * DBService.calculateBalances (same rounding, thresholds and processing order:
 * expense by expense, payer credit then that expense's splits, then settlements),
 * but splits are indexed once instead of being re-filtered for every expense,
 * so it runs in O(M + E + S + T) instead of O(E * S).
 *
 * Expenses, splits and settlements involving users who are not in `members` are
 * ignored, exactly as before.
 */
export function computeGroupBalances(
  members: { id: string; name: string; avatar: string }[],
  expenses: { id: string; paid_by: string; amount: number }[],
  settlements: { paid_by: string; paid_to: string; amount: number }[],
  splits: BalanceSplit[]
): { balances: BalanceDetail[]; debts: Debt[] } {
  const netBalances: Record<string, number> = {};
  for (const m of members) {
    netBalances[m.id] = 0;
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
      netBalances[expense.paid_by] += Number(expense.amount);
    }
    const expenseSplits = splitsByExpense.get(expense.id);
    if (!expenseSplits) continue;
    for (const split of expenseSplits) {
      if (netBalances[split.user_id] !== undefined) {
        netBalances[split.user_id] -= Number(split.amount_owed);
      }
    }
  }

  // 2. Settlements
  for (const settlement of settlements) {
    if (netBalances[settlement.paid_by] !== undefined) {
      netBalances[settlement.paid_by] += Number(settlement.amount);
    }
    if (netBalances[settlement.paid_to] !== undefined) {
      netBalances[settlement.paid_to] -= Number(settlement.amount);
    }
  }

  const balances: BalanceDetail[] = members.map((m) => ({
    user_id: m.id,
    name: m.name,
    avatar: m.avatar,
    net_balance: Number((netBalances[m.id] || 0).toFixed(2)),
  }));

  // 3. Simplify debts (minimise number of transfers)
  const creditors = balances
    .filter((b) => b.net_balance > 0.01)
    .map((b) => ({ ...b }))
    .sort((a, b) => b.net_balance - a.net_balance);

  const debtors = balances
    .filter((b) => b.net_balance < -0.01)
    .map((b) => ({ ...b, abs_balance: Math.abs(b.net_balance) }))
    .sort((a, b) => b.abs_balance - a.abs_balance);

  const debts: Debt[] = [];
  let cIdx = 0;
  let dIdx = 0;

  while (cIdx < creditors.length && dIdx < debtors.length) {
    const creditor = creditors[cIdx];
    const debtor = debtors[dIdx];
    const settleAmount = Math.min(creditor.net_balance, debtor.abs_balance);

    debts.push({
      from: debtor.user_id,
      from_name: debtor.name,
      to: creditor.user_id,
      to_name: creditor.name,
      amount: Number(settleAmount.toFixed(2)),
    });

    creditor.net_balance -= settleAmount;
    debtor.abs_balance -= settleAmount;

    if (creditor.net_balance < 0.01) cIdx++;
    if (debtor.abs_balance < 0.01) dIdx++;
  }

  return { balances, debts };
}
