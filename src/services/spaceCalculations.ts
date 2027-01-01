import { computeGroupBalances } from './spaceBalances';
import { paise, rupees } from './money';
import { monthRange, type DateRange } from './dateRanges';
import type { SpaceExpense, SpaceSettlement, SpaceSnapshot, SpaceProfile } from './spaces';

const append = <T>(map: Map<string, T[]>, id: string, value: T) => {
  const rows = map.get(id);
  if (rows) rows.push(value);
  else map.set(id, [value]);
};

export function indexSpaceData(data: SpaceSnapshot) {
  const spaces = new Map(data.spaces.map((space) => [space.id, space]));
  const profiles = new Map(data.profiles.map((profile) => [profile.id, profile]));
  const categories = new Map(data.categories.map((category) => [category.id, category]));
  const expenses = new Map<string, SpaceExpense[]>();
  const settlements = new Map<string, SpaceSettlement[]>();
  const members = new Map<string, typeof data.memberships>();
  const splits = new Map<string, typeof data.splits>();
  const mySplits = new Map<string, number>();
  const expenseTimes = new Map<string, number>();
  for (const row of data.expenses) {
    append(expenses, row.space_id, row);
    expenseTimes.set(row.id, Date.parse(row.date));
  }
  for (const row of data.settlements) append(settlements, row.space_id, row);
  for (const row of data.memberships) append(members, row.space_id, row);
  for (const row of data.splits) {
    append(splits, row.space_id, row);
    if (row.user_id === data.accountId) mySplits.set(row.expense_id, Number(row.amount_owed));
  }
  return { data, spaces, profiles, categories, expenses, settlements, members, splits, mySplits, expenseTimes };
}

export type SpaceIndex = ReturnType<typeof indexSpaceData>;
export type SpaceScope = string | null; // null is all accessible spaces

function inScope<T>(all: T[], bySpace: Map<string, T[]>, scope: SpaceScope): T[] {
  return scope === null ? all : bySpace.get(scope) ?? [];
}

export function spendByCategory(index: SpaceIndex, scope: SpaceScope, range: DateRange): Map<string, number> {
  const totals = new Map<string, bigint>();
  const start = range.start.getTime();
  const end = range.end.getTime();
  for (const expense of inScope(index.data.expenses, index.expenses, scope)) {
    const when = index.expenseTimes.get(expense.id)!;
    if (!(when >= start && when <= end)) continue;
    const amount = index.mySplits.get(expense.id);
    if (amount === undefined) continue;
    totals.set(expense.category_id, (totals.get(expense.category_id) ?? 0n) + paise(amount));
  }
  return new Map([...totals].map(([category, amount]) => [category, rupees(amount)]));
}

/** Whole local days from `from` to `to` (both local dates; times ignored). */
export function localDayIndex(from: Date, to: Date): number {
  return Math.round((Date.UTC(to.getFullYear(), to.getMonth(), to.getDate())
    - Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())) / 86_400_000);
}

/** Longest range drawn day by day; a longer custom range keeps its total but no daily line. */
export const MAX_TREND_DAYS = 366;

/**
 * Your spending on each local day of `range` (index 0 is the range's first day),
 * counted the same way as spendByCategory: your split of shared expenses, the
 * full amount of personal ones. Empty for a range over MAX_TREND_DAYS.
 */
export function spendByDay(index: SpaceIndex, scope: SpaceScope, range: DateRange): number[] {
  const days = localDayIndex(range.start, range.end) + 1;
  if (days < 1 || days > MAX_TREND_DAYS) return [];
  const buckets = Array.from({ length: days }, () => 0n);
  const start = range.start.getTime();
  const end = range.end.getTime();
  for (const expense of inScope(index.data.expenses, index.expenses, scope)) {
    const when = index.expenseTimes.get(expense.id)!;
    if (!(when >= start && when <= end)) continue;
    const amount = index.mySplits.get(expense.id);
    if (amount === undefined) continue;
    const day = localDayIndex(range.start, new Date(when));
    if (day >= 0 && day < days) buckets[day] += paise(amount);
  }
  return buckets.map(rupees);
}

