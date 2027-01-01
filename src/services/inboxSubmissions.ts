import { FinancialMutationError, type FinancialMutations, type InboxExpenseRequest } from './financialMutations';
import type { ExpenseFields } from './financialInputs';
import { InboxClaimError, InboxService } from './inbox';
import type { InboxItem } from './inboxParse';
import type { SessionStorage } from './secureSessionStorage';
import { SpaceAccessError } from './spaces';

type Receipt = Omit<InboxExpenseRequest, 'fields'> & { itemId: string; state: 'added' | 'ignored' | 'rejected' };
type Submission = Receipt | (InboxExpenseRequest & { itemId: string; state: 'staged' });
type Confirmation = { spaceId: string; fields: ExpenseFields };

const encoding = (id: string) => Array.from(id, (char) => char.codePointAt(0)!.toString(16).padStart(6, '0')).join('');
/** Secure-storage key of one Inbox submission record (also used by account deletion). */
export const inboxSubmissionKey = (accountId: string, id: string) => `inbox.submission.v1.${accountId}.${encoding(id)}`;
const correctable = new Set(['MM010', 'MM011', 'MM012', 'MM013', 'MM014', 'MM040']);
const rejectedBeforeLookup = new Set(['MM001', 'MM002', 'MM003', 'MM004', 'MM005']);
const storageError = () => new InboxClaimError('unavailable');

export function createInboxSubmissions(
  writer: Pick<FinancialMutations, 'sendInboxExpense'>,
  storage: SessionStorage,
  generation: (accountId: string) => number | null,
  uuid: () => string,
) {
  async function save(accountId: string, id: string, input?: Confirmation) {
    const epoch = generation(accountId);
    const checkAccount = () => {
      if (epoch === null || generation(accountId) !== epoch) throw new SpaceAccessError('Account changed.');
    };
    checkAccount();
    // Existing notification fingerprints remain the queue identity. Encode the
    // full ID so older imported IDs can also key secure storage without collisions.
    const key = inboxSubmissionKey(accountId, id);

    async function read(item: InboxItem): Promise<Submission | null> {
      try {
        const json = await storage.getItem(key);
        const record: Submission | null = json === null ? null : JSON.parse(json);
        if ((!record && item.submission) || (record && (record.accountId !== accountId ||
          record.itemId !== id || (item.expenseRequestId && record.requestId !== item.expenseRequestId)))) {
          throw storageError();
        }
        return record;
      } catch { throw storageError(); }
    }

    async function persist(record: Submission) {
      checkAccount();
      try { await storage.setItem(key, JSON.stringify(record)); }
      catch { throw storageError(); }
      checkAccount();
    }

    let alreadyStaged = false;
    const claim = await InboxService.claimExpense(accountId, id, async (item) => {
      const existing = await read(item);
      checkAccount();
      if (existing && existing.state !== 'rejected') {
        alreadyStaged = true;
        return existing;
      }
      if (existing?.state === 'rejected' && item.submission) return existing;
      if (!input) throw new InboxClaimError('missing');
      const draft: Submission = {
        state: 'staged', itemId: id, accountId, spaceId: input.spaceId,
        requestId: existing?.requestId ?? item.expenseRequestId ?? uuid(), fields: input.fields,
      };
      await persist(draft);
      return draft;
    });
    const record = claim.saved;
    function checkClaim() {
      checkAccount();
      claim.check();
    }

    async function finish(status: 'added' | 'ignored' | 'pending') {
      checkClaim();
      try { await claim.finish(status); }
      catch {
        checkClaim();
        throw storageError();
      }
      checkClaim();
      // The queue status is durable now. A leftover receipt contains no expense
      // fields and remains safe if cleanup is interrupted.
      await storage.removeItem(key).catch(() => {});
      checkClaim();
    }

    async function receipt(state: Receipt['state']) {
      checkClaim();
      await persist({ state, accountId, itemId: id, requestId: record.requestId, spaceId: record.spaceId });
    }

    try {
      checkClaim();
      if (input && alreadyStaged) throw new FinancialMutationError('pending',
        'This payment already has a saved submission. Retry it in the original space.');
      if (record.state === 'rejected') {
        await finish('pending');
        throw new FinancialMutationError('MM040');
      }
      if (record.state === 'staged') {
        try {
          await writer.sendInboxExpense(record, checkClaim);
        } catch (error) {
          checkClaim();
          if (error instanceof FinancialMutationError) {
            // MM016 follows the server's request-key check. Retire the item
            // without issuing another create or claiming an expense still exists.
            if (error.code === 'MM016') {
              await receipt('ignored');
              await finish('ignored');
              return 'deleted';
            }
            // Access checks precede idempotency lookup. Only the first send
            // can safely unlock on an access rejection.
            if (correctable.has(error.code) || (!alreadyStaged && rejectedBeforeLookup.has(error.code))) {
              await receipt('rejected');
              await finish('pending');
            }
          }
          throw error;
        }
        await receipt('added');
        await finish('added');
        return 'added';
      }
      await finish(record.state);
      return record.state === 'added' ? 'added' : 'deleted';
    } finally {
      claim.release();
    }
  }

  return {
    confirm(accountId: string, itemId: string, confirmation: Confirmation) {
      return save(accountId, itemId, structuredConfirmation(confirmation));
    },
    retry(accountId: string, itemId: string) { return save(accountId, itemId); },
  };
}

function structuredConfirmation({ spaceId, fields }: Confirmation): Confirmation {
  return { spaceId, fields: { ...fields, p_splits: fields.p_splits.map((split) => ({ ...split })) } };
}

export type InboxSubmissions = ReturnType<typeof createInboxSubmissions>;
