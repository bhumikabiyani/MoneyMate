import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { authService } from '../services/auth';
import { inboxConsent } from '../services/inboxConsent';
import { loadOnboardingProfile, onboardingCompletion } from '../services/onboarding';
import { onboardingDraftStore } from '../services/onboardingDraft';
import { createOnboardingFlow } from '../services/onboardingFlow';

export function useOnboarding(accountId: string) {
  const flow = useMemo(() => createOnboardingFlow({
    accountId,
    isCurrentAccount: () => {
      const state = authService?.getState();
      return state?.status === 'signedIn' && state.userId === accountId;
    },
    loadProfile: loadOnboardingProfile,
    drafts: onboardingDraftStore,
    completion: onboardingCompletion,
    consent: inboxConsent,
  }), [accountId]);
  const state = useSyncExternalStore(flow.subscribe, flow.snapshot);

  useEffect(() => {
    void flow.load();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void flow.returnedFromSettings();
    });
    return () => {
      subscription.remove();
      flow.cancel();
    };
  }, [flow]);

  return { state, flow, notificationAccessAvailable: inboxConsent.supported() };
}
