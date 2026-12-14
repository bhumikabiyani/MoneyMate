// Run against the disposable Stage 5 project only. Read CLI status JSON on stdin.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { createAuthService } from '../src/services/auth.ts';
import { createOnboardingCompletion } from '../src/services/onboarding.ts';
import { createOnboardingFlow } from '../src/services/onboardingFlow.ts';
import { createOnboardingDraftStore } from '../src/services/onboardingDraft.ts';
import { createReadDatabase } from '../src/services/db.ts';
import { createScreenReads } from '../src/services/screenData.ts';
import { createRemoteSpaces } from '../src/services/remoteSpaces.ts';
import { createRemoteMembers } from '../src/services/remoteMembers.ts';
import { createWidgetAccess, createWidgetController } from '../src/services/widgetAccess.ts';
import { createInviteIntent } from '../src/navigation/inviteIntent.ts';
import { SpaceAccessError, validateSnapshot } from '../src/services/spaces.ts';

let input = '';
for await (const chunk of process.stdin) input += chunk;
const { API_URL, ANON_KEY, SERVICE_ROLE_KEY, DB_URL } = JSON.parse(input);
const db = new URL(DB_URL);
if (API_URL !== 'http://127.0.0.1:55721' || db.hostname !== '127.0.0.1' || db.port !== '55722' ||
    !ANON_KEY || !SERVICE_ROLE_KEY) throw new Error('Expected the isolated Stage 5 project.');

const edgeSources = new URL('../supabase/functions/_shared/', import.meta.url);
const { production } = await import(new URL('api.ts', edgeSources).href);
const { handler } = await import(new URL('handler.ts', edgeSources).href);
globalThis.Deno = { env: { get: (key) => ({ SUPABASE_URL: API_URL, SUPABASE_ANON_KEY: ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY })[key] } };
const services = { ...production(), expo() { throw new Error('Real push is disabled in this fixture'); } };
const actions = new Map(['create', 'preview', 'accept', 'revoke'].map((action) =>
  [`invite-${action}`, handler(action, services)]));
const fixture = createClient(API_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const check = (result) => {
  if (result.error) throw new Error(`Local request failed: ${result.error.code ?? result.error.name ?? 'unknown'}`);
  return result.data;
};

function memory() {
  const map = new Map();
  return { map, storage: {
    getItem: async (key) => map.get(key) ?? null,
    setItem: async (key, value) => { map.set(key, value); },
    removeItem: async (key) => { map.delete(key); },
  } };
}
async function launch(label) {
  const authStore = memory();
  const flags = { offline: false };
  const client = createClient(API_URL, ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: false, detectSessionInUrl: false,
      storage: authStore.storage, storageKey: 'session' },
    global: { fetch: (input, config) => {
      if (flags.offline) return Promise.resolve(new Response(null, { status: 503 }));
      const action = actions.get(String(input).split('/functions/v1/')[1]);
      return action ? action(new Request(input, config)) : fetch(input, config);
    } },
  });
  const email = `stage5-${label}-${randomUUID()}@example.test`;
  const { properties } = check(await fixture.auth.admin.generateLink({ type: 'magiclink', email }));
  const { user, session } = check(await client.auth.verifyOtp({ type: 'email', token_hash: properties.hashed_token }));
  const gate = createWidgetAccess();
  const auth = createAuthService(client, { storage: authStore.storage, storageKey: 'session', bindAccount: (id) => gate.bind(id) });
  assert.equal((await auth.start()).userId, user.id);
  const current = auth.getReadGeneration;
  const reads = createScreenReads(createReadDatabase(client, current));
  const member = createRemoteMembers(client, (id) => current(id) !== null);
  const spaces = createRemoteSpaces(client, current);
  const onBoardingDrafts = memory();
  const flow = createOnboardingFlow({
    accountId: user.id, isCurrentAccount: () => current(user.id) !== null,
    loadProfile: async () => check(await client.rpc('get_my_profile')),
    drafts: createOnboardingDraftStore(onBoardingDrafts.storage),
    completion: createOnboardingCompletion({
      async getSession() {
        const { session } = check(await client.auth.getSession());
        return session ? { userId: session.user.id, token: session.access_token } : null;
      },
      submit(args, token, signal) {
        return client.rpc('complete_onboarding', args).setHeader('Authorization', `Bearer ${token}`).abortSignal(signal);
      },
    }, true),
    consent: { supported: () => false, async hasAndroidAccess() { return false; },
      async openAndroidSettings() { return false; }, async setConsent() { return false; } },
  });

  return { id: user.id, session, client, auth, authStore, flags, reads, member, spaces, flow, gate };
}

const [owner, admin, ordinary] = await Promise.all([launch('owner'), launch('admin'), launch('member')]);
async function onboard(actor, choice, sharedName) {
  const original = (await actor.reads.workspace(actor.id)).spaces.find((space) => space.type === 'personal').id;
  await actor.flow.load();
  assert.equal(actor.flow.snapshot().status, 'setup');
  await actor.flow.profile('Synthetic member', null);
  await actor.flow.usage(choice);
  if (sharedName) await actor.flow.shared(sharedName);
  await actor.flow.skipNotifications();
  await actor.flow.finish();
  assert.equal(actor.flow.snapshot().status, 'ready');
  await actor.flow.load();
  assert.equal(actor.flow.snapshot().status, 'ready');
  const data = validateSnapshot(actor.id, await actor.reads.workspace(actor.id));
  assert.deepEqual(data.spaces.filter((space) => space.type === 'personal').map((space) => space.id), [original]);
  return data.spaces;
}

