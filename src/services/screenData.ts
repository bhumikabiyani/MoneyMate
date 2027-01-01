import { authService } from './auth';
import { supabase } from './supabase';
import { createReadDatabase, type HistoryCursor } from './db';
import { monthRange, type DateRange } from './dateRanges';
import { paise, rupees } from './money';
import { computeGroupBalances } from './spaceBalances';
import { analyticsSummary, indexSpaceData, recentExpenses, spendByCategory, type SpaceHistoryFilters } from './spaceCalculations';
import type { Membership, SpaceProfile, SpaceSnapshot } from './spaces';

type ReadDatabase = ReturnType<typeof createReadDatabase>;
type Tables = Parameters<Parameters<ReadDatabase['withAccess']>[2]>[0];
const startHistory: HistoryCursor = { expenses: 0, settlements: 0 };

function emptySnapshot(accountId: string): SpaceSnapshot {
  return { accountId, spaces: [], memberships: [], profiles: [], expenses: [], splits: [], settlements: [], categories: [], savings: [], budgets: [] };
}

function bySpace<T extends { space_id: string }>(rows: T[]) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.space_id);
    if (group) group.push(row);
    else groups.set(row.space_id, [row]);
  }
  return groups;
}

/** Members with their profiles, so callers can load this next to reads that don't need it. */
async function membersWithProfiles(db: { memberships: Tables['memberships']; profiles: Tables['profiles'] }, ids: string[]) {
  const memberships = await db.memberships(ids);
  return { memberships, profiles: await db.profiles(memberships.map((member) => member.user_id)) };
}

function balanceMembers(members: Membership[], profiles: SpaceProfile[]) {
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));
  return members.map((member) => {
    const profile = byId.get(member.user_id);
    return { id: member.user_id, name: profile?.deleted_at ? 'Deleted user' : profile?.display_name ?? 'Unknown member',
      avatar: profile?.deleted_at ? '' : profile?.avatar ?? '' };
  });
}

