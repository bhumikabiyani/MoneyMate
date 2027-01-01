import type { InboxConsent } from './inboxConsent';
import {
  buildCompletionArgs, isPresetAvatar, validatedName,
  type OnboardingCompletion, type OnboardingErrorCode, type OnboardingProfile, type PresetAvatar, type UsageIntent,
} from './onboarding';
import { emptyDraft, type createOnboardingDraftStore, type OnboardingDraft } from './onboardingDraft';

export type OnboardingState =
  | { status: 'loading' | 'profileError' | 'ready' }
  | { status: 'setup'; draft: OnboardingDraft; busy: boolean; error?: string };

type Dependencies = {
  accountId: string;
  isCurrentAccount(): boolean;
  loadProfile(accountId: string): Promise<OnboardingProfile>;
  drafts: ReturnType<typeof createOnboardingDraftStore>;
  completion: OnboardingCompletion;
  consent: InboxConsent;
};

const storageError = 'Your progress could not be saved. Try again.';
const revocationError = 'We could not confirm that notification access was turned off. Tap Not now to try again, or turn it off in Android settings.';
const completionError = 'We could not confirm setup. Your progress is saved. Try again.';
const completionRejections: Record<OnboardingErrorCode, string> = {
  MM001: 'Sign in again to finish setup. Your progress is saved.',
  MM004: 'We could not find your personal space. Try again or contact support.',
  MM040: 'Check your display name, avatar and shared space name, then try again.',
};

