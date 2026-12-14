import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOnboardingFlow } from '../src/services/onboardingFlow.ts';
import { createOnboardingDraftStore, emptyDraft } from '../src/services/onboardingDraft.ts';
import { buildCompletionArgs, createOnboardingCompletion, loadOnboardingProfile, validatedName, onboardingCompletion } from '../src/services/onboarding.ts';
import { createChunkedSecureStorage } from '../src/services/secureSessionStorage.ts';
import { mockOnboardingCompletion } from './test-support/onboardingCompletion.mjs';
import { supabase } from './test-support/fakeSupabase.mjs';

const ALICE = '00000000-0000-4000-8000-00000000000a';
const BOB = '00000000-0000-4000-8000-00000000000b';
const profile = (id) => ({ id, personal_space_id: `personal:${id}`, display_name: null, avatar: '🙂', usage_intent: null, onboarding_completed_at: null });

function fixture({ loseFirstReply = false } = {}) {
  const profiles = new Map([[ALICE, profile(ALICE)], [BOB, profile(BOB)]]);
  const data = new Map();
  const drafts = createOnboardingDraftStore(createChunkedSecureStorage({
    async getItem(key) { return data.get(key) ?? null; },
    async setItem(key, value) { data.set(key, value); },
    async deleteItem(key) { data.delete(key); },
  }));
  let current = ALICE;
  const completion = mockOnboardingCompletion(profiles, { loseFirstReply, currentAccount: () => current });
  const consented = new Set();
  let granted = false;
  let opens = 0;
  const consent = {
    supported: () => true,
    hasAndroidAccess: async () => granted,
    async openAndroidSettings() { opens += 1; return true; },
    async setConsent(accountId, allowed) {
      if (accountId !== current || (allowed && !granted)) return false;
      if (allowed) consented.add(accountId);
      else consented.delete(accountId);
      return true;
    },
  };
  const flowFor = (accountId = current, overrides = {}) => createOnboardingFlow({
    accountId, isCurrentAccount: () => current === accountId, drafts, completion, consent,
    loadProfile: async (id) => ({ ...profiles.get(id) }),
    ...overrides,
  });
  return { profiles, drafts, completion, consent, consented, flowFor,
    setAccount(id) { current = id; }, grant() { granted = true; }, revoke() { granted = false; }, opens: () => opens };
}

async function reachDisclosure(flow, usage = 'just_me') {
  await flow.load();
  await flow.profile('  Taylor  ', null);
  await flow.usage(usage);
  if (usage !== 'just_me') await flow.shared('  Home  ');
  assert.equal(flow.snapshot().draft.step, 'disclosure');
}

test('profile lookup failure offers retry and a completed account bypasses setup', async () => {
  const f = fixture();
  f.profiles.get(ALICE).onboarding_completed_at = '2026-12-14T00:00:00Z';
  let fails = true;
  const flow = f.flowFor(ALICE, { loadProfile: async () => {
    if (fails) throw new Error('Unavailable');
    return f.profiles.get(ALICE);
  } });
  await flow.load();
  assert.deepEqual(flow.snapshot(), { status: 'profileError' });
  fails = false;
  await flow.load();
  assert.deepEqual(flow.snapshot(), { status: 'ready' });
  assert.equal(f.completion.requests.length, 0);
});

for (const [usage, kind] of [['just_me', null], ['partner', 'couple'], ['family', 'family'], ['roommates', 'roommates']]) {
  test(`${usage} stays in setup until the completion adapter confirms the right path`, async () => {
    const f = fixture();
    const flow = f.flowFor();
    await reachDisclosure(flow, usage);
    assert.equal(f.completion.requests.length, 0, 'shared-name step makes no write to the backend');
    await flow.skipNotifications();
    await flow.finish();
    assert.deepEqual(flow.snapshot(), { status: 'ready' });
    assert.deepEqual(f.completion.requests[0], {
      p_display_name: 'Taylor', p_avatar: '🙂', p_usage_intent: usage,
      ...(kind ? { p_shared_space_name: 'Home' } : {}),
    });
    assert.equal(f.completion.requests.length, 1);
    const receipt = f.completion.results.get(ALICE);
    assert.equal(receipt.personal_space_id, f.profiles.get(ALICE).personal_space_id);
    assert.equal(kind ? f.completion.sharedSpaces.get(receipt.shared_space_id) : receipt.shared_space_id, kind);
    assert.equal(await f.drafts.read(ALICE), null);
    assert.equal(f.opens(), 0);
  });
}

