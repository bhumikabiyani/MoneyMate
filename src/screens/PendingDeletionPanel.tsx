import React, { useEffect, useRef, useState } from 'react';
import { OnboardingAction, OnboardingLayout } from '../components/onboarding/OnboardingControls';
import { accountDeletion } from '../services/accountDeletionInstance';
import { deletionErrorMessage } from './accountDeletionController';

/**
 * Shown instead of "Your profile couldn't be loaded" when this device started a
 * deletion of the signed-in account that did not finish (e.g. a 503 after the
 * server had already de-identified the profile, so every read now fails). The
 * session is kept so the deletion can be finished; nothing else is reachable.
 */
export function usePendingDeletion(accountId: string): { pending: boolean | null; recheck(): void } {
  // null: the record could not be read (offer a retry; it is never treated as absent).
  const [pending, setPending] = useState<boolean | null>(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void accountDeletion?.isPending(accountId).then((value) => { if (active) setPending(value); });
    return () => { active = false; };
  }, [accountId, attempt]);
  return { pending, recheck: () => setAttempt((n) => n + 1) };
}

export function PendingDeletionPanel({ signOut }: { signOut(): void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);
  const finish = async () => {
    if (running.current || !accountDeletion) return;
    running.current = true;
    setBusy(true);
    setError(null);
    const result = await accountDeletion.deleteAccount();
    // On success the app signs out and shows the sign-in screen.
    if (!result.ok) {
      setError(deletionErrorMessage(result.reason));
      setBusy(false);
      running.current = false;
    }
  };
  return (
    <OnboardingLayout
      title="Finish deleting your account"
      description="Deleting your account didn't finish. You can try again now, or sign out."
      error={error ?? undefined}
    >
      <OnboardingAction label={busy ? 'Deleting…' : 'Try again'} disabled={busy} onPress={() => void finish()} />
      <OnboardingAction label="Sign out" secondary disabled={busy} onPress={signOut} />
    </OnboardingLayout>
  );
}
