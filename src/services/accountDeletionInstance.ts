/** The app's account deletion (#15), wired to the real services. No network on import. */
import { authService } from './auth';
import { createAccountDeletion, type AccountDeletion } from './accountDeletion';
import { createAccountPurge } from './accountDataPurge';
import { InboxService } from './inbox';
import { onboardingDraftStore } from './onboardingDraft';
import { createChunkedSecureStorage, createSecureStoreBackend, secureSessionStorage } from './secureSessionStorage';
import { supabase } from './supabase';
import { forgetAccountWidgets } from '../widgets/GroupBalanceWidget';

// Same key layout as the stores that wrote the records (financial requests, Inbox submissions).
const recordStorage = createChunkedSecureStorage(createSecureStoreBackend(), { preserveUnreadable: true });

export const purgeAccountData = createAccountPurge({
  storage: recordStorage,
  forgetInbox: (accountId) => InboxService.forgetAccount(accountId),
  clearOnboardingDraft: (accountId) => onboardingDraftStore.clear(accountId),
  forgetWidgets: forgetAccountWidgets,
});

export const accountDeletion: AccountDeletion | null = supabase && authService
  ? createAccountDeletion({
      client: supabase,
      currentAccount: () => {
        const state = authService!.getState();
        if (state.status === 'loading') return undefined;
        return state.status === 'signedIn' ? state.userId : null;
      },
      signOut: () => authService!.signOut(),
      // Spaces this account belongs to (own membership rows are readable under RLS),
      // to find its pending requests on this device. Pinned to the checked token.
      snapshot: async (accountId, accessToken) => {
        const { data, error } = await supabase!.from('space_members').select('space_id')
          .eq('user_id', accountId).setHeader('Authorization', `Bearer ${accessToken}`);
        if (error) return { spaceIds: [] };
        return { spaceIds: [...new Set((data ?? []).map((row) => row.space_id))] };
      },
      purge: purgeAccountData,
      // Revoke this account's capture consent the moment the request is sent.
      pauseCapture: (accountId) => InboxService.setAccountConsent(accountId, false),
      markers: secureSessionStorage,
    })
  : null;
