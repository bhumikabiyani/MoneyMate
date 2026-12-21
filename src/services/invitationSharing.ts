import type { CreatedInvite, InviteRole, PendingInvite } from './invitations';
import { parseDeepLink } from '../navigation/deepLinks';
import { INVITE_LINK_HOST, shareableInviteLink } from '../navigation/inviteLinks';

export type ShareableInvitation = { invitation: CreatedInvite; role: InviteRole; verifyFrom: number };
export type PendingInvitationRead = { sequence: number; rows: PendingInvite[] };

export function invitationShareStatus(created: ShareableInvitation, read: PendingInvitationRead | null) {
  if (!read || read.sequence < created.verifyFrom) return 'unverified';
  return read.rows.some((invite) => invite.id === created.invitation.invitation_id &&
    invite.invited_role === created.role) ? 'pending' : 'missing';
}

export async function sharePendingInvitation(
  created: ShareableInvitation,
  dependencies: {
    isAuthorized(): boolean;
    verifyPending(): Promise<PendingInvitationRead | null>;
    share(message: string): Promise<unknown>;
  },
  inviteHost: string | null = INVITE_LINK_HOST,
) {
  if (!dependencies.isAuthorized()) return;
  const pending = await dependencies.verifyPending();
  if (!dependencies.isAuthorized()) return;
  const status = invitationShareStatus(created, pending);
  if (status !== 'pending') return status;
  if (Date.parse(created.invitation.expires_at) <= Date.now()) return 'expired';

  const { link, code } = created.invitation;
  // Chat apps only make https links tappable (#44).
  const target = parseDeepLink(link, inviteHost);
  const shared = shareableInviteLink(link, target?.type === 'invite' ? target.token : null, inviteHost);
  await dependencies.share(`Join my MoneyMate space!\n\n${shared}\n\nInvitation code: ${code}`);
}