/** Reader composition for a signed-in workspace. It contains no financial write methods. */
export function createScreenReads(database: ReadDatabase) {
  return {
    /** Which spaces the account can open now, for noticing a removal while screens are open. */
    spaceAccess(accountId: string) {
      // Runs every 20 s while a shared space is open: the spaces list is the whole answer.
      return database.withAccess(accountId, null, async (_, spaces) =>
        spaces.map(({ id, is_archived }) => ({ id, is_archived })), { recheck: false });
    },

    widgetSpaces(accountId: string) {
      return database.withAccess(accountId, null, async (_, spaces) => spaces.filter((space) => !space.is_archived));
    },

    widgetBalance(accountId: string, spaceId: string) {
      return database.withAccess(accountId, spaceId, async (db, [space]) => {
        if (space.type === 'personal' || space.is_archived) return { space, balance: 0 };
        const [members, expenses, splits, settlements] = await Promise.all([
          db.memberships([spaceId]), db.ledgerExpenses([spaceId]), db.ledgerSplits([spaceId]), db.ledgerSettlements([spaceId]),
        ]);
        const result = computeGroupBalances(balanceMembers(members, []), expenses, settlements, splits);
        return { space, balance: result.balances.find((member) => member.user_id === accountId)?.net_balance ?? 0 };
      });
    },

    canOpenSpace(accountId: string, spaceId: string) {
      return database.withAccess(accountId, spaceId, async () => true, { recheck: false });
    },

    workspace(accountId: string) {
      return database.withAccess(accountId, null, async (db, spaces): Promise<SpaceSnapshot> => {
        const ids = spaces.map((space) => space.id);
        const [{ memberships, profiles }, categories] = await Promise.all([membersWithProfiles(db, ids), db.categories(ids)]);
        return { ...emptySnapshot(accountId), spaces, memberships, categories, profiles };
      });
    },

    dashboard(accountId: string, year: number, month: number) {
      return database.withAccess(accountId, null, async (db, spaces) => {
        const range = monthRange(year, month);
        const shared = spaces.filter((space) => space.type === 'shared').map((space) => space.id);
        const [spending, savings, members, expenses, splits, settlements] = await Promise.all([
          db.spending(spaces.map((space) => space.id), [range]), db.savings(range), db.memberships(shared),
          db.ledgerExpenses(shared), db.ledgerSplits(shared), db.ledgerSettlements(shared),
        ]);
        const spendIndex = indexSpaceData({ ...emptySnapshot(accountId), ...spending });
        const memberGroups = bySpace(members);
        const expenseGroups = bySpace(expenses);
        const splitGroups = bySpace(splits);
        const settlementGroups = bySpace(settlements);
        const balances = new Map<string, number>();
        let owed = 0n;
        let owe = 0n;
        for (const id of shared) {
          const ledger = computeGroupBalances(balanceMembers(memberGroups.get(id) ?? [], []),
            expenseGroups.get(id) ?? [], settlementGroups.get(id) ?? [], splitGroups.get(id) ?? []);
          balances.set(id, ledger.balances.find((balance) => balance.user_id === accountId)?.net_balance ?? 0);
          for (const debt of ledger.debts) {
            if (debt.from === accountId) owe += paise(debt.amount);
            if (debt.to === accountId) owed += paise(debt.amount);
          }
        }
        const spend = [...spendByCategory(spendIndex, null, range).values()].reduce((total, amount) => total + paise(amount), 0n);
        const saved = savings.reduce((total, row) => total + paise(row.amount_saved), 0n);
        // Shown on the Personal row: what this month cost there.
        const personal = spaces.find((space) => space.type === 'personal')?.id;
        const personalSpend = personal
          ? rupees([...spendByCategory(spendIndex, personal, range).values()].reduce((total, amount) => total + paise(amount), 0n)) : null;
        // This month's expenses are already here for the totals: Home's "Recent" needs no extra request.
        return { spend: rupees(spend), saved: rupees(saved), owed: rupees(owed), owe: rupees(owe), balances, personalSpend,
          recent: recentExpenses(spendIndex.data.expenses) };
      });
    },

    details(accountId: string, spaceId: string) {
      return database.withAccess(accountId, spaceId, async (db, [space]) => {
        const ids = [space.id];
        const sharedIds = space.type === 'shared' ? ids : [];
        const [{ memberships, profiles }, categories, expenses, splits, settlements, history] = await Promise.all([
          membersWithProfiles(db, ids), db.categories(ids), db.ledgerExpenses(sharedIds), db.ledgerSplits(sharedIds),
          db.ledgerSettlements(sharedIds), db.history(ids, noHistoryFilters, startHistory),
        ]);
        const { balances, debts } = computeGroupBalances(balanceMembers(memberships, profiles), expenses, settlements, splits);
        return { space, memberships, categories, profiles, balances, debts, splits, history };
      });
    },

    history(accountId: string, scope: string | null, filters: SpaceHistoryFilters, cursor: HistoryCursor | null = null) {
      return database.withAccess(accountId, scope, async (db, spaces) => {
        const [page, hasSavings] = await Promise.all([
          db.history(spaces.map((space) => space.id), filters, cursor ?? startHistory),
          cursor === null && scope === null && !Object.values(filters).some((value) => value.trim())
            ? db.hasSavings() : false,
        ]);
        return { ...page, hasSavings };
      });
    },

    async historyExport(accountId: string, scope: string | null, filters: SpaceHistoryFilters, includeSavings: boolean) {
      return database.withAccess(accountId, scope, async (db, spaces) => {
        const ids = spaces.map((space) => space.id);
        const [memberships, categories, savings] = await Promise.all([
          db.memberships(ids), db.categories(ids),
          scope === null && includeSavings && !Object.values(filters).some((value) => value.trim()) ? db.savings() : [],
        ]);
        const profiles = await db.profiles(memberships.map((member) => member.user_id));
        const rows = new Map<string, Awaited<ReturnType<typeof db.history>>['rows'][number]>();
        let cursor = startHistory;
        for (let page = 0; page < 1000; page++) {
          const result = await db.history(ids, filters, cursor);
          for (const item of result.rows) rows.set(`${item.kind}:${item.row.id}`, item);
          if (!result.next) {
            const transactions = [...rows.values()];
            const index = indexSpaceData({ ...emptySnapshot(accountId), spaces, memberships, categories, savings, profiles,
              expenses: transactions.flatMap((item) => item.kind === 'expense' ? [item.row] : []),
              settlements: transactions.flatMap((item) => item.kind === 'settlement' ? [item.row] : []) });
            return { index, transactions };
          }
          cursor = result.next;
        }
        throw new Error('This export exceeds the read limit.');
      });
    },

    analytics(accountId: string, scope: string | null, range: DateRange, previous: DateRange | null, colorFor: (id: string, index: number) => string) {
      return database.withAccess(accountId, scope, async (db, spaces) => {
        const ids = spaces.map((space) => space.id);
        const [spending, categories] = await Promise.all([db.spending(ids, previous ? [range, previous] : [range]), db.categories(ids)]);
        const index = indexSpaceData({ ...emptySnapshot(accountId), ...spending, spaces, categories });
        return analyticsSummary(index, scope, range, previous, colorFor);
      });
    },

    savings(accountId: string) {
      return database.withAccess(accountId, null, async (db, spaces) => {
        const [savings, categories] = await Promise.all([db.savings(), db.categories(spaces.map((space) => space.id))]);
        return { savings, categories };
      });
    },

    budgets(accountId: string, year: number, month: number) {
      return database.withAccess(accountId, null, async (db, spaces) => {
        const ids = spaces.map((space) => space.id);
        const range = monthRange(year, month);
        const [spending, budgets, categories] = await Promise.all([db.spending(ids, [range]), db.budgets(), db.categories(ids)]);
        const index = indexSpaceData({ ...emptySnapshot(accountId), ...spending, spaces, categories });
        return { budgets, categories, spend: spendByCategory(index, null, range) };
      });
    },
  };
}

const noHistoryFilters: SpaceHistoryFilters = { search: '', categoryId: '', payerId: '', min: '', max: '' };
export type ScreenReads = ReturnType<typeof createScreenReads>;

// Authenticated readers shared by the application and protected navigation.
export const authenticatedScreenReads = supabase && authService
  ? createScreenReads(createReadDatabase(supabase, authService.getReadGeneration)) : null;
