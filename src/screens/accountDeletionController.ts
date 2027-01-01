/**
 * Framework-free logic for "Delete account" in the Account screen (#15):
 * explicit confirmation, cancel, one request at a time, and messages. The
 * screen renders this state and forwards taps. Unit-tested in Node.
 */
import type { DeletionFailure, DeletionNotice, DeletionResult } from '../services/accountDeletion';

/** What the confirmation explains (API contract §7). */
export const DELETE_ACCOUNT_POINTS = [
  'Your profile, personal space, savings, budgets and devices are deleted.',
  'Expenses, splits and settlements you shared with others stay, shown as “Deleted user”, so their balances don’t change.',
  'Shared spaces you own pass to another active member, or are archived if nobody else is left.',
  'This can’t be undone. Signing in again later creates a new, empty account.',
] as const;

export function deletionErrorMessage(reason: DeletionFailure): string {
  switch (reason) {
    case 'unavailable':
      return "We couldn't finish deleting your account. You're still signed in. Please try again.";
    case 'network':
      return "We couldn't confirm the deletion because the connection dropped. You're still signed in. Trying again is safe.";
    case 'uncertain':
      return "We couldn't confirm whether your account was deleted. You're still signed in. Trying again is safe.";
    case 'rejected':
      return "The deletion request wasn't accepted. Please update the app and try again.";
    case 'storage':
      return "Nothing was deleted: this device couldn't save what it needs to finish safely. You're still signed in. Please try again.";
    case 'capture':
      return "Nothing was deleted: notification capture couldn't be stopped. You're still signed in. Please try again.";
    default:
      return "You're not signed in.";
  }
}

/** Shown once on the sign-in screen after a deletion attempt ended the session. */
export function deletionNoticeMessage(notice: DeletionNotice): string {
  return notice === 'deleted'
    ? 'Your MoneyMate account was deleted. Shared history stays with the other members as “Deleted user”.'
    : 'You were signed out because this session is no longer valid. If you asked to delete your account, it may already be deleted.';
}

export type DeleteStep = 'closed' | 'confirm' | 'deleting';
export interface DeleteAccountState {
  step: DeleteStep;
  error: string | null;
  retryable: boolean;
}

export function createDeleteAccountController(deps: {
  deleteAccount(): Promise<DeletionResult>;
  onChange?(state: DeleteAccountState): void;
}) {
  let state: DeleteAccountState = { step: 'closed', error: null, retryable: false };
  const set = (patch: Partial<DeleteAccountState>) => {
    state = { ...state, ...patch };
    deps.onChange?.(state);
  };
  return {
    get state() {
      return state;
    },
    open() {
      if (state.step === 'closed') set({ step: 'confirm', error: null, retryable: false });
    },
    /** Ignored while the request is running (its outcome must be seen). */
    cancel() {
      if (state.step !== 'deleting') set({ step: 'closed', error: null, retryable: false });
    },
    /** Sends the deletion once. Resolves true when the account is gone (the screen then unmounts). */
    async confirm(): Promise<boolean> {
      if (state.step !== 'confirm') return false;
      set({ step: 'deleting', error: null });
      let result: DeletionResult;
      try {
        result = await deps.deleteAccount();
      } catch {
        result = { ok: false, reason: 'uncertain', retryable: true };
      }
      if (result.ok) return true; // signed out: the app shows the sign-in screen
      set({ step: 'confirm', error: deletionErrorMessage(result.reason), retryable: result.retryable });
      return false;
    },
  };
}

export type DeleteAccountController = ReturnType<typeof createDeleteAccountController>;
