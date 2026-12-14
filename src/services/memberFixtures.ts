import { appLink } from '../navigation/deepLinks';
import { memberPermissions } from './memberPermissions';
import {
  InvitationError, isInviteRole, normalizeInviteCode, validInviteToken,
  type InviteCredential, type InvitePreview, type MemberManagementAdapter, type PendingInvite,
} from './invitations';
import type { SpaceSnapshot } from './spaces';

type FixtureInvitation = PendingInvite & {
  spaceId: string;
  token: string;
  code: string;
  status: 'pending' | 'used' | 'revoked';
};

export function createMemberFixtures(data: SpaceSnapshot, now = Date.now): {
  adapter: MemberManagementAdapter; revokeForSpace(spaceId: string): void;
} {
  const accountId = data.accountId;
  const host = 'sample-invite-host';
  const incomingId = 'sample-invited-space';
  data.spaces.push({ id: incomingId, name: 'Sample holiday', type: 'shared', kind: 'friends', is_archived: false, archived_at: null });
  data.memberships.push({ space_id: incomingId, user_id: host, role: 'owner', status: 'active' });
  data.profiles.push({ id: host, display_name: 'Morgan', avatar: '🌿' });

  const rows: FixtureInvitation[] = ([
    ['JUNN-2345', 'pending', 24, 'J'], ['PAST-2345', 'pending', -1, 'P'],
    ['USED-2345', 'used', 24, 'U'], ['GANE-2345', 'revoked', 24, 'G'],
  ] as const).map(([code, status, hours, token], index) => ({
    id: `sample-incoming-${index}`, code, status, token: token.repeat(43), spaceId: incomingId,
    invited_role: 'member', created_by: host, created_at: new Date(now()).toISOString(),
    expires_at: new Date(now() + hours * 3_600_000).toISOString(),
  }));
  let sequence = 0;

  function requireAccount(requester: string) {
    if (requester !== accountId) throw new InvitationError('not_authenticated');
  }

  function requireSpace(requester: string, id: string) {
    requireAccount(requester);
    const space = data.spaces.find((space) => space.id === id);
    if (!space) throw new InvitationError('not_member');
    const permissions = memberPermissions(space, data.memberships, requester);
    if (!permissions.role) throw new InvitationError('not_member');
    if (space.type !== 'shared') throw new InvitationError('personal_space_restricted');
    return { space, permissions };
  }

  function activeTarget(spaceId: string, userId: string) {
    const member = data.memberships.find((row) => row.space_id === spaceId && row.user_id === userId && row.status === 'active');
    if (!member) throw new InvitationError('member_not_found');
    return member;
  }

  function eligible(invite: FixtureInvitation) {
    const grantor = data.memberships.find((row) => row.space_id === invite.spaceId &&
      row.user_id === invite.created_by && row.status === 'active');
    return grantor?.role === 'owner' || (grantor?.role === 'admin' && invite.invited_role === 'member');
  }

  function redeem(requester: string, credential: InviteCredential) {
    requireAccount(requester);
    const code = credential.code && normalizeInviteCode(credential.code);
    const token = credential.token;
    if ((token !== undefined && (credential.code !== undefined || !validInviteToken(token))) ||
        (token === undefined && !code)) throw new InvitationError('invalid_input');
    const invitation = rows.find((row) => token !== undefined ? row.token === token : row.code === code);
    if (!invitation) throw new InvitationError('invitation_invalid');
    const space = data.spaces.find((space) => space.id === invitation.spaceId)!;
    if (space.is_archived || !space.kind) throw new InvitationError('space_archived');
    if (invitation.status === 'used') throw new InvitationError('invitation_used');
    if (invitation.status === 'revoked' || !eligible(invitation)) throw new InvitationError('invitation_revoked');
    if (Date.parse(invitation.expires_at) <= now()) throw new InvitationError('invitation_expired');
    const membership = data.memberships.find((row) => row.space_id === space.id && row.user_id === requester);
    if (membership) {
      if (membership.status === 'active') throw new InvitationError('already_member');
      // Any invitation already present when the caller left or was removed is stale.
      if (departedInvites.has(invitation.id)) throw new InvitationError('invitation_revoked');
    }
    const profile = data.profiles.find((profile) => profile.id === invitation.created_by);
    const role = invitation.invited_role;
    if (!isInviteRole(role)) throw new InvitationError('invitation_invalid');
    const preview: InvitePreview = {
      space_name: space.name, space_kind: space.kind, role, expires_at: invitation.expires_at,
      invited_by: { display_name: profile?.display_name ?? null, avatar: profile?.avatar ?? null },
      member_count: data.memberships.filter((member) => member.space_id === space.id && member.status === 'active').length,
    };
    return { invitation, membership, preview };
  }

  const departedInvites = new Set<string>();
  return {
    revokeForSpace(spaceId) {
      for (const row of rows) {
        if (row.spaceId === spaceId) {
          departedInvites.add(row.id);
          if (row.status === 'pending' && !eligible(row)) row.status = 'revoked';
        }
      }
    },
    adapter: {
      async changeRole(requester, { p_space_id, p_user_id, p_role }) {
        const { permissions } = requireSpace(requester, p_space_id);
        const target = activeTarget(p_space_id, p_user_id);
        if (!permissions.canChangeRole(target)) throw new InvitationError('forbidden_role');
        if (p_role === 'owner') activeTarget(p_space_id, requester).role = 'admin';
        target.role = p_role;
        for (const row of rows) if (row.spaceId === p_space_id && row.status === 'pending' && !eligible(row)) row.status = 'revoked';
      },
      async removeMember(requester, { p_space_id, p_user_id }) {
        const { permissions } = requireSpace(requester, p_space_id);
        const target = activeTarget(p_space_id, p_user_id);
        if (!permissions.canRemove(target)) throw new InvitationError('forbidden_role');
        target.status = 'removed';
        for (const row of rows) if (row.spaceId === p_space_id && row.status === 'pending' && !eligible(row)) row.status = 'revoked';
      },
      async createInvite(requester, { space_id, role, expires_in_hours = 72 }) {
        const { space, permissions } = requireSpace(requester, space_id);
        if (space.is_archived) throw new InvitationError('space_archived');
        if (!permissions.canInvite || (role === 'admin' && !permissions.canInviteAdmin)) throw new InvitationError('forbidden_role');
        if (!isInviteRole(role) || !Number.isInteger(expires_in_hours) || expires_in_hours < 1 || expires_in_hours > 168) {
          throw new InvitationError('invalid_input');
        }
        const serial = ++sequence;
        const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        const suffix = Array.from({ length: 4 }, (_, position) => alphabet[Math.floor(serial / 32 ** position) % 32]).join('');
        const code = `DEVA-${suffix}`;
        const token = `sample-${serial}`.padEnd(43, 'x');
        const row: FixtureInvitation = {
          id: `sample-created-invite-${serial}`, spaceId: space_id, invited_role: role,
          created_by: requester, created_at: new Date(now()).toISOString(),
          expires_at: new Date(now() + expires_in_hours * 3_600_000).toISOString(), token, code, status: 'pending',
        };
        rows.unshift(row);
        return { invitation_id: row.id, link: appLink(`invite/${token}`), code, expires_at: row.expires_at };
      },
      async listInvites(requester, { p_space_id }) {
        if (!requireSpace(requester, p_space_id).permissions.canListInvites) throw new InvitationError('forbidden_role');
        return rows.filter((row) => row.spaceId === p_space_id && row.status === 'pending' &&
          Date.parse(row.expires_at) > now() && eligible(row))
          .map(({ id, created_at, expires_at, created_by, invited_role }) => ({ id, created_at, expires_at, created_by, invited_role }));
      },
      async revokeInvite(requester, { invitation_id }) {
        requireAccount(requester);
        const row = rows.find((row) => row.id === invitation_id);
        const space = row && data.spaces.find((space) => space.id === row.spaceId);
        if (!row || !space || !memberPermissions(space, data.memberships, requester).canListInvites) {
          throw new InvitationError('invitation_invalid');
        }
        if (row.status === 'used') throw new InvitationError('invitation_used');
        row.status = 'revoked';
      },
      async previewInvite(requester, credential) {
        return redeem(requester, credential).preview;
      },
      async acceptInvite(requester, credential) {
        const { invitation, membership, preview } = redeem(requester, credential);
        if (membership) {
          membership.role = preview.role;
          membership.status = 'active';
        } else data.memberships.push({ space_id: invitation.spaceId, user_id: requester, role: preview.role, status: 'active' });
        invitation.status = 'used';
        return { space_id: invitation.spaceId, role: preview.role };
      },
    },
  };
}
