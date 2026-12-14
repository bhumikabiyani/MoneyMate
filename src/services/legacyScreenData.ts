/**
 * Data loaders for the History, Analytics and Budgets screens.
 *
 * Kept outside the React components so the exact production pipelines can be
 * regression-tested in Node against the previous per-group screen code
 * (scripts/screenLogic.test.mjs). Every loader throws on a failed query; screens
 * show an error instead of an empty list or a zero total.
 */
import type { BalanceDetail, Budget, Category, Debt, Expense, Group, Saving, Settlement, User } from '../types';
import { DBService } from './legacyDb';
import {
  AnalyticsFilterType,
  AnalyticsSummary,
  computeAnalyticsSummary,
  computeMonthlyCategorySpend,
  getAnalyticsRanges,
  mergeById,
  monthRange,
  orderByGroupSequence,
  sharedExpenseIds,
  sortHistoryExpenses,
  toIsoRange,
} from './screenCalculations';

// ==========================================
// HISTORY
// ==========================================

export interface HistoryData {
  expenses: Expense[];
  settlements: Settlement[];
  savings: Saving[];
  groups: Group[];
  categories: Category[];
  members: User[];
}

export const EMPTY_HISTORY: HistoryData = { expenses: [], settlements: [], savings: [], groups: [], categories: [], members: [] };

/** All of the user's history in a fixed number of batched requests. Throws on failure. */
export async function fetchHistoryData(userId: string): Promise<HistoryData> {
  const [categories, groups, savings] = await Promise.all([
    DBService.getCategories(),
    DBService.getGroups(userId, { throwOnError: true }),
    DBService.getSavings(userId, { throwOnError: true }),
  ]);
  const groupIds = groups.map((g) => g.id);
  const [expenses, settlements, members] = await Promise.all([
    DBService.getExpensesByGroupIds(groupIds),
    DBService.getSettlementsByGroupIds(groupIds),
    DBService.getMembersByGroupIds(groupIds),
  ]);
  return {
    // Same ordering the screen produced with per-group queries
    expenses: sortHistoryExpenses(expenses, groups),
    settlements: orderByGroupSequence(settlements, groups),
    savings,
    groups,
    categories,
    members,
  };
}

// ==========================================
// ANALYTICS
// ==========================================

export interface AnalyticsData {
  groups: Group[];
  summary: AnalyticsSummary;
}

/**
 * Loads only what the selected period needs: expenses inside the selected range
 * and the comparison month (two date-bounded queries in parallel), and splits
 * only for shared-group expenses. Throws on any failure.
 */
export async function fetchAnalyticsData(params: {
  userId: string;
  filterType: AnalyticsFilterType;
  customStart: Date;
  customEnd: Date;
  selectedGroupId: string;
  colorFor: (categoryId: string, index: number) => string;
  today?: Date;
}): Promise<AnalyticsData> {
  const { userId, filterType, customStart, customEnd, selectedGroupId, colorFor, today } = params;
  const [categories, groups] = await Promise.all([
    DBService.getCategories(),
    DBService.getGroups(userId, { throwOnError: true }),
  ]);

  const { range, prevRange } = getAnalyticsRanges(filterType, customStart, customEnd, today);
  // Same group selection rule as before: all of the user's groups, or the selected one if it is theirs
  const targetGroups = groups.filter((g) => selectedGroupId === 'all' || selectedGroupId === g.id);
  const targetIds = targetGroups.map((g) => g.id);

  const [inRange, inPrevRange] = await Promise.all([
    DBService.getExpensesByGroupIds(targetIds, toIsoRange(range)),
    DBService.getExpensesByGroupIds(targetIds, toIsoRange(prevRange)),
  ]);
  // Previous per-group order (custom-category colours depend on first-appearance order)
  const expenses = orderByGroupSequence(mergeById(inRange, inPrevRange), targetGroups);

  const splitIds = sharedExpenseIds(expenses, groups);
  const splits = await DBService.getExpenseSplits(splitIds, { throwOnError: true });

  const summary = computeAnalyticsSummary({
    userId,
    groups,
    expenses,
    splits,
    categories,
    range,
    prevRange,
    colorFor,
  });
  return { groups, summary };
}

// ==========================================
// BUDGETS
// ==========================================

export interface BudgetsData {
  budgets: Budget[];
  categories: Category[];
  categorySpend: Record<string, number>;
}

/**
 * Budgets + this month's spend per category: one month-bounded expense query
 * across all groups and splits only for shared groups. Throws on any failure.
 */
export async function fetchBudgetsData(userId: string, now: Date = new Date()): Promise<BudgetsData> {
  const [categories, budgets, groups] = await Promise.all([
    DBService.getCategories(),
    DBService.getBudgets(userId, { throwOnError: true }),
    DBService.getGroups(userId, { throwOnError: true }),
  ]);

  const month = monthRange(now.getFullYear(), now.getMonth());
  const fetched = await DBService.getExpensesByGroupIds(groups.map((g) => g.id), toIsoRange(month));
  const expenses = orderByGroupSequence(fetched, groups); // previous per-group summation order

  const splits = await DBService.getExpenseSplits(sharedExpenseIds(expenses, groups), { throwOnError: true });
  return {
    budgets,
    categories,
    categorySpend: computeMonthlyCategorySpend({ userId, groups, expenses, splits, now }),
  };
}

// ==========================================
// GROUP DETAILS
// ==========================================

export type GroupScreenData =
  | { status: 'unavailable'; categories: Category[] }
  | {
      status: 'granted';
      categories: Category[];
      group: Group;
      members: User[];
      transactions: (Expense | Settlement)[];
      balances: BalanceDetail[];
      debts: Debt[];
    };

/**
 * Membership-gated load for the group screen. `groupId` may come from a deep
 * link or a push payload, so nothing about the group is read until membership
 * is confirmed. "Not a member" and "does not exist" both yield 'unavailable'.
 * Throws if any query fails (the screen shows a retryable error).
 */
export async function loadGroupScreenData(groupId: string, userId: string | undefined): Promise<GroupScreenData> {
  if (!userId || !groupId) return { status: 'unavailable', categories: [] };

  const [isMember, categories] = await Promise.all([
    DBService.isGroupMember(groupId, userId),
    DBService.getCategories(),
  ]);
  if (!isMember) return { status: 'unavailable', categories };

  const [group, details] = await Promise.all([
    DBService.getGroupById(groupId),
    DBService.getGroupTransactionsAndBalances(groupId),
  ]);
  if (!group) return { status: 'unavailable', categories };

  return { status: 'granted', categories, group, ...details };
}

/**
 * What to do with deep-link / inbox route params (open the add-expense modal,
 * prefill it):
 * - 'wait'    access not resolved yet
 * - 'apply'   member of an active group
 * - 'discard' unavailable group, or archived (read-only) group
 */
export function resolveGroupParamAction(
  access: 'checking' | 'granted' | 'unavailable' | 'error',
  group: Pick<Group, 'is_archived'> | null
): 'wait' | 'apply' | 'discard' {
  if (access === 'unavailable') return 'discard';
  if (access !== 'granted' || !group) return 'wait';
  return group.is_archived ? 'discard' : 'apply';
}
