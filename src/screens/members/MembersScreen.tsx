import React, { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { Avatar } from '../../components/Avatar';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Modal } from '../../components/Modal';
import { SpaceInvitations } from '../../components/invite/SpaceInvitations';
import { InvitationError, invitationErrorMessage } from '../../services/invitations';
import { memberName, memberPermissions } from '../../services/memberPermissions';
import type { Membership } from '../../services/spaces';
import { useSpaces } from '../spaces/SpaceWorkspace';
import { LeaveSpaceButton } from './LeaveSpaceButton';

const roles: Record<Membership['role'], string> = { member: 'Member', admin: 'Admin', owner: 'Owner' };
const statuses: Record<Membership['status'], string> = { active: 'Active', left: 'Left', removed: 'Removed' };

export function MembersScreen({ spaceId, onClose, onLeft }: { spaceId: string; onClose(): void; onLeft(): void }) {
  const { accountId, index, view, memberAdapter, canWrite, isCurrentAccount, isCurrentSnapshot, mutate, refreshAccess } = useSpaces();
  const [error, setError] = useState('');
  const space = index?.spaces.get(spaceId);
  if (!index || !space || !memberAdapter) return null;
  const members = index.members.get(spaceId) ?? [];
  const permissions = memberPermissions(space, members, accountId);
  if (!permissions.canRead) return null;

  function apply(action: () => Promise<void>) {
    setError('');
    void mutate(action).catch(async (error: unknown) => {
      setError(invitationErrorMessage(error));
      if (!(error instanceof InvitationError) || ['unavailable', 'not_member', 'forbidden_role'].includes(error.code)) await refreshAccess();
    });
  }

  return <Modal visible title="Members" onClose={onClose}>
    <Text className="text-slate-600 text-xs mb-3">{space.name}</Text>
    {error && <Text accessibilityRole="alert" className="text-brand-rose mb-3">{error}</Text>}
    {members.map((member) => {
      const profile = index.profiles.get(member.user_id);
      const name = member.user_id === accountId ? 'You' : memberName(profile, member.status);
      const manageRole = !profile?.deleted_at && permissions.canChangeRole(member);
      const manageRemoval = !profile?.deleted_at && permissions.canRemove(member);
      const nextRole = member.role === 'admin' ? 'member' : 'admin';
      return <Card key={member.user_id} variant="outline" className="mb-2 p-4">
        <View className="flex-row items-center gap-3">
          <Avatar name={name} emoji={profile?.deleted_at ? undefined : profile?.avatar ?? undefined} size="sm" />
          <View className="flex-1">
            <Text className="text-slate-800 font-bold">{name}</Text>
            <Text className="text-slate-500 text-xs">{roles[member.role]} · {statuses[member.status]}</Text>
          </View>
        </View>
        {(manageRole || manageRemoval) && <View className="flex-row flex-wrap gap-2 mt-3">
          {manageRole && <>
            <Button title={`Make ${nextRole}`} size="sm" variant="outline" disabled={!canWrite} onPress={() =>
              Alert.alert('Change member role?', `${name} will become a ${nextRole}.`, [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Change role', onPress: () => apply(() => memberAdapter.changeRole(accountId, {
                  p_space_id: spaceId, p_user_id: member.user_id, p_role: nextRole,
                })) },
              ])} />
            <Button title="Transfer ownership" size="sm" variant="outline" disabled={!canWrite} onPress={() =>
              Alert.alert('Transfer ownership?', `${name} will become the owner. You will become an admin.`, [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Transfer', onPress: () => apply(() => memberAdapter.changeRole(accountId, {
                  p_space_id: spaceId, p_user_id: member.user_id, p_role: 'owner',
                })) },
              ])} />
          </>}
          {manageRemoval && <Button title="Remove member" size="sm" variant="outline" disabled={!canWrite} onPress={() =>
            Alert.alert('Remove member?', `${name} will lose access to this space. Existing activity remains in the space.`, [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Remove', style: 'destructive', onPress: () => apply(() => memberAdapter.removeMember(accountId, {
                p_space_id: spaceId, p_user_id: member.user_id,
              })) },
            ])} />}
        </View>}
      </Card>;
    })}
    <LeaveSpaceButton space={space} {...permissions} onLeft={onLeft} onError={setError} />
    {(permissions.role === 'owner' || permissions.role === 'admin') && <SpaceInvitations key={JSON.stringify([accountId, spaceId, permissions.role])}
      accountId={accountId} spaceId={spaceId} role={permissions.role} adapter={memberAdapter}
      workspaceRevision={view.kind === 'content' ? view.data.revision : null}
      canInvite={permissions.canInvite} canInviteAdmin={permissions.canInviteAdmin} enabled={canWrite}
      isCurrentAccount={isCurrentAccount} isCurrentSnapshot={isCurrentSnapshot} onAccessChanged={refreshAccess} />}
  </Modal>;
}
