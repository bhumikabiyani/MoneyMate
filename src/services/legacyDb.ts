import { getLegacyClient } from './legacySupabase';
import type {
  User,
  Group,
  Expense,
  ExpenseSplit,
  Category,
  Settlement,
  Saving,
  Budget,
  BalanceDetail,
  Debt
} from '../types';
import { DEFAULT_CATEGORIES } from '../utils/constants';
import {
  fetchAllRows,
  chunkArray,
  mapWithConcurrency,
  computeGroupBalances,
  buildDashboardSummary,
  IN_FILTER_CHUNK_SIZE,
  CHUNK_CONCURRENCY,
  type DashboardSummary,
  type MemberRow,
} from './dataLayerCore';

const supabase = getLegacyClient();
const isSupabaseConfigured = supabase !== null;

// ==========================================
// CATEGORY CACHE
// ==========================================
// Categories are a global table that other devices can add to, so the cache is
// short-lived. `categoriesGeneration` is bumped on every local write/invalidation
// so a fetch that started before the write can never overwrite the newer cache.
const CATEGORIES_TTL_MS = 60 * 1000;
let categoriesCache: Category[] | null = null;
let categoriesCachedAt = 0;
let categoriesInFlight: Promise<Category[]> | null = null;
let categoriesGeneration = 0;

/**
 * Fetches all splits for the given expenses: ids are queried in chunks (to keep
 * `.in()` URLs short) and each chunk is paged (100 expenses can carry more than
 * 1000 split rows). Throws on any failure so callers never see a partial set.
 */
async function fetchSplitsForExpenses(expenseIds: string[]): Promise<ExpenseSplit[]> {
  if (!supabase || expenseIds.length === 0) return [];
  const uniqueIds = Array.from(new Set(expenseIds));
  const perChunk = await mapWithConcurrency(
    chunkArray(uniqueIds, IN_FILTER_CHUNK_SIZE),
    CHUNK_CONCURRENCY,
    (chunk) =>
      fetchAllRows<ExpenseSplit>(() =>
        supabase!
          .from('expense_splits')
          .select('*')
          .in('expense_id', chunk)
          .order('id', { ascending: true })
      )
  );
  return perChunk.flat();
}

function normalizeGroup(g: any): Group {
  return { ...g, is_archived: Boolean(g.is_archived) } as Group;
}

/**
 * Read options for list getters that have a historical "return [] on failure"
 * contract. Screens that show money must pass `{ throwOnError: true }` so a
 * failed query is surfaced as an error instead of rendering as an empty list
 * or a zero total.
 */
export type ReadOptions = { throwOnError?: boolean };

async function withFallback<T>(
  label: string,
  opts: ReadOptions | undefined,
  fallback: T,
  run: () => Promise<T>
): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (opts?.throwOnError) throw e;
    console.error(label, e);
    return fallback;
  }
}

// ---- Strict fetchers: throw on any failure, never return partial data ----

async function fetchGroupsForUser(userId: string): Promise<Group[]> {
  const memberships = await fetchAllRows<{ id: string; group_id: string }>(() =>
    supabase!
      .from('group_members')
      .select('id, group_id')
      .eq('user_id', userId)
      .order('id', { ascending: true })
  );
  if (memberships.length === 0) return [];

  const groupIds = Array.from(new Set(memberships.map((m) => m.group_id)));
  const perChunk = await mapWithConcurrency(
    chunkArray(groupIds, IN_FILTER_CHUNK_SIZE),
    CHUNK_CONCURRENCY,
    async (chunk) => {
      const { data, error } = await supabase!.from('groups').select('*').in('id', chunk);
      if (error) throw error;
      return (data || []) as any[];
    }
  );
  return perChunk.flat().map(normalizeGroup);
}

async function fetchGroupMembers(groupId: string): Promise<User[]> {
  const rows = await fetchAllRows<MemberRow & { id: string }>(() =>
    supabase!
      .from('group_members')
      .select('id, group_id, users(*)')
      .eq('group_id', groupId)
      .order('id', { ascending: true })
  );
  return rows.map((r) => r.users).filter(Boolean) as User[];
}

