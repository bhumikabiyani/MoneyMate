/**
 * Pure data-layer helpers used by DBService.
 *
 * Nothing in this module talks to Supabase or React Native directly, so it can be
 * unit-tested in plain Node (see scripts/dataLayer.test.mjs).
 */
import type {
  User,
  Group,
  Expense,
  ExpenseSplit,
  Settlement,
  Saving,
  BalanceDetail,
  Debt,
} from '../types';

// ==========================================
// PAGINATION
// ==========================================

/**
 * PostgREST (Supabase) caps every response at `max-rows` (1000 by default) and
 * returns a truncated result WITHOUT an error. Any query that can exceed it must
 * be paged. PAGE_SIZE must not be larger than the project's `max-rows` setting,
 * otherwise a capped page would be mistaken for the last page.
 */
export const PAGE_SIZE = 1000;

/** Hard stop so a misbehaving backend can never cause an infinite loop (1M rows). */
const MAX_PAGES = 1000;

type PageResult = { data: unknown[] | null; error: unknown };

/** Anything that can be ranged and awaited like a Supabase query builder. */
export interface RangeableQuery {
  range(from: number, to: number): PromiseLike<PageResult>;
}

/**
 * Runs a query page by page until a short page comes back.
 *
 * `buildQuery` must return a fresh, fully-filtered query each call, ordered by a
 * deterministic key (ending in a unique column such as `id`), so consecutive pages
 * neither overlap nor skip rows. Rows that carry an `id` are additionally
 * de-duplicated, which protects against a row shifting across a page boundary
 * when another device inserts while we are paging.
 *
 * Throws the Supabase error if any page fails (no partial results are returned).
 *
 * Limitations under concurrent writes (pages are separate requests, not one
 * snapshot):
 * - A row INSERTED on another device while paging, sorting before the current
 *   offset, pushes an already-read row onto the next page; the id de-dupe above
 *   drops that repeat. The inserted row itself may be missed until the next load.
 * - A row DELETED while paging, sorting before the current offset, pulls the
 *   next row back onto an already-read page, so that one row can be skipped
 *   for this load.
 * - Rows whose sort key changes mid-read (e.g. an edited date) can be read twice
 *   (de-duped) or skipped once.
 * Each case self-heals on the next load. A consistent snapshot would need a
 * server-side function (RPC) or keyset pagination, which is out of scope here.
 */
export async function fetchAllRows<T>(
  buildQuery: () => RangeableQuery,
  pageSize: number = PAGE_SIZE
): Promise<T[]> {
  const out: T[] = [];
  const seenIds = new Set<unknown>();

  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * pageSize;
    const { data, error } = await buildQuery().range(from, from + pageSize - 1);
    if (error) throw error;
    const rows = (data || []) as T[];

    for (const row of rows) {
      const id = (row as any)?.id;
      if (id !== undefined && id !== null) {
        if (seenIds.has(id)) continue;
        seenIds.add(id);
      }
      out.push(row);
    }

    if (rows.length < pageSize) return out;
  }

  throw new Error(`fetchAllRows: exceeded ${MAX_PAGES} pages; aborting to avoid an unbounded read`);
}

// ==========================================
// CHUNKING
// ==========================================

/** Max ids per `.in()` filter, keeping request URLs well under proxy limits. */
export const IN_FILTER_CHUNK_SIZE = 100;

/** Max chunk requests in flight at once, so very large histories don't fan out unbounded. */
export const CHUNK_CONCURRENCY = 4;

export function chunkArray<T>(items: T[], size: number): T[][] {
  if (size <= 0) throw new Error('chunkArray: size must be positive');
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Maps `fn` over `items` with at most `limit` calls in flight.
 * Results keep the input order. Rejects on the first failure.
 */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;

  const worker = async () => {
    while (next < items.length) {
      const idx = next++;
      results[idx] = await fn(items[idx]);
    }
  };

  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker);
  await Promise.all(workers);
  return results;
}

