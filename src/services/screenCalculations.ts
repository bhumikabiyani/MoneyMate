/**
 * Pure, screen-level calculations, extracted from the screens so they can be
 * unit-tested against the original in-screen implementations.
 *
 * Each function reproduces the arithmetic, filtering and ordering the screen
 * used before the batched data loading was introduced.
 */
import type { Category, Expense, ExpenseSplit, Group, Saving, Settlement, User } from '../types';
import { isPersonalGroupName } from './dataLayerCore';

// ==========================================
// ORDERING
// ==========================================

/**
 * Re-creates the row order the screens used to get from per-group queries:
 * all rows of the first group (in `groups` order), then the second, ...,
 * each group's rows keeping their incoming order (newest first).
 * Rows of groups not in `groups` are dropped.
 */
export function orderByGroupSequence<R extends { group_id: string }>(rows: R[], groups: Group[]): R[] {
  const buckets = new Map<string, R[]>();
  for (const g of groups) buckets.set(g.id, []);
  for (const row of rows) buckets.get(row.group_id)?.push(row);
  const out: R[] = [];
  for (const g of groups) {
    const bucket = buckets.get(g.id);
    if (bucket) {
      for (const row of bucket) out.push(row);
      buckets.delete(g.id); // a duplicated group id must not emit its rows twice
    }
  }
  return out;
}

/** Union of row lists without duplicate ids, keeping first occurrence order. */
export function mergeById<R extends { id: string }>(...lists: R[][]): R[] {
  const seen = new Set<string>();
  const out: R[] = [];
  for (const list of lists) {
    for (const row of list) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      out.push(row);
    }
  }
  return out;
}

/** The user's own split amount per expense (first match wins, like `splits.find`). */
export function mySplitsByExpense(splits: ExpenseSplit[], userId: string): Map<string, number> {
  const map = new Map<string, number>();
  for (const s of splits) {
    if (s.user_id === userId && !map.has(s.expense_id)) map.set(s.expense_id, Number(s.amount_owed));
  }
  return map;
}

/** Ids of expenses that belong to shared (non-personal) groups: the only ones that need splits. */
export function sharedExpenseIds(expenses: Expense[], groups: Group[]): string[] {
  const personal = new Set(groups.filter((g) => isPersonalGroupName(g.name)).map((g) => g.id));
  return expenses.filter((e) => !personal.has(e.group_id)).map((e) => e.id);
}

// ==========================================
// DATE RANGES
// ==========================================

export type AnalyticsFilterType = 'this_month' | 'last_month' | 'custom';

export interface DateRange {
  start: Date;
  end: Date;
}

/** Inclusive calendar month in local time: first day 00:00:00.000 to last day 23:59:59.999. */
export function monthRange(year: number, month: number): DateRange {
  return {
    start: new Date(year, month, 1),
    end: new Date(new Date(year, month + 1, 1).getTime() - 1),
  };
}

/**
 * Selected range and comparison range for the Analytics screen, exactly as the
 * screen computed them (local time, end of range at hh:mm:ss = 23:59:59.000).
 * The comparison range is the previous calendar month, or the month before
 * last when "last month" is selected (also for custom ranges, as before).
 */
export function getAnalyticsRanges(
  filterType: AnalyticsFilterType,
  customStart: Date,
  customEnd: Date,
  today: Date = new Date()
): { range: DateRange; prevRange: DateRange } {
  let start: Date;
  let end: Date;
  if (filterType === 'this_month') {
    start = new Date(today.getFullYear(), today.getMonth(), 1);
    end = new Date(today.getFullYear(), today.getMonth() + 1, 0, 23, 59, 59);
  } else if (filterType === 'last_month') {
    start = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    end = new Date(today.getFullYear(), today.getMonth(), 0, 23, 59, 59);
  } else {
    start = new Date(customStart.getFullYear(), customStart.getMonth(), customStart.getDate(), 0, 0, 0);
    end = new Date(customEnd.getFullYear(), customEnd.getMonth(), customEnd.getDate(), 23, 59, 59);
  }

  let prevStart = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  let prevEnd = new Date(today.getFullYear(), today.getMonth(), 0, 23, 59, 59);
  if (filterType === 'last_month') {
    prevStart = new Date(today.getFullYear(), today.getMonth() - 2, 1);
    prevEnd = new Date(today.getFullYear(), today.getMonth() - 1, 0, 23, 59, 59);
  }

  return { range: { start, end }, prevRange: { start: prevStart, end: prevEnd } };
}

export function toIsoRange(r: DateRange): { startIso: string; endIso: string } {
  return { startIso: r.start.toISOString(), endIso: r.end.toISOString() };
}

// ==========================================
// ANALYTICS
// ==========================================

export interface CategorySlice {
  id: string;
  name: string;
  icon: string;
  amount: number;
  percentage: number;
  color: string;
}