test('invalid profile and shared names keep the current screen and a preset avatar is optional', async () => {
  const f = fixture();
  const flow = f.flowFor();
  await flow.load();
  for (const invalid of ['   ', 'A'.repeat(41)]) await flow.profile(invalid, '🌿');
  assert.equal(flow.snapshot().draft.step, 'profile');
  assert.match(flow.snapshot().error, /40/);
  await flow.profile('Taylor', '🌿');
  await flow.usage('partner');
  for (const invalid of ['  ', 'A'.repeat(61)]) await flow.shared(invalid);
  assert.equal(flow.snapshot().draft.step, 'shared');
  assert.equal(flow.snapshot().draft.avatar, '🌿');
  assert.match(flow.snapshot().error, /60/);
  await flow.shared('Home');
  await flow.skipNotifications();
  await flow.finish();
  assert.equal(f.completion.requests[0].p_avatar, '🌿');
  assert.equal(buildCompletionArgs('Taylor', 'A'.repeat(17), 'just_me', ''), null);
});

test('drafts isolate account switches and resume unsent edits and the saved step', async () => {
  const f = fixture();
  const first = f.flowFor();
  await first.load();
  first.edit({ displayName: 'Draft Name', avatar: '🌙' });
  first.cancel();
  f.setAccount(BOB);
  await f.flowFor().load();
  assert.equal(await f.drafts.read(BOB), null);
  assert.equal((await f.drafts.read(ALICE)).displayName, 'Draft Name');
  f.setAccount(ALICE);
  const back = f.flowFor();
  await back.load();
  assert.equal(back.snapshot().draft.avatar, '🌙');
  await back.profile('Draft Name', '🌙');
  await back.usage('roommates');
  const afterRestart = f.flowFor();
  await afterRestart.load();
  assert.equal(afterRestart.snapshot().draft.step, 'shared');
});

test('a late completed profile and a late completion cannot route another account', async () => {
  const f = fixture();
  let resolveProfile;
  const old = f.flowFor(ALICE, { loadProfile: () => new Promise((resolve) => { resolveProfile = resolve; }) });
  const loading = old.load();
  f.setAccount(BOB);
  resolveProfile({ ...profile(ALICE), onboarding_completed_at: 'complete' });
  await loading;
  assert.equal(old.snapshot().status, 'loading');
  let resolveCompletion;
  const next = f.flowFor(BOB, { completion: {
    complete: () => new Promise((resolve) => { resolveCompletion = resolve; }),
  } });
  await reachDisclosure(next);
  await next.skipNotifications();
  const finishing = next.finish();
  while (!resolveCompletion) await new Promise((resolve) => setImmediate(resolve));
  const duplicate = next.finish();
  f.setAccount(ALICE);
  resolveCompletion({ status: 'submitted' });
  await Promise.all([finishing, duplicate]);
  assert.equal(next.snapshot().status, 'setup');
});

test('denial shows an option to continue and never records positive consent', async () => {
  const f = fixture();
  const flow = f.flowFor();
  await reachDisclosure(flow);
  assert.equal(f.opens(), 0);
  await flow.allowNotifications();
  assert.equal(f.opens(), 1);
  assert.equal(flow.snapshot().draft.notification, 'awaitingSettings');
  await flow.returnedFromSettings();
  assert.equal(flow.snapshot().draft.step, 'disclosure');
  assert.match(flow.snapshot().error, /access is off/);
  await flow.skipNotifications();
  assert.equal(flow.snapshot().draft.step, 'finish');
  assert.equal(f.consented.size, 0);
});

test('returning from Android settings while the open request is still in flight rechecks access', async () => {
  const f = fixture();
  let opened;
  const inSettings = new Promise((resolve) => { opened = resolve; });
  let finishOpening;
  const flow = f.flowFor(ALICE, { consent: {
    ...f.consent,
    openAndroidSettings: () => new Promise((resolve) => {
      finishOpening = resolve;
      opened();
    }),
  } });
  await reachDisclosure(flow);
  const allowing = flow.allowNotifications();
  await inSettings;
  f.grant();
  await flow.returnedFromSettings();
  finishOpening(true);
  await allowing;
  while (flow.snapshot().busy) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(flow.snapshot().draft.step, 'finish');
  assert.equal(f.consented.has(ALICE), true);
});

