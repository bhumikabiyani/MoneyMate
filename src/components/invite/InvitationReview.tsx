import React, { useEffect, useMemo, useSyncExternalStore } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { createInviteReview } from '../../services/inviteReview';
import type { AcceptedInvite, InvitationAdapter } from '../../services/invitations';
import type { PendingInviteIntent } from '../../navigation/inviteIntent';
import { spaceKindLabels } from '../../services/spaces';
import { Avatar } from '../Avatar';
import { Button } from '../Button';
import { Modal } from '../Modal';

export function InvitationReview({ accountId, intent, adapter, canContinue, onClose, onResult }: {
  accountId: string; intent: PendingInviteIntent; adapter: InvitationAdapter;
  canContinue(): boolean; onClose(): void; onResult(receipt: AcceptedInvite | null): void;
}) {
  const flow = useMemo(() => createInviteReview({ accountId, credential: intent.credential, adapter, canContinue }),
    [accountId, intent, adapter, canContinue]);
  const state = useSyncExternalStore(flow.subscribe, flow.snapshot);
  useEffect(() => {
    void flow.preview();
    return () => flow.cancel();
  }, [flow]);

  const busy = state.status === 'review' && state.accepting;

  return <Modal visible title="Review invitation" onClose={() => { if (!busy) onClose(); }}>
    {(state.status === 'idle' || state.status === 'loading') && <ActivityIndicator accessibilityLabel="Loading invitation" />}
    {state.status === 'error' && <>
      <Text accessibilityRole="alert" className="text-slate-700 mb-4">{state.message}</Text>
      <Button title={state.retryable ? 'Retry preview' : 'Back to spaces'} onPress={state.retryable ? () => void flow.preview() : onClose} />
    </>}
    {state.status === 'review' && <>
      <Text className="text-slate-800 text-xl font-bold">{state.preview.space_name}</Text>
      <Text className="text-slate-600 mb-3">{state.preview.space_kind === null ? 'Shared space' : spaceKindLabels[state.preview.space_kind]} · {state.preview.member_count}
        {' '}{state.preview.member_count === 1 ? 'member' : 'members'}</Text>
      <View className="flex-row items-center gap-3 mb-3">
        <Avatar name={state.preview.invited_by.display_name ?? 'Member'} emoji={state.preview.invited_by.avatar ?? undefined} size="sm" />
        <Text className="text-slate-700 flex-1">Invited by {state.preview.invited_by.display_name || 'a space member'}</Text>
      </View>
      <Text className="text-slate-700 mb-1">Join as {state.preview.role === 'admin' ? 'an admin' : 'a member'}.</Text>
      <Text className="text-slate-500 text-xs mb-4">Expires {new Date(state.preview.expires_at).toLocaleString()}</Text>
      {state.message && <Text accessibilityRole="alert" className="text-slate-700 mb-4">{state.message}</Text>}
      <Button title={state.uncertain ? 'Try joining again' : 'Accept invitation'} loading={busy} disabled={busy}
        onPress={() => void flow.accept().then((receipt) => { if (receipt !== undefined && canContinue()) onResult(receipt); })} />
    </>}
    {state.status === 'joined' && <Button title="Back to spaces" onPress={onClose} />}
  </Modal>;
}
