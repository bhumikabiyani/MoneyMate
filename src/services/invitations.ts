import type { Database } from '../types/database';
import type { SpaceKind } from './spaces';

type Rpc = Database['public']['Functions'];
export type InviteRole = 'member' | 'admin';
export type InviteCredential = { token: string; code?: never } | { code: string; token?: never };
export type InvitePreview = {
  space_name: string;
  space_kind: SpaceKind | null;
  invited_by: { display_name: string | null; avatar: string | null };
  role: InviteRole;
  member_count: number;
  expires_at: string;
};
export type CreatedInvite = { invitation_id: string; link: string; code: string; expires_at: string };
export type AcceptedInvite = { space_id: string; role: InviteRole };
export type PendingInvite = Rpc['list_space_invitations']['Returns'][number];

export type InvitationAdapter = {
  createInvite(accountId: string, args: { space_id: string; role: InviteRole; expires_in_hours?: number }): Promise<CreatedInvite>;
  listInvites(accountId: string, args: Rpc['list_space_invitations']['Args']): Promise<PendingInvite[]>;
  revokeInvite(accountId: string, args: { invitation_id: string }): Promise<void>;
  previewInvite(accountId: string, credential: InviteCredential): Promise<InvitePreview>;
  acceptInvite(accountId: string, credential: InviteCredential): Promise<AcceptedInvite>;
};

export type MemberManagementAdapter = InvitationAdapter & {
  changeRole(accountId: string, args: Rpc['change_role']['Args']): Promise<void>;
  removeMember(accountId: string, args: Rpc['remove_member']['Args']): Promise<void>;
};

const messages = {
  invalid_input: 'Enter a valid invitation code or open a valid invitation link.',
  not_authenticated: 'Sign in again to continue.',
  not_member: 'You no longer have access to this space.',
  forbidden_role: 'Your current role does not allow this action.',
  space_not_found: 'This space is unavailable.',
  space_archived: 'This space is archived. Invitations cannot be created or accepted.',
  personal_space_restricted: 'Invitations and membership changes are only available in shared spaces.',
  owner_must_transfer: 'Transfer ownership before leaving this space.',
  member_not_found: 'This person is no longer an active member.',
  invalid_role: 'This role change is unavailable.',
  invitation_invalid: 'This invitation is invalid or unavailable.',
  invitation_expired: 'This invitation has expired. Ask for a new link or code.',
  invitation_used: 'This invitation has already been used.',
  invitation_revoked: 'This invitation was revoked. Ask for a new link or code.',
  already_member: 'You already belong to this space.',
  rate_limited: 'Too many attempts. Try again later.',
  unavailable: 'The request could not be confirmed. Check your connection and try again.',
};

export type InvitationErrorCode = keyof typeof messages;

export class InvitationError extends Error {
  constructor(readonly code: InvitationErrorCode) {
    super(messages[code]);
  }
}

const rpcErrors: Record<string, InvitationErrorCode> = {
  MM001: 'not_authenticated', MM002: 'not_member', MM003: 'forbidden_role', MM004: 'space_not_found',
  MM005: 'space_archived', MM006: 'personal_space_restricted', MM007: 'owner_must_transfer',
  MM020: 'invitation_invalid', MM021: 'invitation_expired', MM022: 'invitation_used',
  MM023: 'invitation_revoked', MM024: 'already_member', MM030: 'rate_limited',
  MM031: 'member_not_found', MM032: 'invalid_role', MM040: 'invalid_input',
};

export function invitationError(code: unknown, status?: number): InvitationError {
  if (typeof code === 'string') {
    if (Object.hasOwn(rpcErrors, code)) return new InvitationError(rpcErrors[code]);
    if (Object.hasOwn(messages, code)) return new InvitationError(code as InvitationErrorCode);
  }
  return new InvitationError(status === 401 ? 'not_authenticated' : status === 429 ? 'rate_limited' : 'unavailable');
}

export function invitationErrorMessage(error: unknown): string {
  return error instanceof InvitationError ? error.message : messages.unavailable;
}

export function validInviteToken(token: string): boolean {
  return token.length === 43 && /^[A-Za-z0-9_-]{43}$/.test(token);
}

export function normalizeInviteCode(input: string): string | null {
  const value = input.trim();
  if (!/^[A-HJ-NP-Z2-9]{4}-?[A-HJ-NP-Z2-9]{4}$/i.test(value)) return null;
  const code = value.replace('-', '').toUpperCase();
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export function isInviteRole(value: unknown): value is InviteRole {
  return value === 'admin' || value === 'member';
}

export function sameInvite(first: InviteCredential, second: InviteCredential) {
  return first.token === second.token && first.code === second.code;
}
