import React from 'react';
import { Alert } from 'react-native';
import { Button } from '../../components/Button';
import { Text } from '../../components/ui/Text';
import { InvitationError, invitationErrorMessage } from '../../services/invitations';
import type { Space } from '../../services/spaces';
import { useSpaces } from '../spaces/SpaceWorkspace';

export function LeaveSpaceButton({ space, canLeave, soleOwner, ownerMustTransfer, onLeft, onError }: {
  space: Space; canLeave: boolean; soleOwner: boolean; ownerMustTransfer: boolean; onLeft(): void; onError(message: string): void;
}) {
  const { accountId, adapter, canWrite, mutate, refreshAccess } = useSpaces();
  if (ownerMustTransfer) return <Text variant="caption" tone="muted" className="mb-3">Transfer ownership before leaving this space.</Text>;
  if (!canLeave || space.type !== 'shared') return null;

  async function leave() {
    onError('');
    try {
      await mutate(async () => {
        await adapter.leave(accountId, { p_space_id: space.id });
        onLeft();
      }, { membershipChanged: true });
    } catch (error) {
      if (!(error instanceof InvitationError) || error.code === 'unavailable' || error.code === 'not_member') {
        await refreshAccess();
        onError('Could not confirm whether you left. Check your spaces before trying again.');
      } else onError(invitationErrorMessage(error));
    }
  }

  return <Button title="Leave space" variant="outline" className="mb-3" disabled={!canWrite}
    onPress={() => Alert.alert('Leave this space?', soleOwner
      ? 'You are the only active member. Leaving archives this space and permanently removes your access. You will not be able to restore it.'
      : 'You will lose access to this space and its activity.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => void leave() },
    ])} />;
}