const owned = await onboard(owner, 'family', 'Synthetic family');
await onboard(admin, 'just_me');
await onboard(ordinary, 'just_me');
assert.equal(owned.find((space) => space.type === 'shared').kind, 'family');
console.log('PASS: real authenticated profile gate and idempotent onboarding preserved the personal space');

const created = await owner.spaces.create(owner.id, { p_name: 'Synthetic shared room', p_kind: 'roommates' });
const spaceId = created.id;
await owner.spaces.update(owner.id, spaceId, { name: 'Synthetic renamed room', kind: 'friends' });
const invite = await owner.member.createInvite(owner.id, { space_id: spaceId, role: 'admin' });
const unused = await owner.member.createInvite(owner.id, { space_id: spaceId, role: 'member' });
assert.equal((await owner.member.listInvites(owner.id, { p_space_id: spaceId })).length, 2);
await owner.member.revokeInvite(owner.id, { invitation_id: unused.invitation_id });
await assert.rejects(ordinary.member.previewInvite(ordinary.id, { code: unused.code }), { code: 'invitation_revoked' });

const intent = createInviteIntent();
intent.receiveUrl(invite.link);
intent.setAccount(admin.id);
const { credential } = intent.snapshot();
assert.equal((await admin.member.previewInvite(admin.id, credential)).space_name, 'Synthetic renamed room');
await assert.rejects(admin.reads.canOpenSpace(admin.id, spaceId), SpaceAccessError);
assert.equal((await admin.member.acceptInvite(admin.id, credential)).role, 'admin');
assert.equal(await admin.reads.canOpenSpace(admin.id, spaceId), true);
await assert.rejects(admin.member.acceptInvite(admin.id, credential), { code: 'invitation_used' });
intent.setAccount(ordinary.id);
assert.equal(intent.snapshot(), null);

await assert.rejects(admin.member.createInvite(admin.id, { space_id: spaceId, role: 'admin' }), { code: 'forbidden_role' });
const issued = await admin.member.createInvite(admin.id, { space_id: spaceId, role: 'member' });
await ordinary.member.acceptInvite(ordinary.id, { code: issued.code });
await assert.rejects(admin.member.changeRole(admin.id, { p_space_id: spaceId, p_user_id: ordinary.id, p_role: 'owner' }),
  { code: 'forbidden_role' });
await assert.rejects(ordinary.spaces.update(ordinary.id, spaceId, { name: 'Unauthorized' }), SpaceAccessError);
await owner.member.changeRole(owner.id, { p_space_id: spaceId, p_user_id: admin.id, p_role: 'owner' });
const members = (await admin.reads.details(admin.id, spaceId)).memberships;
assert.equal(members.find((member) => member.user_id === owner.id).role, 'admin');
assert.deepEqual(members.filter((member) => member.role === 'owner').map((member) => member.user_id), [admin.id]);
console.log('PASS: live create, rename, invitation preview/confirm/revoke, role restrictions and ownership transfer');

const widgets = memory();
const widget = createWidgetController(ordinary.gate, widgets.storage,
  async () => ordinary.auth.getReadGeneration(ordinary.id) === null ? null : ordinary.id,
  ordinary.reads.widgetSpaces, ordinary.reads.widgetBalance);
assert.ok((await widget.choices()).spaces.some((space) => space.id === spaceId));
assert.ok(await widget.select(6, ordinary.id, spaceId));
assert.equal((await widget.read(6)).space.id, spaceId);
ordinary.flags.offline = true;
assert.equal(await widget.read(6), null);
ordinary.flags.offline = false;
assert.equal((await widget.read(6)).space.id, spaceId);

await owner.member.removeMember(owner.id, { p_space_id: spaceId, p_user_id: ordinary.id });
assert.equal(await widget.read(6), null);
assert.equal(widgets.map.size, 0);
await assert.rejects(ordinary.reads.details(ordinary.id, spaceId), SpaceAccessError);

await admin.spaces.update(admin.id, spaceId, { archived_at: new Date().toISOString() });
assert.equal((await owner.reads.details(owner.id, spaceId)).space.is_archived, true);
assert.ok(!(await owner.reads.widgetSpaces(owner.id)).some((space) => space.id === spaceId));
await admin.spaces.update(admin.id, spaceId, { archived_at: null });
await owner.spaces.leave(owner.id, { p_space_id: spaceId });
await assert.rejects(owner.reads.canOpenSpace(owner.id, spaceId), SpaceAccessError);
assert.equal((await admin.reads.details(admin.id, spaceId)).memberships.find((row) => row.user_id === owner.id).status, 'left');
console.log('PASS: widget live balance access, offline neutral fallback, revoked access, archive/restore and leave');

const ordinaryPersonal = (await ordinary.reads.widgetSpaces(ordinary.id))[0];
assert.ok(await widget.select(7, ordinary.id, ordinaryPersonal.id));
const events = [];
ordinary.gate.subscribe((mode) => events.push(mode));
assert.ok((await ordinary.auth.signOut()).ok);
assert.equal(await ordinary.authStore.storage.getItem('session'), null);
assert.equal(await widget.read(7), null);
assert.ok(events.includes('neutral'));
check(await ordinary.client.auth.setSession(admin.session));
await ordinary.auth.getSession();
assert.equal(ordinary.auth.getState().userId, admin.id);
assert.equal(await widget.read(7), null);
for (const actor of [owner, admin, ordinary]) actor.auth.stop();
console.log('PASS: sign-out clears credentials and neutralizes the widget, with no access after switching accounts');
