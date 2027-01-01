import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Tables } from '../types/database';
import type { DateRange } from './dateRanges';
import { chunkArray, createReadQueue, mapWithConcurrency, readAllPages, CHUNK_CONCURRENCY, IN_FILTER_CHUNK_SIZE } from './readPaging';
import { SpaceAccessError, type Membership, type Space, type SpaceExpense } from './spaces';
import type { SpaceHistoryFilters, SpaceTransaction } from './spaceCalculations';

const spaceFields = 'id,name,type,kind,is_archived,archived_at';
const memberFields = 'space_id,user_id,role,status';
const profileFields = 'id,display_name,avatar,deleted_at';
const expenseFields = 'id,space_id,category_id,paid_by,amount,date,title,notes,created_by';
const settlementFields = 'id,space_id,paid_by,paid_to,amount,date,note,created_by';
const splitFields = 'expense_id,user_id,space_id,amount_owed';
const categoryFields = 'id,space_id,name,icon,created_by';
const savingFields = 'id,user_id,category_id,amount_saved,date,title,note';
const budgetFields = 'id,user_id,category_id,monthly_limit';
const byId = (row: { id: string }) => row.id;
const memberKey = (row: Membership) => `${row.space_id}:${row.user_id}`;
const splitKey = (row: Tables<'expense_splits'>) => `${row.expense_id}:${row.user_id}`;

type Response<T> = { data: T[] | null; error: { code: string } | null; status: number };
type PageQuery<T> = { range(from: number, to: number): PromiseLike<Response<T>> };
type Scope = string | null;

export type HistoryCursor = { expenses: number; settlements: number };
const historyPageSize = 40;

export class SpaceReadError extends Error {
  constructor(readonly code: string) {
    super('Could not load your data.');
  }
}

function compareHistory(a: SpaceTransaction, b: SpaceTransaction) {
  const time = Date.parse(b.row.date) - Date.parse(a.row.date);
  if (time) return time;
  // PostgreSQL timestamps can distinguish rows within the same JS millisecond.
  const micros = (date: string) => (date.match(/\.(\d+)/)?.[1] ?? '').padEnd(6, '0').slice(3, 6);
  return micros(b.row.date).localeCompare(micros(a.row.date)) ||
    a.kind.localeCompare(b.kind) || b.row.id.localeCompare(a.row.id);
}

