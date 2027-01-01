import { isPresetAvatar, isUsageIntent, type PresetAvatar, type UsageIntent } from './onboarding';
import { secureSessionStorage, type SessionStorage } from './secureSessionStorage';

export const onboardingSteps = ['profile', 'usage', 'shared', 'disclosure', 'finish'] as const;
export type OnboardingStep = (typeof onboardingSteps)[number];
export type NotificationChoice = 'undecided' | 'awaitingSettings' | 'enabled' | 'skipped';

export type OnboardingDraft = {
  step: OnboardingStep;
  displayName: string;
  avatar: PresetAvatar | null;
  usage: UsageIntent | null;
  sharedName: string;
  notification: NotificationChoice;
  completionPending: boolean;
};

export const emptyDraft: OnboardingDraft = {
  step: 'profile', displayName: '', avatar: null, usage: null, sharedName: '',
  notification: 'undecided', completionPending: false,
};

const choices: readonly NotificationChoice[] = ['undecided', 'awaitingSettings', 'enabled', 'skipped'];

export function createOnboardingDraftStore(storage: Pick<SessionStorage, 'getItem' | 'setItem' | 'removeItem'>) {
  const key = (accountId: string) => `moneymate.onboarding.v1.${accountId}`;
  return {
    async read(accountId: string): Promise<OnboardingDraft | null> {
      const raw = await storage.getItem(key(accountId));
      if (!raw) return null;
      try {
        const d = JSON.parse(raw) as Partial<OnboardingDraft>;
        const step = onboardingSteps.find((s) => s === d?.step);
        const notification = choices.find((c) => c === d?.notification);
        if (d && step && notification &&
            typeof d.displayName === 'string' && d.displayName.length <= 80 &&
            (d.avatar === null || isPresetAvatar(d.avatar)) &&
            (d.usage === null || isUsageIntent(d.usage)) &&
            typeof d.sharedName === 'string' && d.sharedName.length <= 120 &&
            (d.completionPending === undefined || typeof d.completionPending === 'boolean')) {
          return {
            step, notification, displayName: d.displayName, avatar: d.avatar,
            usage: d.usage, sharedName: d.sharedName, completionPending: d.completionPending === true,
          };
        }
      } catch {
        // A malformed local draft can be discarded without changing server state.
      }
      return null;
    },
    write: (accountId: string, draft: OnboardingDraft) => storage.setItem(key(accountId), JSON.stringify(draft)),
    clear: (accountId: string) => storage.removeItem(key(accountId)),
  };
}

export const onboardingDraftStore = createOnboardingDraftStore(secureSessionStorage);
