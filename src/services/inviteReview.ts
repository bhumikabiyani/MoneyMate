import {
  InvitationError, invitationErrorMessage, type AcceptedInvite, type InvitationAdapter, type InviteCredential, type InvitePreview,
} from './invitations';

type ReviewState =
  | { status: 'idle' | 'loading' }
  | { status: 'error'; message: string; retryable: boolean }
  | { status: 'review'; preview: InvitePreview; accepting: boolean; uncertain: boolean; message?: string }
  | { status: 'joined'; receipt: AcceptedInvite };

export function createInviteReview({ accountId, credential, adapter, canContinue }: {
  accountId: string; credential: InviteCredential;
  adapter: Pick<InvitationAdapter, 'previewInvite' | 'acceptInvite'>; canContinue(): boolean;
}) {
  let state: ReviewState = { status: 'idle' };
  let version = 0;
  const listeners = new Set<() => void>();
  const current = (ticket: number) => ticket === version && canContinue();

  function publish(next: ReviewState) {
    state = next;
    for (const listener of listeners) listener();
  }

  return {
    snapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    cancel() {
      version += 1;
      publish({ status: 'idle' });
    },
    async preview() {
      if (!canContinue() || (state.status !== 'idle' && (state.status !== 'error' || !state.retryable))) return;
      const ticket = ++version;
      publish({ status: 'loading' });
      try {
        const preview = await adapter.previewInvite(accountId, credential);
        if (current(ticket)) publish({ status: 'review', preview, accepting: false, uncertain: false });
      } catch (error) {
        if (!current(ticket)) return;
        publish({ status: 'error', message: invitationErrorMessage(error),
          retryable: !(error instanceof InvitationError) || error.code === 'unavailable' || error.code === 'rate_limited' });
      }
    },
    async accept(): Promise<AcceptedInvite | null | undefined> {
      if (!canContinue() || state.status !== 'review' || state.accepting) return;
      const ticket = ++version;
      const review = state;
      publish({ ...review, accepting: true });
      try {
        const receipt = await adapter.acceptInvite(accountId, credential);
        if (!current(ticket)) return null;
        publish({ status: 'joined', receipt });
        return receipt;
      } catch (error) {
        if (!current(ticket)) return null;
        const code = error instanceof InvitationError ? error.code : 'unavailable';
        if (code === 'unavailable') {
          publish({ ...review, accepting: false, uncertain: true,
            message: 'We could not confirm whether you joined. Check your spaces or try joining again.' });
        } else if (review.uncertain && (code === 'invitation_used' || code === 'already_member')) {
          publish({ status: 'error', retryable: false,
            message: 'The invitation can no longer be accepted. Check your spaces to see whether you joined.' });
        } else if (code === 'rate_limited') {
          publish({ ...review, accepting: false, message: invitationErrorMessage(error) });
        } else publish({ status: 'error', retryable: false, message: invitationErrorMessage(error) });
        return null;
      }
    },
  };
}
