import React, { useEffect, useMemo, useSyncExternalStore } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { createInviteReview } from '../../services/inviteReview';
import type { AcceptedInvite, InvitationAdapter } from '../../services/invitations';
import type { PendingInviteIntent } from '../../navigation/inviteIntent';
import { spaceKindLabels } from '../../services/spaces';
import { Avatar } from '../Avatar';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { Text } from '../ui/Text';
import { useTheme } from '../../theme/ThemeProvider';

export function InvitationReview({ accountId, intent, adapter, canContinue, onClose, onResult }: {
  accountId: string; intent: PendingInviteIntent; adapter: InvitationAdapter;
  canContinue(): boolean; onClose(): void; onResult(receipt: AcceptedInvite | null): void;
}) {
  const { colors } = useTheme();
  const flow = useMemo(() => createInviteReview({ accountId, credential: intent.credential, adapter, canContinue }),
    [accountId, intent, adapter, canContinue]);
  const state = useSyncExternalStore(flow.subscribe, flow.snapshot);
  useEffect(() => {
    void flow.preview();
    return () => flow.cancel();
  }, [flow]);

  const busy = state.status === 'review' && state.accepting;

  return <Modal visible title="You’re invited" onClose={() => { if (!busy) onClose(); }}>
    {(state.status === 'idle' || state.status === 'loading') && <ActivityIndicator color={colors.primary} className="py-8" accessibilityLabel="Loading invitation" />}
    {state.status === 'error' && <>
      <Text accessibilityRole="alert" className="mb-4">{state.message}</Text>
      <Button title={state.retryable ? 'Retry preview' : 'Back to spaces'} onPress={state.retryable ? () => void flow.preview() : onClose} />
    </>}
    {state.status === 'review' && <>
      <View className="rounded-card bg-primary-soft p-5 mb-4">
        <Text variant="title">{state.preview.space_name}</Text>
        <Text variant="label" tone="muted" className="mt-0.5">{state.preview.space_kind === null ? 'Shared space' : spaceKindLabels[state.preview.space_kind]} · {state.preview.member_count}
          {' '}{state.preview.member_count === 1 ? 'member' : 'members'}</Text>
      </View>
      <View className="flex-row items-center mb-4">
        <Avatar name={state.preview.invited_by.display_name ?? 'Member'} emoji={state.preview.invited_by.avatar ?? undefined} size="sm" />
        <View className="flex-1 ml-3">
          <Text variant="bodyStrong">{state.preview.invited_by.display_name || 'A space member'} invited you</Text>
          <Text variant="caption" tone="muted">Join as {state.preview.role === 'admin' ? 'an admin' : 'a member'} · Expires {new Date(state.preview.expires_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</Text>
        </View>
      </View>
      {state.message && <Text variant="label" accessibilityRole="alert" className="bg-raised rounded-control p-3 mb-4">{state.message}</Text>}
      <Button title={state.uncertain ? 'Try joining again' : 'Accept invitation'} size="lg" loading={busy} disabled={busy}
        onPress={() => void flow.accept().then((receipt) => { if (receipt !== undefined && canContinue()) onResult(receipt); })} />
    </>}
    {state.status === 'joined' && <Button title="Back to spaces" onPress={onClose} />}
  </Modal>;
}