const sum = (values: Iterable<number>) => {
  let total = 0n;
  for (const value of values) total += paise(value);
  return rupees(total);
};

export function analyticsSummary(index: SpaceIndex, scope: SpaceScope, range: DateRange, prevRange: DateRange | null,
  colorFor: (categoryId: string, index: number) => string) {
  const totals = spendByCategory(index, scope, range);
  const totalSpend = sum(totals.values());
  const chartData = [...totals].map(([id, amount], position) => ({
    id, amount, name: index.categories.get(id)?.name ?? 'Category',
    icon: index.categories.get(id)?.icon ?? '🏷️',
    color: colorFor(id, position),
    percentage: totalSpend > 0 ? Number((amount * 100 / totalSpend).toFixed(1)) : 0,
  })).sort((a, b) => b.amount - a.amount);
  // The first expense you have a share in: "since" for all time.
  let first = Infinity;
  for (const expense of inScope(index.data.expenses, index.expenses, scope)) {
    const when = index.expenseTimes.get(expense.id)!;
    if (when < first && when >= range.start.getTime() && when <= range.end.getTime() && index.mySplits.has(expense.id)) first = when;
  }
  return { totalSpend, prevMonthSpend: prevRange ? sum(spendByCategory(index, scope, prevRange).values()) : 0,
    firstSpend: first === Infinity ? null : new Date(first),
    chartData, highestCategory: chartData[0] ?? null,
    daily: spendByDay(index, scope, range), prevDaily: prevRange ? spendByDay(index, scope, prevRange) : [] };
}

/**
 * The name shown for a person in shared history, balances and exports. A
 * de-identified profile (account deleted, #15) is always "Deleted user"; names
 * only, never amounts.
 */
export function profileLabel(profile: SpaceProfile | undefined): string {
  if (profile?.deleted_at) return 'Deleted user';
  return profile?.display_name ?? 'Unknown member';
}

export function spaceLedger(index: SpaceIndex, spaceId: string) {
  const members = (index.members.get(spaceId) ?? []).map((member) => {
    const profile = index.profiles.get(member.user_id);
    return { id: member.user_id, name: profileLabel(profile), avatar: profile?.deleted_at ? '' : profile?.avatar ?? '' };
  });
  const expenses = index.expenses.get(spaceId) ?? [];
  const settlements = index.settlements.get(spaceId) ?? [];
  return { expenses, settlements, ...computeGroupBalances(members, expenses, settlements, index.splits.get(spaceId) ?? []) };
}

export type RecentExpense = Pick<SpaceExpense, 'id' | 'title' | 'amount' | 'category_id' | 'space_id' | 'date'>;

/**
 * Home's "Recent": the newest expenses, at most `count`. Settlements aren't spending.
 * Same order as Activity and the server (date newest first, then id ascending), so the
 * rows Home shows are the ones at the top of Activity.
 */
export function recentExpenses(expenses: readonly SpaceExpense[], count = 3): RecentExpense[] {
  return [...expenses]
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, count)
    .map(({ id, title, amount, category_id, space_id, date }) => ({ id, title, amount, category_id, space_id, date }));
}

export function dashboardSummary(index: SpaceIndex, now: Date) {
  const month = monthRange(now.getFullYear(), now.getMonth());
  const balances = new Map<string, number>();
  let owed = 0n;
  let owe = 0n;
  for (const space of index.data.spaces) {
    if (space.type === 'personal') continue;
    const ledger = spaceLedger(index, space.id);
    balances.set(space.id, ledger.balances.find((balance) => balance.user_id === index.data.accountId)?.net_balance ?? 0);
    for (const debt of ledger.debts) {
      if (debt.to === index.data.accountId) owed += paise(debt.amount);
      if (debt.from === index.data.accountId) owe += paise(debt.amount);
    }
  }
  const saved = index.data.savings.reduce((total, saving) => {
    const date = new Date(saving.date);
    return date >= month.start && date <= month.end ? total + paise(saving.amount_saved) : total;
  }, 0n);
  const personal = index.data.spaces.find((space) => space.type === 'personal')?.id;
  const thisMonth = index.data.expenses.filter((expense) => {
    const when = new Date(expense.date);
    return when >= month.start && when <= month.end;
  });
  return { spend: sum(spendByCategory(index, null, month).values()), owed: rupees(owed), owe: rupees(owe), saved: rupees(saved), balances,
    personalSpend: personal ? sum(spendByCategory(index, personal, month).values()) : null, recent: recentExpenses(thisMonth) };
}