export function createOnboardingFlow(deps: Dependencies) {
  const { accountId, drafts, consent } = deps;
  let state: OnboardingState = { status: 'loading' };
  let version = 0;
  let awaitingAndroidSettings = false;
  let permissionReturn: number | null = null;
  const listeners = new Set<() => void>();

  const current = (ticket: number) => ticket === version && deps.isCurrentAccount();
  const publish = (next: OnboardingState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const show = (ticket: number, draft: OnboardingDraft, busy = false, error?: string) => {
    if (current(ticket)) publish({ status: 'setup', draft, busy, error });
  };
  const save = async (ticket: number, draft: OnboardingDraft) => {
    if (!current(ticket)) return false;
    await drafts.write(accountId, draft);
    if (!current(ticket)) return false;
    show(ticket, draft, true);
    return true;
  };
  const ready = (ticket: number) => {
    if (!current(ticket)) return;
    publish({ status: 'ready' });
    void drafts.clear(accountId).catch(() => undefined);
  };

  async function confirmCompletion(ticket: number): Promise<boolean> {
    const profile = await deps.loadProfile(accountId);
    if (!current(ticket)) return false;
    if (profile.id !== accountId) throw new Error('Wrong profile account');
    if (!profile.onboarding_completed_at) return false;
    ready(ticket);
    return true;
  }

  async function withDraft(
    action: (ticket: number, draft: OnboardingDraft) => Promise<void>,
    errorMessage = storageError
  ) {
    if (state.status !== 'setup' || state.busy || !deps.isCurrentAccount()) return;
    const ticket = version;
    const initial = state.draft;
    show(ticket, initial, true);
    try {
      await action(ticket, initial);
    } catch {
      if (state.status === 'setup') show(ticket, state.draft, false, errorMessage);
    } finally {
      if (state.status === 'setup' && state.busy) show(ticket, state.draft);
      if (permissionReturn === ticket) {
        permissionReturn = null;
        void checkPendingPermission();
      }
    }
  }

  async function confirmAndroidAccess(ticket: number, draft: OnboardingDraft) {
    const granted = await consent.hasAndroidAccess();
    if (!current(ticket)) return;
    if (!granted || !(await consent.setConsent(accountId, true))) {
      await save(ticket, { ...draft, notification: 'undecided' });
      show(ticket, { ...draft, notification: 'undecided' }, false, 'Notification access is off. You can try again or continue without it.');
      return;
    }
    await save(ticket, { ...draft, step: 'finish', notification: 'enabled' });
  }

  async function checkPendingPermission() {
    if (!awaitingAndroidSettings || state.status !== 'setup' || state.draft.step !== 'disclosure' ||
        state.draft.notification !== 'awaitingSettings') return;
    if (state.busy) permissionReturn = version;
    else await withDraft(async (ticket, draft) => {
      awaitingAndroidSettings = false;
      await confirmAndroidAccess(ticket, draft);
    });
  }

  return {
    snapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    cancel() { version += 1; awaitingAndroidSettings = false; permissionReturn = null; },
    edit(patch: Partial<Pick<OnboardingDraft, 'displayName' | 'avatar' | 'usage' | 'sharedName'>>) {
      if (state.status !== 'setup' || state.busy || state.draft.completionPending || !deps.isCurrentAccount()) return;
      const ticket = version;
      const draft = { ...state.draft, ...patch };
      show(ticket, draft);
      void drafts.write(accountId, draft).catch(() => {
        if (state.status === 'setup' && state.draft === draft && !state.busy) {
          show(ticket, draft, false, storageError);
        }
      });
    },
    async load() {
      const ticket = ++version;
      awaitingAndroidSettings = false;
      permissionReturn = null;
      if (!current(ticket)) return;
      publish({ status: 'loading' });
      try {
        const profile = await deps.loadProfile(accountId);
        if (!current(ticket)) return;
        if (profile.id !== accountId) throw new Error('Wrong profile account');
        if (profile.onboarding_completed_at) {
          ready(ticket);
          return;
        }
        const draft = await drafts.read(accountId) ?? {
          ...emptyDraft,
          displayName: profile.display_name ?? '',
          avatar: isPresetAvatar(profile.avatar) ? profile.avatar : null,
          usage: profile.usage_intent,
        };
        // Older drafts can survive a failed write after opt-out. Only an Allow
        // action in this flow may turn an app-wide Android grant into consent.
        show(ticket, draft.notification === 'awaitingSettings' ? { ...draft, notification: 'undecided' } : draft);
      } catch {
        if (current(ticket)) publish({ status: 'profileError' });
      }
    },
    profile(name: string, avatar: PresetAvatar | null) {
      return withDraft(async (ticket, draft) => {
        if (draft.step !== 'profile') return;
        const displayName = validatedName(name, 40);
        if (!displayName) {
          show(ticket, draft, false, 'Enter a display name between 1 and 40 characters.');
          return;
        }
        await save(ticket, { ...draft, displayName, avatar, step: 'usage' });
      });
    },
    usage(usage: UsageIntent) {
      return withDraft(async (ticket, draft) => {
        if (draft.step !== 'usage') return;
        await save(ticket, {
          ...draft, usage, step: usage === 'just_me' ? 'disclosure' : 'shared',
          sharedName: usage === 'just_me' ? '' : draft.sharedName,
        });
      });
    },
    shared(name: string) {
      return withDraft(async (ticket, draft) => {
        if (draft.step !== 'shared') return;
        const sharedName = validatedName(name, 60);
        if (!sharedName) {
          show(ticket, draft, false, 'Enter a shared space name between 1 and 60 characters.');
          return;
        }
        await save(ticket, { ...draft, sharedName, step: 'disclosure' });
      });
    },
    back() {
      return withDraft(async (ticket, draft) => {
        if (draft.completionPending || draft.step === 'profile') return;
        awaitingAndroidSettings = false;
        const step = draft.step === 'finish' ? 'disclosure' : draft.step === 'usage' ? 'profile'
          : draft.step === 'shared' || draft.usage === 'just_me' ? 'usage' : 'shared';
        const notification = draft.notification === 'awaitingSettings' ? 'undecided' : draft.notification;
        await save(ticket, { ...draft, step, notification });
      });
    },
    allowNotifications() {
      return withDraft(async (ticket, draft) => {
        if (draft.step !== 'disclosure' || !consent.supported()) return;
        awaitingAndroidSettings = false;
        const granted = await consent.hasAndroidAccess();
        if (!current(ticket)) return;
        if (granted) {
          await confirmAndroidAccess(ticket, draft);
          return;
        }
        awaitingAndroidSettings = true;
        show(ticket, { ...draft, notification: 'awaitingSettings' }, true);
        if (!(await consent.openAndroidSettings().catch(() => false)) && current(ticket)) {
          awaitingAndroidSettings = false;
          show(ticket, { ...draft, notification: 'undecided' }, false, 'Android settings could not be opened. You can continue without access.');
        }
      });
    },
    returnedFromSettings: checkPendingPermission,
    skipNotifications() {
      return withDraft(async (ticket, draft) => {
        if (draft.step !== 'disclosure') return;
        awaitingAndroidSettings = false;
        if (consent.supported() && !(await consent.setConsent(accountId, false).catch(() => false))) {
          show(ticket, { ...draft, notification: 'undecided' }, false, revocationError);
          return;
        }
        await save(ticket, { ...draft, step: 'finish', notification: 'skipped' });
      });
    },
    finish() {
      return withDraft(async (ticket, draft) => {
        if (draft.step !== 'finish') return;
        const args = buildCompletionArgs(draft.displayName, draft.avatar, draft.usage, draft.sharedName);
        if (!args) {
          await save(ticket, { ...draft, step: 'profile', completionPending: false });
          return;
        }
        if (draft.completionPending && await confirmCompletion(ticket)) return;
        const pending = { ...draft, completionPending: true };
        if (!(await save(ticket, pending))) return;
        let result;
        try {
          result = await deps.completion.complete(accountId, args);
        } catch (error) {
          // The server may have committed before the request timed out.
          // Check the profile without submitting again.
          if (current(ticket) && !(await confirmCompletion(ticket))) throw error;
          return;
        }
        if (!current(ticket)) return;
        if (result.status !== 'submitted') {
          const saved = { ...pending, completionPending: false };
          if (!(await save(ticket, saved))) return;
          const message = result.status === 'rejected' ? completionRejections[result.code]
            : 'Setup is saved. Finishing is not available yet. Try again later.';
          show(ticket, saved, false, message);
          return;
        }
        if (!(await confirmCompletion(ticket))) throw new Error('Unconfirmed setup');
      }, completionError);
    },
  };
}
