import React, { useState } from 'react';
import { Alert, View } from 'react-native';
import { ChevronDown, ChevronUp } from 'lucide-react-native';
import { Avatar } from '../../components/Avatar';
import { Button } from '../../components/Button';
import { Modal } from '../../components/Modal';
import { Icon } from '../../components/ui/Icon';
import { ListRow } from '../../components/ui/ListRow';
import { Text } from '../../components/ui/Text';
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
  const [openId, setOpenId] = useState<string | null>(null);
  const space = index?.spaces.get(spaceId);
  if (!index || !space || !memberAdapter) return null;
  const members = [...index.members.get(spaceId) ?? []].sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active'));
  const permissions = memberPermissions(space, members, accountId);
  if (!permissions.canRead) return null;

  function apply(action: () => Promise<void>) {
    setError('');
    void mutate(action).catch(async (error: unknown) => {
      setError(invitationErrorMessage(error));
      if (!(error instanceof InvitationError) || ['unavailable', 'not_member', 'forbidden_role'].includes(error.code)) await refreshAccess();
    });
  }

  return <Modal visible title={`Members of ${space.name}`} onClose={onClose}>
    {error !== '' && <Text variant="label" tone="owe" accessibilityRole="alert" className="bg-owe-soft rounded-control p-3 mb-3">{error}</Text>}
    <View className="rounded-card bg-surface border border-line overflow-hidden mb-4">{members.map((member, position) => {
      const profile = index.profiles.get(member.user_id);
      const name = member.user_id === accountId ? 'You' : memberName(profile, member.status);
      const manageRole = !profile?.deleted_at && permissions.canChangeRole(member);
      const manageRemoval = !profile?.deleted_at && permissions.canRemove(member);
      const nextRole = member.role === 'admin' ? 'member' : 'admin';
      const manageable = manageRole || manageRemoval;
      const open = manageable && openId === member.user_id;
      return <View key={member.user_id}>
        <ListRow divider={position > 0} title={name} subtitle={member.status === 'active' ? roles[member.role] : statuses[member.status]}
          leading={<Avatar name={name} emoji={profile?.deleted_at ? undefined : profile?.avatar ?? undefined} size="sm" />}
          accessibilityLabel={`${name}, ${member.status === 'active' ? roles[member.role] : statuses[member.status]}${manageable ? open ? '. Hide options' : '. Show options' : ''}`}
          trailing={manageable ? <Icon icon={open ? ChevronUp : ChevronDown} size={20} color="muted" /> : undefined}
          onPress={manageable ? () => setOpenId(open ? null : member.user_id) : undefined} />
        {open && <View className="flex-row flex-wrap gap-2 px-4 pb-4">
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
      </View>;
    })}</View>
    {(permissions.role === 'owner' || permissions.role === 'admin') && <SpaceInvitations key={JSON.stringify([accountId, spaceId, permissions.role])}
      accountId={accountId} spaceId={spaceId} role={permissions.role} adapter={memberAdapter}
      workspaceRevision={view.kind === 'content' ? view.data.revision : null}
      canInvite={permissions.canInvite} canInviteAdmin={permissions.canInviteAdmin} enabled={canWrite}
      isCurrentAccount={isCurrentAccount} isCurrentSnapshot={isCurrentSnapshot} onAccessChanged={refreshAccess} />}
    <LeaveSpaceButton space={space} {...permissions} onLeft={onLeft} onError={setError} />
  </Modal>;
}