test('an inherited Android grant never opts a second account in without its own Allow action', async () => {
  const f = fixture();
  const alice = f.flowFor();
  await reachDisclosure(alice);
  await alice.allowNotifications();
  f.grant();
  const restarted = f.flowFor();
  await restarted.load();
  await restarted.returnedFromSettings();
  assert.equal(restarted.snapshot().draft.step, 'disclosure');
  assert.equal(restarted.snapshot().draft.notification, 'undecided');
  assert.equal(f.consented.has(ALICE), false);
  await restarted.allowNotifications();
  assert.equal(f.consented.has(ALICE), true);
  f.setAccount(BOB);
  const bob = f.flowFor();
  await reachDisclosure(bob);
  await bob.returnedFromSettings();
  assert.equal(f.consented.has(BOB), false);
  assert.equal(bob.snapshot().draft.step, 'disclosure');
  await bob.allowNotifications();
  assert.equal(f.consented.has(BOB), true);
  assert.equal(f.opens(), 1, 'existing Android grant does not need a second settings visit');
});

test('a lost completion response is recovered from the server without a duplicate submit', async () => {
  const f = fixture({ loseFirstReply: true });
  const flow = f.flowFor(ALICE, { loadProfile: async () => {
    if (f.completion.requests.length) throw new Error('Network still down');
    return { ...f.profiles.get(ALICE) };
  } });
  await reachDisclosure(flow, 'family');
  await flow.skipNotifications();
  await flow.finish();
  assert.match(flow.snapshot().error, /could not confirm/);
  assert.equal((await f.drafts.read(ALICE)).completionPending, true);
  const afterRestart = f.flowFor();
  await afterRestart.load();
  assert.equal(afterRestart.snapshot().status, 'ready');
  assert.equal(f.completion.requests.length, 1);
});

test('an unavailable adapter and an unconfirmed receipt never open the authenticated home', async () => {
  const unavailable = createOnboardingCompletion({}, false);
  const unconfirmed = { complete: async () => ({
    status: 'submitted', receipt: {
      personal_space_id: null, shared_space_id: null, usage_intent: null, onboarding_completed_at: null,
    },
  }) };
  for (const completion of [unavailable, unconfirmed]) {
    const f = fixture();
    const flow = f.flowFor(ALICE, { completion });
    await reachDisclosure(flow);
    await flow.skipNotifications();
    await flow.finish();
    assert.equal(flow.snapshot().status, 'setup');
    assert.equal(flow.snapshot().draft.step, 'finish');
    assert.ok(flow.snapshot().error);
    assert.equal(f.profiles.get(ALICE).onboarding_completed_at, null);
  }
});

test('the production profile adapter uses get_my_profile and rejects a mismatched account', async () => {
  try {
    supabase.rpc = async (name) => {
      assert.equal(name, 'get_my_profile');
      return { data: profile(ALICE), error: null };
    };
    assert.equal((await loadOnboardingProfile(ALICE)).id, ALICE);
    await assert.rejects(loadOnboardingProfile(BOB), /could not be verified/);
  } finally {
    delete supabase.rpc;
  }
});

test('retry uses the exact same payload after an unconfirmed attempt', async () => {
  const f = fixture();
  const requests = [];
  const flow = f.flowFor(ALICE, { completion: {
    async complete(accountId, args) {
      requests.push(args);
      if (requests.length === 1) throw new Error('Request timed out before commit');
      return f.completion.complete(accountId, args);
    },
  } });
  await reachDisclosure(flow, 'roommates');
  await flow.skipNotifications();
  await Promise.all([flow.finish(), flow.finish()]);
  assert.equal(requests.length, 1);
  assert.equal(flow.snapshot().status, 'setup');
  await flow.finish();
  assert.equal(flow.snapshot().status, 'ready');
  assert.deepEqual(requests, [requests[0], requests[0]]);
});