export type SpaceHistoryFilters = { search: string; categoryId: string; payerId: string; min: string; max: string };
export const emptyHistoryFilters: SpaceHistoryFilters = { search: '', categoryId: '', payerId: '', min: '', max: '' };

export type SpaceTransaction =
  | { kind: 'expense'; row: SpaceExpense }
  | { kind: 'settlement'; row: SpaceSettlement };

export function spaceHistory(index: SpaceIndex, scope: SpaceScope, filters = emptyHistoryFilters): SpaceTransaction[] {
  const query = filters.search.trim().toLowerCase();
  const matches = (amount: number, payer: string, text: string) =>
    (!filters.payerId || filters.payerId === payer) &&
    (!filters.min.trim() || amount >= Number(filters.min)) &&
    (!filters.max.trim() || amount <= Number(filters.max)) &&
    (!query || text.toLowerCase().includes(query));
  const expenses: SpaceTransaction[] = inScope(index.data.expenses, index.expenses, scope)
    .filter((row) => (!filters.categoryId || row.category_id === filters.categoryId) &&
      matches(row.amount, row.paid_by, `${row.title} ${row.notes ?? ''}`))
    .map((row) => ({ kind: 'expense', row }));
  const settlements: SpaceTransaction[] = filters.categoryId ? [] : inScope(index.data.settlements, index.settlements, scope)
    .filter((row) => matches(row.amount, row.paid_by, `Settlement ${row.note ?? ''}`))
    .map((row) => ({ kind: 'settlement', row }));
  return [...expenses, ...settlements]
    .map((transaction) => ({ transaction, time: Date.parse(transaction.row.date) }))
    .sort((a, b) => b.time - a.time)
    .map(({ transaction }) => transaction);
}

export function buildSpaceHistoryCsv(index: SpaceIndex, scope: SpaceScope, rows: SpaceTransaction[], includeSavings: boolean) {
  // Quote and neutralize formula-like text, including formulas after leading whitespace.
  const cell = (value: string | number) => {
    if (typeof value === 'number') return String(value);
    const safe = /^[\t\r\n]|^\s*[=+@-]/.test(value) ? `'${value}` : value;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const profile = (id: string) => profileLabel(index.profiles.get(id));
  const expenses = new Map(inScope(index.data.expenses, index.expenses, scope).map((row) => [row.id, row]));
  const settlements = new Map(inScope(index.data.settlements, index.settlements, scope).map((row) => [row.id, row]));
  const lines = ['Type,Space,Description,Amount,Paid By,Paid To,Category,Date,Notes'];
  for (const { row, kind } of rows) {
    const authoritative = kind === 'expense' ? expenses.get(row.id) : settlements.get(row.id);
    if (!authoritative) continue;
    const name = index.spaces.get(authoritative.space_id)?.name ?? '';
    const payer = profile(authoritative.paid_by);
    const values = 'category_id' in authoritative
      ? ['Expense', name, authoritative.title, authoritative.amount, payer, '',
        index.categories.get(authoritative.category_id)?.name ?? '', authoritative.date, authoritative.notes ?? '']
      : ['Settlement', name, 'Settlement', authoritative.amount, payer, profile(authoritative.paid_to), '', authoritative.date, authoritative.note ?? ''];
    lines.push(values.map(cell).join(','));
  }
  if (scope === null && includeSavings) {
    for (const row of index.data.savings) {
      if (row.user_id !== index.data.accountId) continue;
      lines.push(['Savings', '', row.title, row.amount_saved, 'You', '', index.categories.get(row.category_id)?.name ?? '',
        row.date, row.note ?? ''].map(cell).join(','));
    }
  }
  return lines.join('\r\n') + '\r\n';
}