// ==========================================
// SPLITWISE BALANCE ENGINE
// ==========================================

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
  members: User[],
  expenses: Expense[],
  settlements: Settlement[],
  splits: ExpenseSplit[]
): { balances: BalanceDetail[]; debts: Debt[] } {
  const netBalances: Record<string, number> = {};
  for (const m of members) {
    netBalances[m.id] = 0;
  }

  const splitsByExpense = new Map<string, ExpenseSplit[]>();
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

// ==========================================
// DASHBOARD AGGREGATION
// ==========================================

export type GroupBalanceSummary = { owed: number; owe: number; net: number };

export interface DashboardSummary {
  groups: Group[];
  groupBalances: Record<string, GroupBalanceSummary>;
  totalMonthSpend: number;
  netOwed: number;
  netOwe: number;
  totalSavedMonth: number;
}

/** A group_members row joined with its user, as returned by `select('group_id, users(*)')`. */
export interface MemberRow {
  group_id: string;
  users: User | null;
}

/**
 * Same rule the Dashboard, Analytics and Budgets screens use today: a group whose
 * name contains "personal" counts its full expense amount as the user's spend.
 */
export function isPersonalGroupName(name: string): boolean {
  return name.toLowerCase().includes('personal');
}

/**
 * Builds the dashboard summary from already-fetched rows.
 *
 * Reproduces the per-group logic previously in DashboardScreen.loadDashboardData:
 * - balances/debts per group via computeGroupBalances (only that group's rows)
 * - month spend: whole amount for personal groups, the user's own split otherwise
 * - savings: sum of the current calendar month (local time)
 *
 * Every row is bucketed by its own group_id, and rows for groups not in `groups`
 * are dropped, so data can never leak from one group's figures into another's.
 */
export function buildDashboardSummary(input: {
  userId: string;
  groups: Group[];
  memberRows: MemberRow[];
  expenses: Expense[];
  settlements: Settlement[];
  splits: ExpenseSplit[];
  savings: Saving[];
  now?: Date;
}): DashboardSummary {
  const { userId, groups, memberRows, expenses, settlements, splits, savings } = input;
  const now = input.now ?? new Date();
  const currentMonth = now.getMonth();
  const currentYear = now.getFullYear();

  const isCurrentMonth = (iso: string) => {
    const d = new Date(iso);
    return d.getMonth() === currentMonth && d.getFullYear() === currentYear;
  };

  let totalSavedMonth = 0;
  for (const s of savings) {
    if (isCurrentMonth(s.date)) totalSavedMonth += Number(s.amount_saved);
  }

  const groupIdSet = new Set(groups.map((g) => g.id));

  const push = <V>(map: Map<string, V[]>, key: string, value: V) => {
    let list = map.get(key);
    if (!list) {
      list = [];
      map.set(key, list);
    }
    list.push(value);
  };

  const membersByGroup = new Map<string, User[]>();
  for (const row of memberRows) {
    if (!row.users || !groupIdSet.has(row.group_id)) continue;
    push(membersByGroup, row.group_id, row.users);
  }

  const expensesByGroup = new Map<string, Expense[]>();
  const expenseGroupMap = new Map<string, string>();
  for (const exp of expenses) {
    if (!groupIdSet.has(exp.group_id)) continue;
    push(expensesByGroup, exp.group_id, exp);
    expenseGroupMap.set(exp.id, exp.group_id);
  }

  const settlementsByGroup = new Map<string, Settlement[]>();
  for (const s of settlements) {
    if (!groupIdSet.has(s.group_id)) continue;
    push(settlementsByGroup, s.group_id, s);
  }

  const splitsByGroup = new Map<string, ExpenseSplit[]>();
  const mySplitByExpenseId = new Map<string, number>();
  for (const sp of splits) {
    const gid = expenseGroupMap.get(sp.expense_id);
    if (!gid) continue; // split for an expense we did not load: ignore
    push(splitsByGroup, gid, sp);
    if (sp.user_id === userId && !mySplitByExpenseId.has(sp.expense_id)) {
      // First match wins, as the previous `splits.find(...)` did.
      mySplitByExpenseId.set(sp.expense_id, Number(sp.amount_owed));
    }
  }

  const groupBalances: Record<string, GroupBalanceSummary> = {};
  let totalMonthSpend = 0;
  let netOwed = 0;
  let netOwe = 0;

  for (const group of groups) {
    const groupExpenses = expensesByGroup.get(group.id) || [];

    const { balances, debts } = computeGroupBalances(
      membersByGroup.get(group.id) || [],
      groupExpenses,
      settlementsByGroup.get(group.id) || [],
      splitsByGroup.get(group.id) || []
    );

    const myBal = balances.find((b) => b.user_id === userId);
    const net = myBal ? myBal.net_balance : 0;
    let owed = 0;
    let owe = 0;
    for (const debt of debts) {
      if (debt.to === userId) owed += debt.amount;
      if (debt.from === userId) owe += debt.amount;
    }
    groupBalances[group.id] = { owed, owe, net };
    netOwed += owed;
    netOwe += owe;

    const personal = isPersonalGroupName(group.name);
    for (const exp of groupExpenses) {
      if (!isCurrentMonth(exp.date)) continue;
      if (personal) {
        totalMonthSpend += Number(exp.amount);
      } else {
        const myShare = mySplitByExpenseId.get(exp.id);
        if (myShare !== undefined) totalMonthSpend += myShare;
      }
    }
  }

  return { groups, groupBalances, totalMonthSpend, netOwed, netOwe, totalSavedMonth };
}
