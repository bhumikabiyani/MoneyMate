import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Share, Text, View } from 'react-native';
import { useLatestLoad } from '../../hooks/useLatestLoad';
import { InvitationError, invitationErrorMessage, type CreatedInvite, type InvitationAdapter, type InviteRole, type PendingInvite } from '../../services/invitations';
import { deriveLoadView } from '../../utils/latestLoad';
import { Button } from '../Button';
import { Card } from '../Card';

export function SpaceInvitations({
  accountId, spaceId, role, adapter, canInvite, canInviteAdmin, enabled, isCurrentSnapshot, onAccessChanged,
}: {
  accountId: string; spaceId: string; role: 'owner' | 'admin'; adapter: InvitationAdapter;
  canInvite: boolean; canInviteAdmin: boolean; enabled: boolean;
  isCurrentSnapshot(): boolean; onAccessChanged(): Promise<void>;
}) {
  const [created, setCreated] = useState<{ invitation: CreatedInvite; role: InviteRole } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const mounted = useRef(false);
  const working = useRef(false);
  const key = JSON.stringify([accountId, spaceId, role]);
  const { state, run } = useLatestLoad<PendingInvite[]>();
  const view = deriveLoadView(state, key);
  const load = useCallback((force = false) => run(key, () => adapter.listInvites(accountId, { p_space_id: spaceId }), { force }),
    [accountId, adapter, key, run, spaceId]);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => { mounted.current = false; };
  }, [load]);

  useEffect(() => {
    if (!canInvite || (!canInviteAdmin && created?.role === 'admin')) setCreated(null);
  }, [canInvite, canInviteAdmin, created?.role]);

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
      if (mounted.current) {
        setMessage(creating && error instanceof InvitationError && error.code === 'unavailable'
          ? 'Creation could not be confirmed. Refresh pending invitations and revoke any unshared invitation before creating another.'
          : invitationErrorMessage(error));
      }
      if (accessChanged(error)) await onAccessChanged();
    } finally {
      if (mounted.current) {
        await load(true);
        if (mounted.current) setBusy(false);
      }
      working.current = false;
    }
  }

  const create = (invitedRole: InviteRole) => perform(async () => {
    setCreated(null);
    const invitation = await adapter.createInvite(accountId, { space_id: spaceId, role: invitedRole });
    if (mounted.current && isCurrentSnapshot()) setCreated({ invitation, role: invitedRole });
  }, true);

  const share = async () => {
    if (!created || !canInvite || (created.role === 'admin' && !canInviteAdmin) || !enabled || working.current ||
      !isCurrentSnapshot() || !currentInviteIsPending || state.pending) return;
    if (Date.parse(created.invitation.expires_at) <= Date.now()) {
      setCreated(null);
      setMessage('This invitation has expired. Create a new invitation to share.');
      await load(true);
      return;
    }
    working.current = true;
    setBusy(true);
    try {
      await Share.share({ message: `Join my MoneyMate space:\n${created.invitation.link}\nInvitation code: ${created.invitation.code}` });
    } catch {
      if (mounted.current) setMessage('Could not open the share sheet. Try again.');
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const currentInviteIsPending = view.kind === 'content' && !view.staleError &&
    view.data.some((invite) => invite.id === created?.invitation.invitation_id);
  const canShowCreated = created && currentInviteIsPending && canInvite && (canInviteAdmin || created.role === 'member');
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
    {view.kind === 'content' && !view.staleError && (view.data.length > 0 ? view.data.map((item) => (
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
  </View>;
}
