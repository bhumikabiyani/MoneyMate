import type { Membership, Space, SpaceProfile } from './spaces';
import { spacePermissions } from './spaces';

export function memberPermissions(space: Space, members: Membership[], accountId: string) {
  const shared = space.type === 'shared';
  const permissions = spacePermissions(space, members, accountId);
  const owner = shared && permissions.role === 'owner';
  const admin = shared && permissions.role === 'admin';
  return {
    ...permissions,
    canRead: shared && !!permissions.role,
    canListInvites: owner || admin,
    canInvite: (owner || admin) && !space.is_archived,
    canInviteAdmin: owner && !space.is_archived,
    canChangeRole: (target: Membership) => owner && target.space_id === space.id &&
      target.status === 'active' && target.user_id !== accountId && target.role !== 'owner',
    canRemove: (target: Membership) => target.space_id === space.id &&
      target.status === 'active' && target.user_id !== accountId && target.role !== 'owner' &&
      (owner || (admin && target.role === 'member')),
  };
}

export function memberName(profile: SpaceProfile | undefined, status: Membership['status']): string {
  if (profile?.deleted_at) return 'Deleted user';
  return profile?.display_name?.trim() || (status === 'active' ? 'Member' : 'Former member');
}