test('a lost RPC reply can be confirmed immediately without resubmitting', async () => {
  const f = fixture({ loseFirstReply: true });
  const flow = f.flowFor();
  await reachDisclosure(flow, 'partner');
  await flow.skipNotifications();
  await flow.finish();
  assert.equal(flow.snapshot().status, 'ready');
  assert.equal(f.completion.requests.length, 1);
  assert.equal(await f.drafts.read(ALICE), null);
});

test('concurrent submissions from two clients recover the same confirmed setup', async () => {
  const f = fixture();
  const first = f.flowFor();
  const other = f.flowFor();
  await reachDisclosure(first, 'family');
  await first.skipNotifications();
  await other.load();
  await Promise.all([first.finish(), other.finish()]);
  assert.equal(first.snapshot().status, 'ready');
  assert.equal(other.snapshot().status, 'ready');
  assert.equal(f.completion.requests.length, 2);
  assert.deepEqual(f.completion.requests[0], f.completion.requests[1]);
  assert.equal(f.completion.sharedSpaces.size, 1);
});

for (const [code, message] of [
  ['MM001', /Sign in again/], ['MM004', /could not find your personal space/], ['MM040', /Check your display name/],
]) {
  test(`${code} keeps setup open with a specific recovery message`, async () => {
    const f = fixture();
    const flow = f.flowFor();
    await reachDisclosure(flow, 'family');
    await flow.skipNotifications();
    f.completion.rejectNext(code);
    await flow.finish();
    assert.equal(flow.snapshot().status, 'setup');
    assert.match(flow.snapshot().error, message);
    assert.equal((await f.drafts.read(ALICE)).completionPending, false);
    assert.equal(f.profiles.get(ALICE).onboarding_completed_at, null);
    assert.equal(f.completion.sharedSpaces.size, 0);
  });
}

test('enablement and account checks happen before any completion write', async () => {
  const calls = [];
  const transport = {
    async getSession() { calls.push('session'); return { userId: BOB, token: 'fake-account-token' }; },
    async submit() { calls.push('submit'); throw Error('unexpected completion write'); },
  };
  const args = buildCompletionArgs('Taylor', null, 'just_me', '');
  assert.deepEqual(await createOnboardingCompletion(transport, false).complete(ALICE, args), { status: 'unavailable' });
  assert.deepEqual(calls, []);
  assert.deepEqual(await createOnboardingCompletion(transport, true).complete(ALICE, args), { status: 'rejected', code: 'MM001' });
  assert.deepEqual(calls, ['session']);
});

test('the checked account token stays attached when the active session changes during dispatch', async () => {
  let account = ALICE;
  let sentToken;
  const completion = createOnboardingCompletion({
    async getSession() { return { userId: account, token: `fake-token:${account}` }; },
    async submit(args, token) {
      account = BOB;
      sentToken = token;
      return { data: {
        personal_space_id: 'personal-alice', shared_space_id: null,
        usage_intent: args.p_usage_intent, onboarding_completed_at: '2026-12-14T00:00:00Z',
      }, error: null };
    },
  }, true);
  assert.equal((await completion.complete(ALICE, buildCompletionArgs('Taylor', null, 'just_me', ''))).status, 'submitted');
  assert.equal(sentToken, `fake-token:${ALICE}`);
});

test('old local drafts are restored without retaining obsolete operation identifiers', async () => {
  const { completionPending, ...oldDraft } = { ...emptyDraft, step: 'finish', displayName: 'Taylor', usage: 'just_me' };
  const drafts = createOnboardingDraftStore({
    async getItem() { return JSON.stringify({ ...oldDraft, completionRequestId: ALICE }); },
    async setItem() {},
    async removeItem() {},
  });
  assert.deepEqual(await drafts.read(ALICE), { ...oldDraft, completionPending: false });
});

test('Not now clears prior account consent after the OS grant is revoked', async () => {
  const f = fixture();
  f.grant();
  const flow = f.flowFor();
  await reachDisclosure(flow);
  await flow.allowNotifications();
  assert.equal(f.consented.has(ALICE), true);
  f.revoke();
  await flow.back();
  await flow.skipNotifications();
  assert.equal(f.consented.has(ALICE), false);
  await flow.finish();
  assert.equal(flow.snapshot().status, 'ready');
});