export interface AnalyticsSummary {
  totalSpend: number;
  prevMonthSpend: number;
  chartData: CategorySlice[];
  highestCategory: { name: string; amount: number; icon: string } | null;
}

/**
 * Category breakdown for the selected range plus the comparison total.
 * `expenses` must be in the screen's historical order (orderByGroupSequence),
 * because a custom category's colour depends on first-appearance order.
 * Personal groups count the full amount; shared groups only the user's split
 * (expenses without a split for the user are skipped).
 */
export function computeAnalyticsSummary(input: {
  userId: string;
  groups: Group[];
  expenses: Expense[];
  splits: ExpenseSplit[];
  categories: Category[];
  range: DateRange;
  prevRange: DateRange;
  colorFor: (categoryId: string, index: number) => string;
}): AnalyticsSummary {
  const { userId, groups, expenses, splits, categories, range, prevRange, colorFor } = input;
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const mine = mySplitsByExpense(splits, userId);
  const categoryById = new Map(categories.map((c) => [c.id, c]));

  const amountFor = (exp: Expense): number | undefined => {
    const group = groupById.get(exp.group_id);
    const personal = group ? isPersonalGroupName(group.name) : false;
    return personal ? Number(exp.amount) : mine.get(exp.id);
  };

  const categorySum: Record<string, number> = {};
  let total = 0;
  let prevTotal = 0;

  for (const exp of expenses) {
    const when = new Date(exp.date);
    if (when >= range.start && when <= range.end) {
      const amt = amountFor(exp);
      if (amt !== undefined) {
        categorySum[exp.category_id] = (categorySum[exp.category_id] || 0) + amt;
        total += amt;
      }
    }
  }
  for (const exp of expenses) {
    const when = new Date(exp.date);
    if (when >= prevRange.start && when <= prevRange.end) {
      const amt = amountFor(exp);
      if (amt !== undefined) prevTotal += amt;
    }
  }

  const chartData = Object.keys(categorySum)
    .map((catId, index) => {
      const info = categoryById.get(catId);
      const amt = categorySum[catId];
      const percentage = total > 0 ? (amt / total) * 100 : 0;
      return {
        id: catId,
        name: info?.name || 'Custom Category',
        icon: info?.icon || '🏷️',
        amount: amt,
        percentage: Number(percentage.toFixed(1)),
        color: colorFor(catId, index),
      };
    })
    .sort((a, b) => b.amount - a.amount);

  const highestCategory =
    chartData.length > 0
      ? { name: chartData[0].name, amount: chartData[0].amount, icon: chartData[0].icon }
      : null;

  return { totalSpend: total, prevMonthSpend: prevTotal, chartData, highestCategory };
}

// ==========================================
// BUDGETS
// ==========================================

/**
 * Current-month spend per category (local calendar month of `now`).
 * Personal groups: full amount; shared groups: the user's split only.
 */
export function computeMonthlyCategorySpend(input: {
  userId: string;
  groups: Group[];
  expenses: Expense[];
  splits: ExpenseSplit[];
  now?: Date;
}): Record<string, number> {
  const { userId, groups, expenses, splits } = input;
  const now = input.now ?? new Date();
  const month = now.getMonth();
  const year = now.getFullYear();
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const mine = mySplitsByExpense(splits, userId);

  const spend: Record<string, number> = {};
  for (const exp of expenses) {
    const group = groupById.get(exp.group_id);
    if (!group) continue;
    const d = new Date(exp.date);
    if (d.getMonth() !== month || d.getFullYear() !== year) continue;
    const amt = isPersonalGroupName(group.name) ? Number(exp.amount) : mine.get(exp.id);
    if (amt !== undefined) spend[exp.category_id] = (spend[exp.category_id] || 0) + amt;
  }
  return spend;
}

// ==========================================
// SAVINGS
// ==========================================

export function sumSavingsForMonth(savings: Saving[], now: Date = new Date()): number {
  const month = now.getMonth();
  const year = now.getFullYear();
  let total = 0;
  for (const s of savings) {
    const d = new Date(s.date);
    if (d.getMonth() === month && d.getFullYear() === year) total += Number(s.amount_saved);
  }
  return total;
}

// ==========================================
// HISTORY
// ==========================================

export interface HistoryFilters {
  searchQuery: string;
  groupId: string; // 'all' or id
  categoryId: string; // 'all' or id
  payerId: string; // 'all' or id
  minAmount: string;
  maxAmount: string;
}

export function hasActiveHistoryFilters(f: HistoryFilters): boolean {
  return f.groupId !== 'all' || f.categoryId !== 'all' || f.payerId !== 'all' || Boolean(f.minAmount) || Boolean(f.maxAmount);
}

/**
 * Same semantics as the History screen's previous applyFilters, including its
 * quirks: the query is matched untrimmed (only an all-whitespace query is
 * ignored), and the amount bounds are inclusive.
 */
