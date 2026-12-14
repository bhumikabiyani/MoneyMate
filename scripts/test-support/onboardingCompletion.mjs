import { createOnboardingCompletion } from '../../src/services/onboarding.ts';

const completeAt = '2026-12-14T00:00:00Z';
const kinds = { partner: 'couple', family: 'family', roommates: 'roommates' };

export function mockOnboardingCompletion(profiles, { loseFirstReply = false, currentAccount }) {
  const results = new Map();
  const requests = [];
  const sharedSpaces = new Map();
  let nextError;
  const reject = (code) => ({ data: null, error: { code } });

  const completion = createOnboardingCompletion({
    async getSession() {
      const userId = currentAccount();
      return userId ? { userId, token: userId } : null;
    },
    async submit(args, actor) {
      requests.push(args);
      if (nextError) {
        const code = nextError;
        nextError = undefined;
        return reject(code);
      }
      const profile = profiles.get(actor);
      if (!profile) return reject('MM001');
      if (results.has(actor)) return { data: [results.get(actor)], error: null };
      const personalId = profile.personal_space_id;
      if (!personalId) return reject('MM004');
      const usage = args.p_usage_intent;
      const hasShared = Object.hasOwn(args, 'p_shared_space_name');
      const validText = (text, max) => typeof text === 'string' && text.trim() &&
        Array.from(text.trim()).length <= max;
      if (Object.keys(args).length !== (usage === 'just_me' ? 3 : 4) ||
          !validText(args.p_display_name, 40) || !validText(args.p_avatar, 16) ||
          (usage === 'just_me' ? hasShared : !kinds[usage] || !hasShared || !validText(args.p_shared_space_name, 60))) {
        return reject('MM040');
      }
      const receipt = {
        personal_space_id: personalId,
        shared_space_id: usage === 'just_me' ? null : `shared:${actor}`,
        usage_intent: usage,
        onboarding_completed_at: completeAt,
      };
      if (receipt.shared_space_id) sharedSpaces.set(receipt.shared_space_id, kinds[usage]);
      results.set(actor, receipt);
      Object.assign(profile, {
        display_name: args.p_display_name,
        avatar: args.p_avatar,
        usage_intent: usage,
        onboarding_completed_at: completeAt,
      });
      if (loseFirstReply) throw new Error('Response lost');
      return { data: [receipt], error: null };
    },
  }, true);

  return { ...completion, results, requests, sharedSpaces, rejectNext(code) { nextError = code; } };
}