export function createReadDatabase(
  client: SupabaseClient<Database>,
  readGeneration: (accountId: string) => number | null,
) {
  const queueRead = createReadQueue();
  // Identical reads that are still in flight are sent once and shared, for example
  // when Home, the widgets and the access check start together. Only requests still
  // running are shared, never finished results, so a refresh always reads again.
  // The key includes the session token and read generation, so reads for another
  // account or sign-in are never shared.
  const inFlight = new Map<string, Promise<unknown[]>>();
  /** Every request uses the checked JWT, and a workspace result is authorized again before publication. */
  /**
   * `recheck: false` is only for reads that publish nothing beyond the access check
   * itself (the spaces list). Their spaces are read after the memberships under RLS,
   * so a change in between already shows up as a mismatch; a second membership read
   * would check nothing new.
   */
  async function withAccess<T>(accountId: string, scope: Scope, read: (tables: ReturnType<typeof queries>, spaces: Space[]) => Promise<T>,
    { recheck = true }: { recheck?: boolean } = {}) {
    const generation = readGeneration(accountId);
    const assertCurrent = () => {
      if (generation === null || readGeneration(accountId) !== generation) throw new SpaceAccessError('Account changed.');
    };
    assertCurrent();
    const { data, error } = await client.auth.getSession();
    assertCurrent();
    if (error) {
      if (error.status === 401 || error.status === 403 || error.name === 'AuthSessionMissingError') {
        throw new SpaceAccessError('Sign in to view spaces.');
      }
      throw new SpaceReadError(error.code ?? 'session_unavailable');
    }
    if (data.session?.user.id !== accountId || !data.session.access_token) throw new SpaceAccessError('Account changed.');
    const tables = queries(accountId, `Bearer ${data.session.access_token}`, generation, assertCurrent);
    const initial = await tables.activeMemberships(scope);
    if (!initial.length) throw new SpaceAccessError('Space access could not be verified.');
    const spaces = await tables.spaces(initial.map((row) => row.space_id));
    if (spaces.length !== initial.length || (scope === null && spaces.filter((space) => space.type === 'personal').length !== 1)) {
      throw new SpaceAccessError('Space access changed.');
    }
    const result = await read(tables, spaces);
    if (!recheck) {
      assertCurrent();
      return result;
    }
    // Checked again after the read: this request must start now, so it never joins
    // one that began before the read finished.
    const latest = await tables.activeMemberships(scope, { fresh: true });
    if (latest.length !== initial.length || initial.some((row, i) =>
      row.space_id !== latest[i]?.space_id || row.role !== latest[i]?.role)) throw new SpaceAccessError('Space access changed.');
    assertCurrent();
    return result;
  }

  function queries(accountId: string, authorization: string, generation: number | null, assertCurrent: () => void) {
    /** `key` names the query exactly (table, columns, filters); reads without one are never shared. */
    async function fetchRows<T>(query: () => PageQuery<T>, from: number, to: number, key?: string, fresh = false) {
      const id = key === undefined ? null : `${generation}|${authorization}|${key}|${from}-${to}`;
      const shared = id !== null && !fresh ? inFlight.get(id) as Promise<T[]> | undefined : undefined;
      if (shared) {
        const rows = await shared;
        assertCurrent();
        return [...rows];
      }
      const request = queueRead(async () => {
        assertCurrent();
        const response = await query().range(from, to);
        assertCurrent();
        if (response.error) {
          if (response.status === 401 || response.status === 403) throw new SpaceAccessError('Space access changed.');
          throw new SpaceReadError(response.error.code);
        }
        if (!response.data) throw new SpaceReadError('missing_data');
        return response.data;
      });
      if (id !== null) {
        inFlight.set(id, request);
        const forget = () => { if (inFlight.get(id) === request) inFlight.delete(id); };
        request.then(forget, forget);
      }
      return request;
    }
    const paged = <T>(name: string, query: () => PageQuery<T>, key: (row: T) => string, fresh = false) =>
      readAllPages((from, to) => fetchRows(query, from, to, name, fresh), key);
    const batched = async <T>(ids: string[], read: (chunk: string[], list: string) => Promise<T[]>) =>
      (await mapWithConcurrency(chunkArray([...new Set(ids)], IN_FILTER_CHUNK_SIZE), CHUNK_CONCURRENCY,
        (chunk) => read(chunk, chunk.join(',')))).flat();
    const expenses = () => client.from('expenses').select(expenseFields).setHeader('Authorization', authorization);
    const settlements = () => client.from('settlements').select(settlementFields).setHeader('Authorization', authorization);

    return {
      activeMemberships(scope: Scope, { fresh = false }: { fresh?: boolean } = {}) {
        return paged(`active:${scope ?? '*'}`, () => {
          const query = client.from('space_members').select(memberFields).setHeader('Authorization', authorization)
            .eq('user_id', accountId).eq('status', 'active');
          return (scope === null ? query : query.eq('space_id', scope)).order('space_id');
        }, memberKey, fresh);
      },
      spaces(ids: string[]) {
        return batched(ids, (chunk, list) => paged(`spaces:${list}`, () => client.from('spaces').select(spaceFields)
          .setHeader('Authorization', authorization).in('id', chunk).order('id'), byId));
      },
      memberships(ids: string[]) {
        return batched(ids, (chunk, list) => paged(`members:${list}`, () => client.from('space_members').select(memberFields)
          .setHeader('Authorization', authorization).in('space_id', chunk).order('space_id').order('user_id'), memberKey));
      },
      profiles(ids: string[]) {
        return batched(ids, (chunk, list) => paged(`profiles:${list}`, () => client.from('profiles').select(profileFields)
          .setHeader('Authorization', authorization).in('id', chunk).order('id'), byId));
      },
      async categories(ids: string[]) {
        const select = () => client.from('categories').select(categoryFields).setHeader('Authorization', authorization);
        const [builtIns, custom] = await Promise.all([
          paged('categories:built-in', () => select().is('space_id', null).order('id'), byId),
          batched(ids, (chunk, list) => paged(`categories:${list}`, () => select().in('space_id', chunk).order('id'), byId)),
        ]);
        return [...builtIns, ...custom];
      },
      spending(ids: string[], ranges: DateRange[]) {
        if (!ids.length || !ranges.length) return Promise.resolve({ expenses: [], splits: [] });
        return (async () => {
          // Ranges can overlap for a custom filter. Read each range and combine by expense ID.
          const rows = new Map<string, SpaceExpense>();
          function expensePage(chunk: string[], list: string, range: DateRange) {
            const start = range.start.toISOString();
            const end = new Date(range.end.getTime() + 1).toISOString();
            return paged(`spending:${start}:${end}:${list}`, () => expenses().in('space_id', chunk)
              .gte('date', start).lt('date', end).order('date').order('id'), byId);
          }
          const found = await Promise.all(ranges.map((range) => batched(ids, (chunk, list) => expensePage(chunk, list, range))));
          for (const expense of found.flat()) rows.set(expense.id, expense);
          const ownSplits = await batched([...rows.keys()], (chunk, list) => paged(`own-splits:${list}`, () =>
            client.from('expense_splits').select(splitFields).setHeader('Authorization', authorization)
              .in('expense_id', chunk).eq('user_id', accountId).order('expense_id').order('user_id'), splitKey));
          return { expenses: [...rows.values()], splits: ownSplits.filter((row) => rows.get(row.expense_id)?.space_id === row.space_id) };
        })();
      },
      ledgerExpenses(ids: string[]) {
        return batched(ids, (chunk, list) => paged(`ledger-expenses:${list}`, () => client.from('expenses').select('id,space_id,paid_by,amount')
          .setHeader('Authorization', authorization).in('space_id', chunk).order('id'), byId));
      },
      ledgerSplits(ids: string[]) {
        return batched(ids, (chunk, list) => paged(`ledger-splits:${list}`, () => client.from('expense_splits').select(splitFields)
          .setHeader('Authorization', authorization).in('space_id', chunk).order('expense_id').order('user_id'), splitKey));
      },
      ledgerSettlements(ids: string[]) {
        return batched(ids, (chunk, list) => paged(`ledger-settlements:${list}`, () => client.from('settlements').select('id,space_id,paid_by,paid_to,amount')
          .setHeader('Authorization', authorization).in('space_id', chunk).order('id'), byId));
      },
      savings(range?: DateRange) {
        const window = range ? `${range.start.toISOString()}:${range.end.toISOString()}` : 'all';
        return paged(`savings:${window}`, () => {
          const query = client.from('savings').select(savingFields).setHeader('Authorization', authorization).eq('user_id', accountId);
          return (range ? query.gte('date', range.start.toISOString()).lt('date', new Date(range.end.getTime() + 1).toISOString())
            : query).order('date', { ascending: false }).order('id');
        }, byId);
      },
      async hasSavings() {
        const rows = await fetchRows(() => client.from('savings').select('id').setHeader('Authorization', authorization)
          .eq('user_id', accountId).order('id'), 0, 0);
        return rows.length > 0;
      },
      budgets() {
        return paged('budgets', () => client.from('budgets').select(budgetFields).setHeader('Authorization', authorization)
          .eq('user_id', accountId).order('category_id').order('id'), byId);
      },
      async history(ids: string[], filters: SpaceHistoryFilters, cursor: HistoryCursor) {
        const authorized = new Set(ids);
        const text = filters.search.trim().toLowerCase();
        const firstWord = text.split(/\s/)[0];
        // Use a literal first word as a server prefilter where possible. The
        // final match still uses the combined display text and supports punctuation.
        const prefilter = /^[a-z0-9]{1,48}$/.test(firstWord) ? firstWord : null;
        const expenseQuery = () => {
          let query = expenses();
          // For very large portfolios, RLS already restricts the all-spaces query.
          if (ids.length <= IN_FILTER_CHUNK_SIZE) query = query.in('space_id', ids);
          if (filters.categoryId) query = query.eq('category_id', filters.categoryId);
          if (filters.payerId) query = query.eq('paid_by', filters.payerId);
          if (filters.min.trim()) query = query.gte('amount', Number(filters.min));
          if (filters.max.trim()) query = query.lte('amount', Number(filters.max));
          if (prefilter) query = query.or(`title.ilike.%${prefilter}%,notes.ilike.%${prefilter}%`);
          return query.order('date', { ascending: false }).order('id', { ascending: false });
        };
        const settlementQuery = () => {
          let query = settlements();
          if (ids.length <= IN_FILTER_CHUNK_SIZE) query = query.in('space_id', ids);
          if (filters.payerId) query = query.eq('paid_by', filters.payerId);
          if (filters.min.trim()) query = query.gte('amount', Number(filters.min));
          if (filters.max.trim()) query = query.lte('amount', Number(filters.max));
          if (prefilter && !'settlement'.includes(prefilter)) query = query.ilike('note', `%${prefilter}%`);
          return query.order('date', { ascending: false }).order('id', { ascending: false });
        };
        async function scan<T extends { space_id: string }>(
          query: () => PageQuery<T>, start: number, candidate: (row: T) => SpaceTransaction, content: (row: T) => string,
        ) {
          const hits: { transaction: SpaceTransaction; offset: number }[] = [];
          let offset = start;
          for (let page = 0; page < 1000; page++) {
            const rows = await fetchRows(query, offset, offset + historyPageSize);
            for (const row of rows) {
              offset += 1;
              if (authorized.has(row.space_id) && (!text || content(row).toLowerCase().includes(text))) {
                hits.push({ transaction: candidate(row), offset });
                if (hits.length > historyPageSize) break;
              }
            }
            if (rows.length < historyPageSize + 1 || hits.length > historyPageSize) return hits;
          }
          throw new SpaceReadError('history_scan_limit');
        }
        if ([filters.min, filters.max].some((value) => value.trim() && !Number.isFinite(Number(value)))) {
          return { rows: [], next: null };
        }
        const [expenseRows, settlementRows] = await Promise.all([
          scan(expenseQuery, cursor.expenses, (row) => ({ kind: 'expense', row }), (row) => `${row.title} ${row.notes ?? ''}`),
          filters.categoryId ? [] : scan(settlementQuery, cursor.settlements,
            (row) => ({ kind: 'settlement', row }), (row) => `Settlement ${row.note ?? ''}`),
        ]);
        const ordered = [...expenseRows, ...settlementRows].sort((a, b) => compareHistory(a.transaction, b.transaction));
        const next = { ...cursor };
        const rows = ordered.slice(0, historyPageSize).map(({ transaction, offset }) => {
          next[transaction.kind === 'expense' ? 'expenses' : 'settlements'] = offset;
          return transaction;
        });
        return { rows, next: ordered.length > historyPageSize ? next : null };
      },
    };
  }

  return { withAccess };
}