export function filterHistoryExpenses(expenses: Expense[], f: HistoryFilters): Expense[] {
  const useQuery = f.searchQuery.trim() !== '';
  const q = f.searchQuery.toLowerCase();
  const useMin = f.minAmount.trim() !== '';
  const useMax = f.maxAmount.trim() !== '';
  const min = Number(f.minAmount);
  const max = Number(f.maxAmount);

  return expenses.filter((e) => {
    if (useQuery && !(e.title.toLowerCase().includes(q) || (e.notes && e.notes.toLowerCase().includes(q)))) {
      return false;
    }
    if (f.groupId !== 'all' && e.group_id !== f.groupId) return false;
    if (f.categoryId !== 'all' && e.category_id !== f.categoryId) return false;
    if (f.payerId !== 'all' && e.paid_by !== f.payerId) return false;
    if (useMin && !(e.amount >= min)) return false;
    if (useMax && !(e.amount <= max)) return false;
    return true;
  });
}

/** Expenses newest first, in the order the History screen showed them before. */
export function sortHistoryExpenses(expenses: Expense[], groups: Group[]): Expense[] {
  // Equivalent to a stable date sort of orderByGroupSequence(expenses, groups):
  // newest first; same instant -> group order; then incoming order.
  // Keys are computed once instead of parsing dates inside the comparator.
  const groupIndex = new Map<string, number>();
  groups.forEach((g, i) => {
    if (!groupIndex.has(g.id)) groupIndex.set(g.id, i);
  });
  const keyed: { row: Expense; time: number; group: number; index: number }[] = [];
  expenses.forEach((row, index) => {
    const group = groupIndex.get(row.group_id);
    if (group === undefined) return; // not one of the user's groups
    keyed.push({ row, time: new Date(row.date).getTime(), group, index });
  });
  keyed.sort((a, b) => b.time - a.time || a.group - b.group || a.index - b.index);
  return keyed.map((k) => k.row);
}

const csvEscape = (value: string) => value.replace(/"/g, '""');

/** The History CSV export, byte-for-byte as before, with O(1) lookups. */
export function buildHistoryCsv(input: {
  expenses: Expense[];
  settlements: Settlement[];
  savings: Saving[];
  groups: Group[];
  members: User[];
  categories: Category[];
  formatDate: (d: Date) => string;
}): string {
  const { expenses, settlements, savings, formatDate } = input;
  const groupName = new Map<string, string>();
  for (const g of input.groups) if (!groupName.has(g.id)) groupName.set(g.id, g.name);
  const memberName = new Map<string, string>();
  for (const m of input.members) if (!memberName.has(m.id)) memberName.set(m.id, m.name);
  const categoryName = new Map<string, string>();
  for (const c of input.categories) if (!categoryName.has(c.id)) categoryName.set(c.id, c.name);

  const parts: string[] = [];
  parts.push('--- EXPENSES ---\n');
  parts.push('ID,Group,Title,Amount,Paid By,Category,Date,Notes\n');
  for (const e of expenses) {
    const gpName = groupName.get(e.group_id) || 'Unknown';
    const payerName = memberName.get(e.paid_by) || 'Unknown';
    const catName = categoryName.get(e.category_id) || 'Unknown';
    const noteText = e.notes ? csvEscape(e.notes) : '';
    parts.push(
      `"${e.id}","${csvEscape(gpName)}","${csvEscape(e.title)}",${e.amount},"${csvEscape(payerName)}","${csvEscape(catName)}","${formatDate(new Date(e.date))}","${noteText}"\n`
    );
  }

  parts.push('\n');
  parts.push('--- SETTLEMENTS ---\n');
  parts.push('ID,Group,Paid By,Paid To,Amount,Date\n');
  for (const s of settlements) {
    const gpName = groupName.get(s.group_id) || 'Unknown';
    const fromName = memberName.get(s.paid_by) || 'Unknown';
    const toName = memberName.get(s.paid_to) || 'Unknown';
    parts.push(
      `"${s.id}","${csvEscape(gpName)}","${csvEscape(fromName)}","${csvEscape(toName)}",${s.amount},"${formatDate(new Date(s.date))}"\n`
    );
  }

  parts.push('\n');
  parts.push('--- SAVED INSTEAD (Impulse Savings) ---\n');
  parts.push('ID,Avoided Buying,Amount Saved,Category,Date,Note\n');
  for (const s of savings) {
    const catName = categoryName.get(s.category) || s.category;
    const noteText = s.note ? csvEscape(s.note) : '';
    parts.push(
      `"${s.id}","${csvEscape(s.title)}",${s.amount_saved},"${csvEscape(catName)}","${formatDate(new Date(s.date))}","${noteText}"\n`
    );
  }

  return parts.join('');
}
