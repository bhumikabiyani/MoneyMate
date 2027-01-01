import React, { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { Linking } from 'react-native';
import { authService } from '../services/auth';
import type { InviteCredential } from '../services/invitations';
import { recoverInstallInvite } from '../services/installReferrer';
import { createInviteIntent } from './inviteIntent';

const IntentContext = createContext<ReturnType<typeof createInviteIntent> | null>(null);

export function InviteIntentProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const intent = useMemo(createInviteIntent, []);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const syncAccount = () => {
      const current = authService?.getState();
      if (current?.status === 'signedIn') intent.setAccount(current.userId);
      else if (current?.status === 'signedOut') intent.setAccount(null);
    };
    syncAccount();
    const unsubscribe = authService?.subscribe(syncAccount);
    const revision = intent.initialRevision();
    const listener = Linking.addEventListener('url', ({ url }) => {
      syncAccount();
      intent.receiveUrl(url);
    });
    void Linking.getInitialURL().catch(() => null).then(async (url) => {
      if (!active) return;
      syncAccount();
      intent.receiveUrl(url, revision);
      // The first launch after installing from an invitation link: Play kept the
      // token in the install referrer. A link that opened the app wins.
      const token = await recoverInstallInvite();
      if (active) intent.receiveToken(token, revision);
    }).catch(() => undefined);
    return () => {
      active = false;
      listener.remove();
      unsubscribe?.();
    };
  }, [enabled, intent]);

  return <IntentContext.Provider value={intent}>{children}</IntentContext.Provider>;
}

export function useInviteIntent(accountId: string) {
  const intent = useContext(IntentContext);
  if (!intent) throw new Error('Invitation intent requires the authentication gate.');
  const pending = useSyncExternalStore(intent.subscribe, intent.snapshot);
  const current = pending?.accountId === accountId ? pending : null;
  const isCurrent = useCallback((id: number) => {
    const state = authService?.getState();
    const item = intent.snapshot();
    return state?.status === 'signedIn' && state.userId === accountId && item?.id === id && item.accountId === accountId;
  }, [accountId, intent]);
  return {
    pending: current,
    isCurrent,
    queue(credential: InviteCredential) {
      const state = authService?.getState();
      if (state?.status !== 'signedIn' || state.userId !== accountId) return;
      intent.setAccount(accountId);
      intent.queue(credential);
    },
    dismiss: intent.dismiss,
  };
}
