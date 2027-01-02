import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, TablesInsert } from '../types/database';
import type { CreatedPush } from './pushDelivery';
import type { SessionStorage } from './secureSessionStorage';
import { SpaceAccessError } from './spaces';
import { matchesExpense, parsePaise, splitTotalError, type EditableExpense, type ExpenseFields, type SettlementFields } from './financialInputs';

type DeleteTable = 'expenses' | 'settlements' | 'categories';
type PendingKind = 'expense' | 'settlement' | 'edit';
type Destination = { accountId: string; spaceId: string };
/** Every kind of pending request, and the secure-storage key of one (also used by account deletion). */
export const pendingKinds: readonly PendingKind[] = ['expense', 'settlement', 'edit'];
export const pendingMutationKey = ({ accountId, spaceId }: Destination, kind: PendingKind) =>
  `financial.v1.${accountId}.${spaceId}.${kind}`;
/**
 * Spaces in which this account has ever stored a pending request on this device.
 * Written before the request itself, so account deletion can find every record
 * even after the server no longer lists those spaces (#15).
 */
export const pendingIndexKey = (accountId: string) => `financial.index.v1.${accountId}`;
export function parsePendingIndex(raw: string | null): string[] {
  try {
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}
export type InboxExpenseRequest = Destination & { requestId: string; fields: ExpenseFields };
type Pending = Destination & (
  { kind: 'expense'; requestId: string; fields: ExpenseFields } |
  { kind: 'settlement'; requestId: string; fields: SettlementFields } |
  { kind: 'edit'; expenseId: string; updatedAt: string; fields: ExpenseFields }
);

const terminalCodes = new Set(['MM010', 'MM011', 'MM012', 'MM013', 'MM014', 'MM016', 'MM017', 'MM018', 'MM040', 'edit_conflict', 'edit_removed']);
const messages: Record<string, string> = {
  MM001: 'Sign in again to continue.', MM002: 'You no longer have access to this space.',
  MM003: 'Your role does not allow this change.', MM004: 'This space is unavailable.',
  MM005: 'This space is archived and read-only.', MM010: 'Enter a valid amount.',
  MM011: 'Check the split amounts.', MM012: 'One or more participants are no longer active.',
  MM013: 'Check the selected payer or recipient.', MM014: 'Choose an available category.',
  MM015: 'This expense is no longer available.', MM016: 'This request was already saved and its entry was deleted.',
  MM017: 'The balance changed while you were settling, so nothing was recorded. Check the updated balance and try again.',
  MM040: 'Check the form values and try again.', '23505': 'An entry with this name already exists.',
  '23503': 'This category is in use or is unavailable.', '42501': 'You no longer have permission to make this change.',
  MM018: 'This expense has changed. Review the latest version before editing again.',
  edit_conflict: 'This expense has changed. Review the latest version before editing again.',
  edit_removed: 'This expense was removed. There is no edit left to apply.',
  not_confirmed: 'The deletion could not be confirmed. Check the refreshed list.',
  pending: 'A saved submission is waiting. Retry it before starting another.',
  uncertain: 'The result could not be confirmed. Check the refreshed list before trying again.',
  duplicate: 'This change is already in progress.',
};
export class FinancialMutationError extends Error {
  constructor(readonly code: string, message = messages[code] ?? 'Could not apply the change. Please try again.') {
    super(message);
  }
}

function paymentPaise(amount: number, split = false): bigint {
  try {
    if (typeof amount !== 'number' || Object.is(amount, -0)) throw new Error('Enter a valid amount.');
    return parsePaise(String(amount), split);
  } catch (error) {
    throw new FinancialMutationError(split ? 'MM011' : 'MM010', error instanceof Error ? error.message : undefined);
  }
}

function validateExpenseAmounts(fields: ExpenseFields) {
  const amount = paymentPaise(fields.p_amount);
  const error = splitTotalError(amount, fields.p_splits.map(({ amount_owed }) => paymentPaise(amount_owed, true)));
  if (error) throw new FinancialMutationError('MM011', error);
}

export function createFinancialMutations(
  client: SupabaseClient<Database>,
  generation: (id: string) => number | null,
  storage: SessionStorage,
  uuid: () => string,
  notifyCreated?: (input: CreatedPush) => Promise<void>,
) {
  const inFlight = new Set<string>();
  const keyFor = pendingMutationKey;
  let indexTail: Promise<unknown> = Promise.resolve();

  /** Adds the space to the account's pending index; serialized so concurrent writes are not lost. */
  function trackPending({ accountId, spaceId }: Destination): Promise<void> {
    const run = indexTail.then(async () => {
      const key = pendingIndexKey(accountId);
      const spaces = parsePendingIndex(await storage.getItem(key));
      if (!spaces.includes(spaceId)) await storage.setItem(key, JSON.stringify([...spaces, spaceId]));
    });
    indexTail = run.catch(() => undefined);
    return run;
  }

  async function exclusive<T>(key: string, run: () => Promise<T>) {
    if (inFlight.has(key)) throw new FinancialMutationError('duplicate');
    inFlight.add(key);
    try { return await run(); } finally { inFlight.delete(key); }
  }

  async function journal(destination: Destination, kind: PendingKind): Promise<Pending | null> {
    const raw = await storage.getItem(keyFor(destination, kind));
    if (raw === null) return null;
    const entry: Pending = JSON.parse(raw);
    if (entry.accountId !== destination.accountId || entry.spaceId !== destination.spaceId || entry.kind !== kind) {
      throw new Error('The saved request could not be verified.');
    }
    return entry;
  }

  function account(id: string) {
    const epoch = generation(id);
    const isCurrent = () => epoch !== null && generation(id) === epoch;
    const check = () => {
      if (!isCurrent()) throw new SpaceAccessError('Account changed.');
    };
    check();
    return {
      check,
      async connect() {
        const { data, error } = await client.auth.getSession();
        check();
        if (error) throw new FinancialMutationError('session_unavailable');
        if (data.session?.user.id !== id || !data.session.access_token) throw new SpaceAccessError('Account changed.');
        const authorization = `Bearer ${data.session.access_token}`;

        async function request<T>(query: (signal: AbortSignal) => PromiseLike<{
          data: T | null; error: { code: string } | null; status: number;
        }>): Promise<T | null> {
          check();
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 20_000);
          try {
            const result = await query(controller.signal);
            check();
            if (result.error) {
              if (result.status === 0 || result.status >= 500) throw new FinancialMutationError('uncertain');
              throw new FinancialMutationError(result.error.code);
            }
            return result.data;
          } catch (err) {
            check();
            if (err instanceof FinancialMutationError) throw err;
            throw new FinancialMutationError('uncertain');
          } finally { clearTimeout(timer); }
        }

        return {
          request, authorization,
          notify(spaceId: string, entityId: string, event: CreatedPush['event']) {
            if (!notifyCreated) return;
            void Promise.resolve().then(() => {
              if (isCurrent()) return notifyCreated({ accountId: id, authorization, spaceId, entityId, event, isCurrent });
            }).catch(() => {});
          },
          expense(spaceId: string, expenseId: string) {
            return request((signal) => client.from('expenses')
              .select('id,space_id,created_by,title,amount,category_id,paid_by,date,notes,updated_at,expense_splits(user_id,amount_owed)')
              .setHeader('Authorization', authorization).eq('space_id', spaceId).eq('id', expenseId).abortSignal(signal).maybeSingle().overrideTypes<EditableExpense | null, { merge: false }>());
          },
        };
      },
    };
  }

  async function sendExpense(
    pending: InboxExpenseRequest,
    connection: Awaited<ReturnType<ReturnType<typeof account>['connect']>>,
    source: 'manual' | 'inbox',
  ) {
    const { request, authorization } = connection;
    const row = await request((signal) => client.rpc('create_expense', {
      ...pending.fields, p_space_id: pending.spaceId, p_client_request_id: pending.requestId, p_source: source,
    }).setHeader('Authorization', authorization).abortSignal(signal));
    if (!row?.id || row.space_id !== pending.spaceId || row.client_request_id !== pending.requestId ||
        row.created_by !== pending.accountId || (source === 'inbox' && row.source !== 'inbox')) {
      throw new FinancialMutationError('uncertain');
    }
    connection.notify(row.space_id, row.id, 'expense_created');
  }

  async function submit(destination: Destination, kind: PendingKind, make?: () => Pending) {
    const owner = account(destination.accountId);
    const key = keyFor(destination, kind);
    return exclusive(key, async () => {
      const existing = await journal(destination, kind);
      owner.check();
      if (make && existing) throw new FinancialMutationError('pending');
      const serialized = make ? JSON.stringify(make()) : null;
      const pending: Pending | null = serialized ? JSON.parse(serialized) : existing;
      if (!pending) throw new FinancialMutationError('not_confirmed');
      try {
        if (pending.kind === 'settlement') paymentPaise(pending.fields.p_amount);
        else validateExpenseAmounts(pending.fields);
      } catch (error) {
        if (existing) {
          owner.check();
          await storage.removeItem(key);
        }
        throw error;
      }
      // The connection is checked before recording the request and again before the RPC.
      const connection = await owner.connect();
      const { request, authorization, expense } = connection;
      if (serialized) {
        // Indexed first: a record is never stored where account deletion cannot find it.
        await trackPending(destination);
        await storage.setItem(key, serialized);
      }
      owner.check();
      let reconciledEdit = false;
      try {
        if (pending.kind === 'expense') {
          await sendExpense(pending, connection, 'manual');
        } else if (pending.kind === 'settlement') {
          const row = await request((signal) => client.rpc('create_settlement', {
            ...pending.fields, p_space_id: pending.spaceId, p_client_request_id: pending.requestId,
          }).setHeader('Authorization', authorization).abortSignal(signal));
          if (!row?.id || row.space_id !== pending.spaceId || row.client_request_id !== pending.requestId ||
              row.created_by !== pending.accountId) throw new FinancialMutationError('uncertain');
          connection.notify(row.space_id, row.id, 'settlement_created');
        } else {
          const saved = await expense(pending.spaceId, pending.expenseId);
          if (!saved) {
            const membership = await request<{ user_id: string }>((signal) => client.from('space_members').select('user_id')
              .eq('space_id', pending.spaceId).eq('user_id', pending.accountId).eq('status', 'active')
              .setHeader('Authorization', authorization).abortSignal(signal).maybeSingle());
            // Distinguish a vanished row in a visible space from a revoked membership.
            if (membership?.user_id === pending.accountId) throw new FinancialMutationError('edit_removed');
            throw new FinancialMutationError('MM002');
          }
          if (!matchesExpense(saved, pending.fields)) {
            if (saved.updated_at !== pending.updatedAt) throw new FinancialMutationError('edit_conflict');
            reconciledEdit = true;
            // The server refuses (MM018) if someone saved after this check (#42).
            const row = await request((signal) => client.rpc('update_expense', {
              ...pending.fields, p_expense_id: pending.expenseId, p_expected_updated_at: pending.updatedAt,
            }).setHeader('Authorization', authorization).abortSignal(signal));
            if (row?.id !== pending.expenseId || row.space_id !== pending.spaceId) throw new FinancialMutationError('uncertain');
          }
        }
      } catch (err) {
        // A role rejection only retires an edit after we saw its unchanged baseline.
        // Keep ambiguous creates and edits whose expense could not be reconciled.
        if (err instanceof FinancialMutationError && (terminalCodes.has(err.code) ||
            (reconciledEdit && err.code === 'MM003') ||
            (!existing && ['MM001', 'MM002', 'MM003', 'MM004', 'MM005', 'MM015'].includes(err.code)))) {
          owner.check();
          await storage.removeItem(key);
        }
        if (err instanceof FinancialMutationError && err.code === 'uncertain') {
          throw new FinancialMutationError('uncertain', 'The result could not be confirmed. Retry the saved request to check it safely.');
        }
        throw err;
      }
      owner.check();
      await storage.removeItem(key);
      owner.check();
    });
  }

  return {
    async pending(destination: Destination) {
      const owner = account(destination.accountId);
      const kinds: PendingKind[] = ['expense', 'settlement', 'edit'];
      const entries = await Promise.all(kinds.map((kind) => journal(destination, kind)));
      owner.check();
      const found = kinds.filter((_, i) => entries[i] !== null);
      // Requests saved before the index existed are indexed when found (#15).
      if (found.length) await trackPending(destination).catch(() => undefined);
      return found;
    },
    /**
     * Indexes requests saved by earlier versions (before the pending index) in
     * the given spaces, so account deletion can still find them after the
     * membership ends. Called with the account's current spaces.
     */
    async indexExisting(accountId: string, spaceIds: readonly string[]) {
      for (const spaceId of spaceIds) {
        const destination = { accountId, spaceId };
        const present = await Promise.all(pendingKinds.map((kind) =>
          storage.getItem(keyFor(destination, kind)).then((raw) => raw !== null, () => true)));
        if (present.some(Boolean)) await trackPending(destination).catch(() => undefined);
      }
    },
    /** Called by the Inbox only after its durable claim and secure payload are confirmed. */
    async sendInboxExpense(pending: InboxExpenseRequest, checkClaim: () => void) {
      checkClaim();
      validateExpenseAmounts(pending.fields);
      const connection = await account(pending.accountId).connect();
      checkClaim();
      await sendExpense(pending, connection, 'inbox');
      checkClaim();
    },
    createExpense(destination: Destination, fields: ExpenseFields) {
      return submit(destination, 'expense', () => ({ ...destination, kind: 'expense', fields, requestId: uuid() }));
    },
    createSettlement(destination: Destination, fields: SettlementFields) {
      return submit(destination, 'settlement', () => ({ ...destination, kind: 'settlement', fields, requestId: uuid() }));
    },
    editExpense(destination: Destination, baseline: EditableExpense, fields: ExpenseFields) {
      if (baseline.space_id !== destination.spaceId) throw new SpaceAccessError('Space changed.');
      return submit(destination, 'edit', () => ({ ...destination, kind: 'edit', fields,
        expenseId: baseline.id, updatedAt: baseline.updated_at }));
    },
    retry(destination: Destination, kind: PendingKind) { return submit(destination, kind); },
    async expense(destination: Destination, expenseId: string) {
      const connection = await account(destination.accountId).connect();
      const row = await connection.expense(destination.spaceId, expenseId);
      if (!row) throw new FinancialMutationError('MM015');
      return row;
    },
    remove(destination: Destination, table: DeleteTable, id: string) {
      return exclusive(`${destination.accountId}:${table}:${id}`, async () => {
        const { request, authorization } = await account(destination.accountId).connect();
        const rows = await request((signal) => client.from(table).delete().eq('space_id', destination.spaceId).eq('id', id)
          .select('id').setHeader('Authorization', authorization).abortSignal(signal));
        if (rows?.length !== 1 || rows[0].id !== id) throw new FinancialMutationError('not_confirmed');
      });
    },
    createCategory(destination: Destination, name: string, icon: string) {
      return exclusive(`${destination.accountId}:${destination.spaceId}:category`, async () => {
        const { request, authorization } = await account(destination.accountId).connect();
        const row = await request<{ id: string }>((signal) => client.from('categories').insert({
          name, icon, space_id: destination.spaceId, created_by: destination.accountId,
        }).select('id').setHeader('Authorization', authorization).abortSignal(signal).single());
        if (!row?.id) throw new FinancialMutationError('uncertain');
      });
    },
    saveBudget(accountId: string, categoryId: string, amount: number) {
      return exclusive(`${accountId}:budget`, async () => {
        paymentPaise(amount);
        const { request, authorization } = await account(accountId).connect();
        const row = await request<{ id: string }>((signal) => client.from('budgets').upsert({
          user_id: accountId, category_id: categoryId, monthly_limit: amount,
        }, { onConflict: 'user_id,category_id' }).select('id').setHeader('Authorization', authorization).abortSignal(signal).single());
        if (!row?.id) throw new FinancialMutationError('uncertain');
      });
    },
    removeBudget(accountId: string, id: string) {
      return exclusive(`${accountId}:budget`, async () => {
        const { request, authorization } = await account(accountId).connect();
        const rows = await request((signal) => client.from('budgets').delete().eq('user_id', accountId).eq('id', id)
          .select('id').setHeader('Authorization', authorization).abortSignal(signal));
        if (rows?.length !== 1 || rows[0].id !== id) throw new FinancialMutationError('not_confirmed');
      });
    },
    addSaving(accountId: string, saving: Omit<TablesInsert<'savings'>, 'id' | 'user_id' | 'created_at'>) {
      return exclusive(`${accountId}:saving`, async () => {
        paymentPaise(saving.amount_saved);
        const { request, authorization } = await account(accountId).connect();
        const row = await request<{ id: string }>((signal) => client.from('savings').insert({ ...saving, user_id: accountId })
          .select('id').setHeader('Authorization', authorization).abortSignal(signal).single());
        if (!row?.id) throw new FinancialMutationError('uncertain');
      });
    },
  };
}

export type FinancialMutations = ReturnType<typeof createFinancialMutations>;
