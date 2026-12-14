import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Share, Text, View } from 'react-native';
import { useLatestLoad } from '../../hooks/useLatestLoad';
import { InvitationError, invitationErrorMessage, type InvitationAdapter, type InviteRole } from '../../services/invitations';
import { invitationShareStatus, sharePendingInvitation, type PendingInvitationRead, type ShareableInvitation } from '../../services/invitationSharing';
import { deriveLoadView } from '../../utils/latestLoad';
import { Button } from '../Button';
import { Card } from '../Card';

export function SpaceInvitations({
  accountId, spaceId, role, adapter, workspaceRevision, canInvite, canInviteAdmin, enabled,
  isCurrentAccount, isCurrentSnapshot, onAccessChanged,
}: {
  accountId: string; spaceId: string; role: 'owner' | 'admin'; adapter: InvitationAdapter;
  workspaceRevision: number | null;
  canInvite: boolean; canInviteAdmin: boolean; enabled: boolean;
  isCurrentAccount(): boolean; isCurrentSnapshot(): boolean; onAccessChanged(): Promise<void>;
}) {
  const [created, setCreated] = useState<ShareableInvitation | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const mounted = useRef(false);
  const working = useRef(false);
  const readSequence = useRef(0);
  const key = JSON.stringify([accountId, spaceId, role, workspaceRevision]);
  const { state, run, getState } = useLatestLoad<PendingInvitationRead>();
  const view = deriveLoadView(state, key);
  const load = useCallback((force = false) => run(key, async () => {
    const sequence = ++readSequence.current;
    return { sequence, rows: await adapter.listInvites(accountId, { p_space_id: spaceId }) };
  }, { force }), [accountId, adapter, key, run, spaceId]);
  const latest = useRef({ load, canInvite, canInviteAdmin });
  latest.current = { load, canInvite, canInviteAdmin };

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => { void load(); }, [load]);

  const verified = !state.pending && view.kind === 'content' && !view.staleError ? view.data : null;
  const shareStatus = created ? invitationShareStatus(created, verified) : 'unverified';

  useEffect(() => {
    if (!created) return;
    if (!canInvite || (!canInviteAdmin && created.role === 'admin')) setCreated(null);
    else if (shareStatus === 'missing') {
      setCreated(null);
      setMessage('This invitation is no longer pending. Create a new invitation to share.');
    }
  }, [canInvite, canInviteAdmin, created, shareStatus]);

  function accessChanged(error: unknown) {
    return error instanceof InvitationError && ['not_authenticated', 'not_member', 'forbidden_role', 'space_not_found'].includes(error.code);
  }

  const readError = view.kind === 'error' ? view.error : view.kind === 'content' ? view.staleError : null;
  useEffect(() => {
    if (accessChanged(readError)) void onAccessChanged();
  }, [readError, onAccessChanged]);

  async function perform(action: () => Promise<void>, creating = false) {
    if (!enabled || working.current || !isCurrentSnapshot()) return;
    working.current = true;
    setBusy(true);
    setMessage('');
    try {
      await action();
    } catch (error) {
      if (mounted.current && isCurrentAccount()) {
        setMessage(creating && error instanceof InvitationError && error.code === 'unavailable'
          ? 'Creation could not be confirmed. Refresh pending invitations and revoke any unshared invitation before creating another.'
          : invitationErrorMessage(error));
      }
      if (mounted.current && isCurrentAccount() && accessChanged(error)) await onAccessChanged();
    } finally {
      if (mounted.current && isCurrentAccount()) {
        await latest.current.load(true);
        if (mounted.current) setBusy(false);
      }
      working.current = false;
    }
  }

  const create = (invitedRole: InviteRole) => perform(async () => {
    setCreated(null);
    const invitation = await adapter.createInvite(accountId, { space_id: spaceId, role: invitedRole });
    if (!mounted.current || !isCurrentAccount()) return;
    const permissions = latest.current;
    if (!permissions.canInvite || (invitedRole === 'admin' && !permissions.canInviteAdmin)) return;
    // Retain the one-time receipt in this account/space panel across a workspace refresh.
    // Only a list request started after creation may confirm it is pending.
    setCreated({ invitation, role: invitedRole, verifyFrom: readSequence.current + 1 });
  }, true);

  const share = async () => {
    if (!created || !canInvite || (created.role === 'admin' && !canInviteAdmin) || !enabled || working.current ||
      !isCurrentSnapshot() || shareStatus !== 'pending' || state.pending) return;
    working.current = true;
    setBusy(true);
    try {
      const result = await sharePendingInvitation(created, {
        isAuthorized: () => mounted.current && isCurrentSnapshot(),
        async verifyPending() {
          await load(true);
          const current = getState();
          const result = deriveLoadView(current, key);
          return !current.pending && result.kind === 'content' && !result.staleError ? result.data : null;
        },
        share: (message) => Share.share({ message }),
      });
      if (result === 'expired' && mounted.current && isCurrentAccount()) {
        setCreated(null);
        setMessage('This invitation has expired. Create a new invitation to share.');
      }
    } catch {
      if (mounted.current) setMessage('Could not open the share sheet. Try again.');
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const canShowCreated = created && shareStatus === 'pending' && enabled && canInvite && (canInviteAdmin || created.role === 'member');
  return <View className="mt-4">
    <Text className="text-slate-800 font-bold mb-2">Invitations</Text>
    {canInvite && <View className="flex-row flex-wrap gap-2 mb-3">
      <Button title="Invite member" size="sm" disabled={!enabled || busy} onPress={() => void create('member')} />
      {canInviteAdmin && <Button title="Invite admin" size="sm" variant="outline" disabled={!enabled || busy} onPress={() => void create('admin')} />}
    </View>}
    {canShowCreated && <Card variant="outline" className="mb-3">
      <Text className="text-slate-700 font-bold mb-1">Invitation code: {created.invitation.code}</Text>
      <Text className="text-slate-500 text-xs mb-3">Single use. Share with the intended recipient.</Text>
      <View className="flex-row gap-2">
        <Button title="Share link and code" size="sm" disabled={!enabled || busy || state.pending} onPress={() => void share()} />
        <Button title="Done" size="sm" variant="outline" disabled={busy} onPress={() => setCreated(null)} />
      </View>
    </Card>}
    {message && <Text accessibilityRole="alert" className="text-slate-700 mb-2">{message}</Text>}
    <Text className="text-slate-700 text-xs font-semibold mb-2">Pending invitations</Text>
    {view.kind === 'loading' && <ActivityIndicator accessibilityLabel="Loading pending invitations" />}
    {readError != null && <View className="mb-2">
      <Text accessibilityRole="alert" className="text-slate-700 mb-2">{invitationErrorMessage(readError)}</Text>
      <Button title="Retry pending list" size="sm" variant="outline" onPress={() => void load(true)} />
    </View>}
    {verified && (verified.rows.length > 0 ? verified.rows.map((item) => (
      <Card key={item.id} variant="outline" className="mb-2">
        <View className="flex-row items-center justify-between gap-2">
          <View className="flex-1">
            <Text className="text-slate-700 font-semibold">{item.invited_role === 'admin' ? 'Admin' : 'Member'} invitation</Text>
            <Text className="text-slate-500 text-xs">Created {new Date(item.created_at).toLocaleString()}</Text>
            <Text className="text-slate-500 text-xs">Expires {new Date(item.expires_at).toLocaleString()}</Text>
          </View>
          <Button title="Revoke" size="sm" variant="outline" disabled={!enabled || busy || state.pending}
            onPress={() => Alert.alert('Revoke invitation?', 'The link and code will stop working.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Revoke', style: 'destructive', onPress: () => void perform(async () => {
                if (created?.invitation.invitation_id === item.id) setCreated(null);
                await adapter.revokeInvite(accountId, { invitation_id: item.id });
              }) },
            ])} />
        </View>
      </Card>
    )) : <Text className="text-slate-500 text-xs">No pending invitations.</Text>)}
    {verified?.rows.length ? <Text className="text-slate-500 text-xs mt-2">
      If the link or code for an unshared invitation was lost, revoke it before creating another.
    </Text> : null}
  </View>;
}