for (const [mode, fail] of [
  ['a false acknowledgement', async () => false],
  ['a rejected bridge call', async () => { throw new Error('Native revocation failed'); }],
]) {
  test(`Not now stays on disclosure and retries revocation after ${mode}`, async () => {
    const f = fixture();
    f.grant();
    let failRevocation = true;
    const flow = f.flowFor(ALICE, { consent: {
      ...f.consent,
      setConsent: (accountId, allowed) => !allowed && failRevocation ? fail() : f.consent.setConsent(accountId, allowed),
    } });
    await reachDisclosure(flow);
    await flow.allowNotifications();
    assert.equal(f.consented.has(ALICE), true);
    await flow.back();
    await flow.skipNotifications();
    assert.equal(flow.snapshot().draft.step, 'disclosure');
    assert.match(flow.snapshot().error, /Tap Not now to try again/);
    assert.equal((await f.drafts.read(ALICE)).step, 'disclosure');
    await flow.finish();
    assert.equal(f.completion.requests.length, 0);

    failRevocation = false;
    await flow.skipNotifications();
    assert.equal(f.consented.has(ALICE), false);
    await flow.finish();
    assert.equal(flow.snapshot().status, 'ready');
  });
}

test('a stale settings draft cannot re-enable capture after a successful opt-out', async () => {
  const f = fixture();
  let failWrites = false;
  const flow = f.flowFor(ALICE, { drafts: {
    ...f.drafts,
    async write(accountId, draft) {
      if (failWrites) throw new Error('Secure storage unavailable');
      await f.drafts.write(accountId, draft);
    },
  } });
  await reachDisclosure(flow);
  await flow.allowNotifications();
  // Simulate a draft written by the previous build while Android settings was open.
  await f.drafts.write(ALICE, flow.snapshot().draft);
  failWrites = true;
  f.grant();
  await flow.returnedFromSettings();
  assert.equal(f.consented.has(ALICE), true);
  await flow.skipNotifications();
  assert.equal(f.consented.has(ALICE), false);
  assert.equal((await f.drafts.read(ALICE)).notification, 'awaitingSettings');

  const restarted = f.flowFor();
  await restarted.load();
  await restarted.returnedFromSettings();
  assert.equal(await f.consent.hasAndroidAccess(), true);
  assert.equal(f.consented.has(ALICE), false);
  assert.equal(restarted.snapshot().draft.notification, 'undecided');
  await restarted.skipNotifications();
  await restarted.finish();
  assert.equal(restarted.snapshot().status, 'ready');
});

test('production sends a single authorized RPC and accepts the nullable historical receipt', async () => {
  const receipt = {
    personal_space_id: 'personal-alice', shared_space_id: null,
    usage_intent: 'partner', onboarding_completed_at: '2026-12-14T00:00:00Z',
  };
  const calls = [];
  try {
    supabase.auth = { getSession: async () => ({
      data: { session: { user: { id: ALICE }, access_token: 'test-token' } }, error: null,
    }) };
    supabase.rpc = (name, args) => {
      calls.push([name, args]);
      return {
        setHeader(name, value) {
          assert.equal(name, 'Authorization');
          assert.equal(value, 'Bearer test-token');
          return this;
        },
        async abortSignal(signal) {
          assert.equal(signal.aborted, false);
          return { data: receipt, error: null };
        },
      };
    };
    const args = buildCompletionArgs('Taylor', null, 'just_me', '');
    assert.deepEqual(await onboardingCompletion.complete(ALICE, args), { status: 'submitted', receipt });
    assert.deepEqual(calls, [['complete_onboarding', {
      p_display_name: 'Taylor', p_avatar: '🙂', p_usage_intent: 'just_me',
    }]]);
  } finally {
    delete supabase.auth;
    delete supabase.rpc;
  }
});

test('validation counts Unicode code points like the migration', () => {
  const astronaut = '👩‍🚀'; // three code points, one displayed glyph
  assert.equal(validatedName(' 🪴'.trim().repeat(40), 40), '🪴'.repeat(40));
  assert.equal(validatedName('🪴'.repeat(41), 40), null);
  assert.equal(validatedName(astronaut.repeat(5) + '🌙', 16), astronaut.repeat(5) + '🌙');
  assert.equal(validatedName(astronaut.repeat(6), 16), null);
  assert.equal(validatedName('🌻'.repeat(60), 60), '🌻'.repeat(60));
  assert.equal(validatedName('🌻'.repeat(61), 60), null);
});