async function fetchGroupExpenses(groupId: string): Promise<Expense[]> {
  // `id` breaks ties between same-date rows so pages are deterministic.
  return fetchAllRows<Expense>(() =>
    supabase!
      .from('expenses')
      .select('*')
      .eq('group_id', groupId)
      .order('date', { ascending: false })
      .order('id', { ascending: true })
  );
}

async function fetchGroupSettlements(groupId: string): Promise<Settlement[]> {
  return fetchAllRows<Settlement>(() =>
    supabase!
      .from('settlements')
      .select('*')
      .eq('group_id', groupId)
      .order('date', { ascending: false })
      .order('id', { ascending: true })
  );
}

async function fetchSavingsForUser(userId: string): Promise<Saving[]> {
  return fetchAllRows<Saving>(() =>
    supabase!
      .from('savings')
      .select('*')
      .eq('user_id', userId)
      .order('date', { ascending: false })
      .order('id', { ascending: true })
  );
}

// Database Service (Supabase Based)
export const DBService = {
  // ==========================================
  // USERS SERVICES
  // ==========================================
  async getUser(userId: string): Promise<User | null> {
    if (!isSupabaseConfigured || !supabase) return null;
    try {
      const { data, error } = await supabase.from('users').select('*').eq('id', userId).single();
      if (error) throw error;
      return data as User;
    } catch (e) {
      console.error('Error fetching user:', e);
      return null;
    }
  },

  async getAllUsers(): Promise<User[]> {
    if (!isSupabaseConfigured || !supabase) return [];
    try {
      const { data, error } = await supabase.from('users').select('*');
      if (error) throw error;
      return (data || []) as User[];
    } catch (e) {
      console.error('Error fetching all users:', e);
      return [];
    }
  },

  async createUser(name: string, avatar: string, deviceId: string): Promise<User> {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase not configured');
    const id = Math.random().toString(36).substring(2, 15);

    const newUser = {
      id,
      device_id: deviceId,
      name,
      avatar,
      created_at: new Date().toISOString(),
    };

    const { data, error } = await supabase.from('users').upsert([newUser]).select().single();
    if (error) throw error;
    return data as User;
  },

  async updateUserPushToken(userId: string, token: string): Promise<void> {
    if (!isSupabaseConfigured || !supabase) return;
    try {
      const { error } = await supabase
        .from('users')
        .update({ push_token: token })
        .eq('id', userId);
      if (error) throw error;
    } catch (e) {
      console.error('Error updating push token:', e);
    }
  },

  async clearUserPushToken(userId: string): Promise<void> {
    if (!isSupabaseConfigured || !supabase) return;
    const { error } = await supabase
      .from('users')
      .update({ push_token: null })
      .eq('id', userId);
    if (error) throw error;
  },

  async getUsersByIds(userIds: string[]): Promise<User[]> {
    if (!isSupabaseConfigured || !supabase || userIds.length === 0) return [];
    try {
      const { data, error } = await supabase.from('users').select('*').in('id', userIds);
      if (error) throw error;
      return data as User[];
    } catch (e) {
      console.error('Error fetching users by ids:', e);
      return [];
    }
  },

  /**
   * Groups the user is a member of. Returns [] on failure unless
   * `opts.throwOnError` is set (screens showing money should set it).
   */
  async getGroups(userId: string, opts?: ReadOptions): Promise<Group[]> {
    if (!isSupabaseConfigured || !supabase) return [];
    return withFallback('Error fetching groups:', opts, [], () => fetchGroupsForUser(userId));
  },

  /**
   * Returns the group, or null if it does not exist.
   * Throws on a failed query, so "missing" and "could not load" stay distinguishable.
   */
  async getGroupById(groupId: string): Promise<Group | null> {
    if (!isSupabaseConfigured || !supabase || !groupId) return null;
    const { data, error } = await supabase
      .from('groups')
      .select('*')
      .eq('id', groupId)
      .maybeSingle();
    if (error) throw error;
    return data ? normalizeGroup(data) : null;
  },

  /**
   * True only if `userId` has a membership row in `groupId`.
   * Throws on a failed query; callers must treat that as "no access yet" and
   * load nothing (fail closed) while offering a retry.
   */
  async isGroupMember(groupId: string, userId: string): Promise<boolean> {
    if (!isSupabaseConfigured || !supabase || !groupId || !userId) return false;
    const { data, error } = await supabase
      .from('group_members')
      .select('id')
      .eq('group_id', groupId)
      .eq('user_id', userId)
      .limit(1);
    if (error) throw error;
    return (data || []).length > 0;
  },

  async archiveGroup(groupId: string, isArchived: boolean = true): Promise<void> {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase not configured');
    const { error } = await supabase
      .from('groups')
      .update({
        is_archived: isArchived,
        archived_at: isArchived ? new Date().toISOString() : null,
      })
      .eq('id', groupId);
    if (error) throw error;
  },

  /**
   * Makes sure the current month's personal group exists and is active, and
   * archives older monthly personal groups in a single update.
   *
   * `preloadedGroups` (optional) lets callers that already fetched the user's
   * groups skip a second fetch; that array is updated in place (archive flags and
   * any newly created group) so it stays consistent with the database.
   */
  async ensureMonthlyPersonalGroup(userId: string, preloadedGroups?: Group[]): Promise<Group | null> {
    if (!isSupabaseConfigured || !supabase) return null;
    try {
      const now = new Date();
      const currentMonthStr = now.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
      const currentExpectedName = `Personal - ${currentMonthStr}`;

      // Strict: if the groups can't be read we must not conclude that the current
      // month's group is missing (that would create a duplicate).
      const allGroups = preloadedGroups ?? (await this.getGroups(userId, { throwOnError: true }));

      // Auto-archive any previous monthly personal groups that are still active, in one batch
      const monthlyPattern = /^Personal\s*-\s*([A-Za-z]+)\s*(\d{4})/i;
      const toArchiveIds: string[] = [];
      for (const grp of allGroups) {
        const match = grp.name.match(monthlyPattern);
        if (match) {
          const isCurrentMonth = grp.name.trim().toLowerCase() === currentExpectedName.toLowerCase();
          if (!isCurrentMonth && !grp.is_archived) {
            toArchiveIds.push(grp.id);
          }
        }
      }

      if (toArchiveIds.length > 0) {
        const archivedAt = now.toISOString();
        const { error: archiveError } = await supabase
          .from('groups')
          .update({ is_archived: true, archived_at: archivedAt })
          .in('id', toArchiveIds);
        if (archiveError) throw archiveError;
        // Reflect the archive in memory only once the database accepted it
        const archivedSet = new Set(toArchiveIds);
        for (const grp of allGroups) {
          if (archivedSet.has(grp.id)) {
            grp.is_archived = true;
            grp.archived_at = archivedAt;
          }
        }
      }

      // Check if current month's personal group already exists
      const existingCurrent = allGroups.find(
        (g) => g.name.trim().toLowerCase() === currentExpectedName.toLowerCase()
      );

      if (existingCurrent) {
        if (existingCurrent.is_archived) {
          await this.archiveGroup(existingCurrent.id, false);
          existingCurrent.is_archived = false;
          existingCurrent.archived_at = null;
        }
        return existingCurrent;
      }

      // Create new monthly personal group for current month
      const newGroup = await this.createGroup(currentExpectedName, userId, true);
      if (preloadedGroups) {
        preloadedGroups.push(normalizeGroup(newGroup));
      }
      return newGroup;
    } catch (e) {
      console.error('Error ensuring monthly personal group:', e);
      return null;
    }
  },

  async createGroup(name: string, userId: string, isPersonal: boolean = false): Promise<Group> {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase not configured');

    const groupId = Math.random().toString(36).substring(2, 15);
    const newGroup = {
      id: groupId,
      name,
      created_by: userId,
      created_at: new Date().toISOString(),
      is_archived: false,
      archived_at: null,
    };

    // Insert Group
    const { data: groupData, error: groupError } = await supabase.from('groups').insert([newGroup]).select().single();
    if (groupError) throw groupError;

    // Insert Members
    const membersToInsert = [
      {
        id: Math.random().toString(36).substring(2, 15),
        group_id: groupId,
        user_id: userId,
        joined_at: new Date().toISOString()
      }
    ];

    if (!isPersonal) {
      // Find other users in the system to automatically invite/add to the shared group
      const { data: otherUsers } = await supabase.from('users').select('id').neq('id', userId);
      if (otherUsers && otherUsers.length > 0) {
        otherUsers.forEach((u) => {
          membersToInsert.push({
            id: Math.random().toString(36).substring(2, 15),
            group_id: groupId,
            user_id: u.id,
            joined_at: new Date().toISOString()
          });
        });
      }
    }

    const { error: membersError } = await supabase.from('group_members').insert(membersToInsert);
    if (membersError) throw membersError;

    return groupData as Group;
  },

  async getGroupMembers(groupId: string, opts?: ReadOptions): Promise<User[]> {
    if (!isSupabaseConfigured || !supabase) return [];
    return withFallback('Error fetching group members:', opts, [], () => fetchGroupMembers(groupId));
  },

  /** Paged: a busy group can exceed the 1000-row response cap. */
  async getGroupExpenses(groupId: string, opts?: ReadOptions): Promise<Expense[]> {
    if (!isSupabaseConfigured || !supabase) return [];
    return withFallback('Error fetching expenses:', opts, [], () => fetchGroupExpenses(groupId));
  },

  /** Chunked and paged. Returns [] on failure unless `opts.throwOnError` (never a partial list). */
  async getExpenseSplits(expenseIds: string[], opts?: ReadOptions): Promise<ExpenseSplit[]> {
    if (!isSupabaseConfigured || !supabase || expenseIds.length === 0) return [];
    return withFallback('Error fetching expense splits:', opts, [], () => fetchSplitsForExpenses(expenseIds));
  },

  async addExpense(
    expenseData: Omit<Expense, 'id' | 'created_at'>,
    splitsData: Omit<ExpenseSplit, 'id' | 'expense_id'>[]
  ): Promise<Expense> {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase not configured');

    const expenseId = Math.random().toString(36).substring(2, 15);
    const newExpense = {
      ...expenseData,
      id: expenseId,
      created_at: new Date().toISOString(),
    };

    const { data: insertedExpense, error: expenseError } = await supabase.from('expenses').insert([newExpense]).select().single();
    if (expenseError) throw expenseError;

    const splitsToInsert = splitsData.map(split => ({
      ...split,
      id: Math.random().toString(36).substring(2, 15),
      expense_id: expenseId,
    }));

    const { error: splitsError } = await supabase.from('expense_splits').insert(splitsToInsert);
    if (splitsError) throw splitsError;

    return insertedExpense as Expense;
  },

  async getGroupSettlements(groupId: string, opts?: ReadOptions): Promise<Settlement[]> {
    if (!isSupabaseConfigured || !supabase) return [];
    return withFallback('Error fetching settlements:', opts, [], () => fetchGroupSettlements(groupId));
  },

  async addSettlement(settlementData: Omit<Settlement, 'id'>): Promise<Settlement> {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase not configured');

    const id = Math.random().toString(36).substring(2, 15);
    const newSettlement = {
      ...settlementData,
      id,
    };

    const { data, error } = await supabase.from('settlements').insert([newSettlement]).select().single();
    if (error) throw error;

    return data as Settlement;
  },

  /**
   * Net balance per member and simplified debts for one group.
   * The queries run in parallel (splits after expenses) and the calculation is
   * single-pass.
   *
   * Throws if any query fails: computing balances from a partial load (e.g.
   * expenses without their splits) would show wrong amounts or a false
   * "all settled". All existing callers already wrap this in try/catch.
   */
  async calculateBalances(groupId: string): Promise<{ balances: BalanceDetail[]; debts: Debt[] }> {
    if (!isSupabaseConfigured || !supabase) return { balances: [], debts: [] };
    const [members, expenses, settlements] = await Promise.all([
      fetchGroupMembers(groupId),
      fetchGroupExpenses(groupId),
      fetchGroupSettlements(groupId),
    ]);
    const splits = await fetchSplitsForExpenses(expenses.map((e) => e.id));
    return computeGroupBalances(members, expenses, settlements, splits);
  },

  // ==========================================
  // BATCH LOADERS
  // ==========================================
  // Access model: these loaders only ever filter by the group ids they are given.
  // They do not (and, without Supabase Auth/RLS, cannot) verify membership, so
  // callers must pass ids obtained from getGroups(currentUserId) or checked with
  // isGroupMember. getDashboardData derives its ids itself.

  /**
   * All expenses of the given groups, newest first, optionally bounded by date
   * (inclusive ISO strings). Paged, so it is not truncated at 1000 rows.
   * Throws on failure (feeds totals; an empty list would look like "no spend").
   */
  async getExpensesByGroupIds(
    groupIds: string[],
    dateRange?: { startIso?: string; endIso?: string }
  ): Promise<Expense[]> {
    if (!isSupabaseConfigured || !supabase || groupIds.length === 0) return [];
    const ids = Array.from(new Set(groupIds));
    return fetchAllRows<Expense>(() => {
      let query = supabase!.from('expenses').select('*').in('group_id', ids);
      if (dateRange?.startIso) query = query.gte('date', dateRange.startIso);
      if (dateRange?.endIso) query = query.lte('date', dateRange.endIso);
      return query.order('date', { ascending: false }).order('id', { ascending: true });
    });
  },

  /** All settlements of the given groups, newest first. Paged. Throws on failure. */
  async getSettlementsByGroupIds(groupIds: string[]): Promise<Settlement[]> {
    if (!isSupabaseConfigured || !supabase || groupIds.length === 0) return [];
    const ids = Array.from(new Set(groupIds));
    return fetchAllRows<Settlement>(() =>
      supabase!
        .from('settlements')
        .select('*')
        .in('group_id', ids)
        .order('date', { ascending: false })
        .order('id', { ascending: true })
    );
  },

  /**
   * Distinct users who are members of ANY of the given groups (a union, not
   * per-group). Use getGroupMembers when the members of one group are needed.
   * Throws on failure.
   */
  async getMembersByGroupIds(groupIds: string[]): Promise<User[]> {
    if (!isSupabaseConfigured || !supabase || groupIds.length === 0) return [];
    const ids = Array.from(new Set(groupIds));
    const rows = await fetchAllRows<MemberRow & { id: string }>(() =>
      supabase!
        .from('group_members')
        .select('id, group_id, users(*)')
        .in('group_id', ids)
        .order('id', { ascending: true })
    );
    const byId = new Map<string, User>();
    for (const row of rows) {
      if (row.users && !byId.has(row.users.id)) byId.set(row.users.id, row.users);
    }
    return Array.from(byId.values());
  },

  /**
   * Everything the group details screen needs in one call: members, expenses and
   * settlements merged newest-first, balances and simplified debts.
   *
   * Unlike calculateBalances, this throws if any query fails, so a partial load
   * can never be shown as a (wrong) balance.
   */
  async getGroupTransactionsAndBalances(groupId: string): Promise<{
    members: User[];
    transactions: (Expense | Settlement)[];
    balances: BalanceDetail[];
    debts: Debt[];
  }> {
    if (!isSupabaseConfigured || !supabase) {
      return { members: [], transactions: [], balances: [], debts: [] };
    }

    const [members, expenses, settlements] = await Promise.all([
      fetchGroupMembers(groupId),
      fetchGroupExpenses(groupId),
      fetchGroupSettlements(groupId),
    ]);
    const splits = await fetchSplitsForExpenses(expenses.map((e) => e.id));

    const transactions = [...expenses, ...settlements].sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
    );

    const { balances, debts } = computeGroupBalances(members, expenses, settlements, splits);
    return { members, transactions, balances, debts };
  },

  /**
   * Batched dashboard loader: the user's groups (after the monthly personal group
   * check), per-group balances, this month's spend and this month's savings.
   *
   * Replaces the per-group loop in the Dashboard (about 3-4 sequential queries per
   * group) with a fixed number of round-trips regardless of group count. Figures
   * match the previous screen logic exactly (see buildDashboardSummary).
   *
   * Throws if a member/expense/settlement/split query fails, so totals are never
   * computed from partial data.
   */
  async getDashboardData(userId: string): Promise<DashboardSummary> {
    const empty: DashboardSummary = {
      groups: [],
      groupBalances: {},
      totalMonthSpend: 0,
      netOwed: 0,
      netOwe: 0,
      totalSavedMonth: 0,
    };
    if (!isSupabaseConfigured || !supabase || !userId) return empty;

    // Strict reads: a failed groups/savings query must surface as an error, not
    // as "no groups" / "nothing saved".
    const [userGroups, savings] = await Promise.all([
      fetchGroupsForUser(userId),
      fetchSavingsForUser(userId),
    ]);

    // Reuse the fetched groups; this mutates/extends userGroups in place.
    // Best-effort, as before: a failure here is logged and the dashboard still loads.
    await this.ensureMonthlyPersonalGroup(userId, userGroups);

    if (userGroups.length === 0) {
      return buildDashboardSummary({
        userId,
        groups: [],
        memberRows: [],
        expenses: [],
        settlements: [],
        splits: [],
        savings,
      });
    }

    const groupIds = userGroups.map((g) => g.id);

    const [memberRows, expenses, settlements] = await Promise.all([
      fetchAllRows<MemberRow & { id: string }>(() =>
        supabase!
          .from('group_members')
          .select('id, group_id, users(*)')
          .in('group_id', groupIds)
          .order('id', { ascending: true })
      ),
      fetchAllRows<Expense>(() =>
        supabase!
          .from('expenses')
          .select('*')
          .in('group_id', groupIds)
          .order('date', { ascending: false })
          .order('id', { ascending: true })
      ),
      fetchAllRows<Settlement>(() =>
        supabase!
          .from('settlements')
          .select('*')
          .in('group_id', groupIds)
          .order('date', { ascending: false })
          .order('id', { ascending: true })
      ),
    ]);

    const splits = await fetchSplitsForExpenses(expenses.map((e) => e.id));

    return buildDashboardSummary({
      userId,
      groups: userGroups,
      memberRows,
      expenses,
      settlements,
      splits,
      savings,
    });
  },

  async getSavings(userId: string, opts?: ReadOptions): Promise<Saving[]> {
    if (!isSupabaseConfigured || !supabase) return [];
    return withFallback('Error fetching savings:', opts, [], () => fetchSavingsForUser(userId));
  },

  async addSaving(savingData: Omit<Saving, 'id'>): Promise<Saving> {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase not configured');
    const id = Math.random().toString(36).substring(2, 15);
    const newSaving = {
      ...savingData,
      id,
    };

    const { data, error } = await supabase.from('savings').insert([newSaving]).select().single();
    if (error) throw error;
    return data as Saving;
  },

  async getBudgets(userId: string, opts?: ReadOptions): Promise<Budget[]> {
    if (!isSupabaseConfigured || !supabase) return [];
    return withFallback('Error fetching budgets:', opts, [], async () => {
      const { data, error } = await supabase!
        .from('budgets')
        .select('*')
        .eq('user_id', userId);
      if (error) throw error;
      return (data || []) as Budget[];
    });
  },

  async saveBudget(budgetData: Omit<Budget, 'id'>): Promise<Budget> {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase not configured');

    const { data: existing } = await supabase
      .from('budgets')
      .select('*')
      .eq('user_id', budgetData.user_id)
      .eq('category', budgetData.category)
      .single();

    if (existing) {
      const { data, error } = await supabase
        .from('budgets')
        .update({ monthly_limit: budgetData.monthly_limit })
        .eq('id', existing.id)
        .select()
        .single();
      if (error) throw error;
      return data as Budget;
    } else {
      const id = Math.random().toString(36).substring(2, 15);
      const newBudget = { ...budgetData, id };
      const { data, error } = await supabase.from('budgets').insert([newBudget]).select().single();
      if (error) throw error;
      return data as Budget;
    }
  },

  // ==========================================
  // CUSTOM CATEGORIES
  // ==========================================
  /**
   * Default + custom categories. Cached for CATEGORIES_TTL_MS; concurrent callers
   * share one request. On failure returns the last good list (which includes
   * custom categories) or, failing that, the defaults; failures are not cached.
   * Each call returns a new array, so callers may mutate their copy safely.
   */
  async getCategories(): Promise<Category[]> {
    if (categoriesCache && Date.now() - categoriesCachedAt < CATEGORIES_TTL_MS) {
      return [...categoriesCache];
    }
    if (!isSupabaseConfigured || !supabase) return DEFAULT_CATEGORIES;
    if (categoriesInFlight) return categoriesInFlight.then((list) => [...list]);

    const generation = categoriesGeneration;
    const request: Promise<Category[]> = (async () => {
      try {
        const { data, error } = await supabase!.from('categories').select('*');
        if (error) throw error;

        const defaultIds = new Set(DEFAULT_CATEGORIES.map((c) => c.id));
        const customCats = (data || [])
          .filter((c: any) => !defaultIds.has(c.id))
          .map((c: any) => ({
            ...c,
            is_custom: true,
          })) as Category[];

        const list = [...DEFAULT_CATEGORIES, ...customCats];
        // Don't overwrite a cache that was updated/invalidated while we were fetching
        if (generation === categoriesGeneration) {
          categoriesCache = list;
          categoriesCachedAt = Date.now();
        }
        return list;
      } catch (e) {
        console.error('Error fetching categories:', e);
        return categoriesCache ? [...categoriesCache] : DEFAULT_CATEGORIES;
      }
    })();

    categoriesInFlight = request;
    // `request` never rejects (errors resolve to a fallback list above)
    request.then(() => {
      if (categoriesInFlight === request) categoriesInFlight = null;
    });
    return request.then((list) => [...list]);
  },

  /** Drops the category cache so the next getCategories call refetches. */
  invalidateCategoriesCache(): void {
    categoriesCache = null;
    categoriesCachedAt = 0;
    categoriesInFlight = null;
    categoriesGeneration++;
  },

  async addCustomCategory(name: string, iconEmoji: string): Promise<Category> {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase not configured');

    const all = await this.getCategories();
    const existing = all.find(c => c.name.toLowerCase() === name.toLowerCase());
    if (existing) return existing;

    const id = `custom_${name.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${Math.random().toString(36).substring(2, 5)}`;

    const newCategory = {
      id,
      name,
      icon: iconEmoji
    };

    const { data, error } = await supabase.from('categories').insert([newCategory]).select().single();
    if (error) throw error;

    const created = { ...data, is_custom: true } as Category;
    // Show the new category immediately, and stop any fetch that started before
    // the insert from replacing this list with a stale one.
    categoriesGeneration++;
    categoriesInFlight = null;
    if (categoriesCache) {
      categoriesCache = [...categoriesCache.filter((c) => c.id !== created.id), created];
    }
    return created;
  },

  // ==========================================
  // DELETE SERVICES
  // ==========================================
  async deleteExpense(expenseId: string): Promise<void> {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase not configured');

    await supabase.from('expense_splits').delete().eq('expense_id', expenseId);

    const { error } = await supabase.from('expenses').delete().eq('id', expenseId);
    if (error) throw error;
  },

  async deleteSettlement(settlementId: string): Promise<void> {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase not configured');
    const { error } = await supabase.from('settlements').delete().eq('id', settlementId);
    if (error) throw error;
  },
};
