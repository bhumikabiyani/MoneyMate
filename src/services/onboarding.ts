import type { Database } from '../types/database';
import { supabase } from './supabase';

type Profile = Database['public']['Functions']['get_my_profile']['Returns'];
type CompleteOnboarding = Database['public']['Functions']['complete_onboarding'];
export type UsageIntent = Database['public']['Enums']['usage_intent'];

export const usageChoices = [
  { value: 'just_me', label: 'Just me', description: 'Manage your personal finances.' },
  { value: 'partner', label: 'Partner', description: 'Manage shared finances with your partner.' },
  { value: 'family', label: 'Family', description: 'Organize household finances together.' },
  { value: 'roommates', label: 'Roommates', description: 'Keep shared household costs in one place.' },
] as const satisfies readonly { value: UsageIntent; label: string; description: string }[];

// The RPC contract requires the profile default when no avatar is picked.
const defaultAvatar = '🙂';
export const presetAvatars = [defaultAvatar, '🌿', '🌙', '🌻', '🪴', '✨'] as const;
export type PresetAvatar = (typeof presetAvatars)[number];

export function isUsageIntent(value: unknown): value is UsageIntent {
  return usageChoices.some((choice) => choice.value === value);
}

export function isPresetAvatar(value: unknown): value is PresetAvatar {
  return presetAvatars.some((avatar) => avatar === value);
}

export function validatedName(input: string, maxLength: number): string | null {
  const name = input.trim();
  // PostgreSQL char_length counts code points, including each part of joined emoji.
  return name && Array.from(name).length <= maxLength ? name : null;
}

export type OnboardingProfile = Pick<Profile, 'id' | 'display_name' | 'avatar' | 'usage_intent' | 'onboarding_completed_at'>;

export async function loadOnboardingProfile(accountId: string): Promise<OnboardingProfile> {
  if (!supabase) throw new Error('Profile service unavailable');
  const { data, error } = await supabase.rpc('get_my_profile');
  const row = Array.isArray(data) && data.length === 1 ? data[0] : data;
  if (error || !row || row.id !== accountId ||
      (row.onboarding_completed_at !== null && typeof row.onboarding_completed_at !== 'string')) {
    throw new Error('Profile could not be verified');
  }
  return row;
}

export type CompleteOnboardingArgs = CompleteOnboarding['Args'];
export type CompleteOnboardingReceipt = CompleteOnboarding['Returns'];

export type OnboardingErrorCode = 'MM001' | 'MM004' | 'MM040';

export type CompletionResult =
  | { status: 'submitted'; receipt: CompleteOnboardingReceipt }
  | { status: 'rejected'; code: OnboardingErrorCode }
  | { status: 'unavailable' };

export interface OnboardingCompletion {
  complete(accountId: string, args: CompleteOnboardingArgs): Promise<CompletionResult>;
}

type CompletionTransport = {
  getSession(): Promise<{ userId: string; token: string } | null>;
  submit(args: CompleteOnboardingArgs, token: string, signal: AbortSignal): PromiseLike<{
    data: unknown;
    error: { code?: string } | null;
  }>;
};

function isCompletionReceipt(value: unknown): value is CompleteOnboardingReceipt {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<CompleteOnboardingReceipt>;
  // Historical completions may lack a shared ID or a usage preference. The
  // profile lookup, rather than the composite receipt, gates navigation.
  return (row.personal_space_id === null || typeof row.personal_space_id === 'string') &&
    (row.shared_space_id === null || typeof row.shared_space_id === 'string') &&
    (row.usage_intent === null || isUsageIntent(row.usage_intent)) &&
    (row.onboarding_completed_at === null || typeof row.onboarding_completed_at === 'string');
}

export function createOnboardingCompletion(transport: CompletionTransport, available: boolean): OnboardingCompletion {
  return {
    async complete(accountId, args) {
      if (!available) return { status: 'unavailable' };
      const session = await transport.getSession();
      if (session?.userId !== accountId || !session.token) return { status: 'rejected', code: 'MM001' };
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), 12_000);
      try {
        const { data, error } = await transport.submit(args, session.token, abort.signal);
        if (error) {
          const { code } = error;
          if (code === 'MM001' || code === 'MM004' || code === 'MM040') return { status: 'rejected', code };
          throw new Error('Completion request could not be confirmed');
        }
        const row = Array.isArray(data) && data.length === 1 ? data[0] : data;
        if (!isCompletionReceipt(row)) throw new Error('Invalid completion response');
        return { status: 'submitted', receipt: row };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

const client = supabase;
export const onboardingCompletion = client ? createOnboardingCompletion({
  async getSession() {
    const { data, error } = await client.auth.getSession();
    const session = data.session;
    return error || !session ? null : { userId: session.user.id, token: session.access_token };
  },
  submit(args, token, signal) {
    return client.rpc('complete_onboarding', args)
      // Pin this request to the checked session, even if the active account changes before fetch.
      .setHeader('Authorization', `Bearer ${token}`)
      .abortSignal(signal);
  },
}, true) : {
  async complete() { return { status: 'unavailable' } as const; },
};

export function buildCompletionArgs(
  displayName: string,
  avatar: PresetAvatar | null,
  usage: UsageIntent | null,
  sharedName: string
): CompleteOnboardingArgs | null {
  const name = validatedName(displayName, 40);
  const selectedAvatar = avatar ?? defaultAvatar;
  if (!name || !usage || !isPresetAvatar(selectedAvatar) || !validatedName(selectedAvatar, 16)) return null;
  const profile = { p_display_name: name, p_avatar: selectedAvatar };
  if (usage === 'just_me') return { ...profile, p_usage_intent: usage };
  const spaceName = validatedName(sharedName, 60);
  return spaceName ? { ...profile, p_usage_intent: usage, p_shared_space_name: spaceName } : null;
}
