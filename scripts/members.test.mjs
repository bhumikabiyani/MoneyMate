import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { appLink, parseDeepLink } from '../src/navigation/deepLinks.ts';
import { createInviteIntent } from '../src/navigation/inviteIntent.ts';
import { createInviteReview } from '../src/services/inviteReview.ts';
import { InvitationError, invitationError, invitationErrorMessage, normalizeInviteCode } from '../src/services/invitations.ts';
import { memberName, memberPermissions } from '../src/services/memberPermissions.ts';
import { createSpaceFixture } from '../src/services/spaceFixtures.ts';
import { createRemoteMembers } from '../src/services/remoteMembers.ts';
import { invitationShareStatus, sharePendingInvitation } from '../src/services/invitationSharing.ts';
import { normalizeInviteHost, tokenFromHttpsInvite, tokenFromInstallReferrer } from '../src/navigation/inviteLinks.ts';
import { INSTALL_REFERRER_KEY, recoverInstallInvite } from '../src/services/installReferrer.ts';
import { accessReaction, accessSignature, checkSpaceAccess, watchesAccess, watchSpaceAccess, ACCESS_CHECK_MS } from '../src/services/accessWatch.ts';
import { SpaceAccessError } from '../src/services/spaces.ts';

const account = 'fixture-account';
const other = 'other-account';
const house = 'sample-household';
const trip = 'sample-trip';
const friends = 'sample-friends';
const home = 'sample-personal';
const archived = 'sample-archived';
const riley = 'sample-riley';
const sam = 'sample-sam';
const former = 'sample-jamie';
const token = 'J'.repeat(43);
const link = appLink(`invite/${token}`);
const entry = { code: 'JUNN-2345' };
const expiry = '2027-01-02T00:00:00Z';
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const codeIs = (code) => (error) => error instanceof InvitationError && error.code === code;

describe('shared-space roles', () => {
  test('owner can transfer ownership and change roles, admin can remove only members, member can only leave', async () => {
    const workspace = createSpaceFixture(account);
    const data = await workspace.load(account);
    for (const [spaceId, role, invite, inviteAdmin] of [[house, 'owner', true, true], [trip, 'admin', true, false], [friends, 'member', false, false]]) {
      const space = data.spaces.find((row) => row.id === spaceId);
      const permissions = memberPermissions(space, data.memberships, account);
      assert.equal(permissions.role, role);
      assert.equal(permissions.canInvite, invite);
      assert.equal(permissions.canInviteAdmin, inviteAdmin);
      assert.equal(permissions.canLeave, role !== 'owner');
    }
    const { members } = workspace;
    await assert.rejects(members.changeRole(account, { p_space_id: trip, p_user_id: riley, p_role: 'owner' }), codeIs('forbidden_role'));
    await assert.rejects(members.removeMember(account, { p_space_id: trip, p_user_id: riley }), codeIs('forbidden_role'));
    await assert.rejects(members.changeRole(account, { p_space_id: house, p_user_id: account, p_role: 'admin' }), codeIs('forbidden_role'));
    await members.changeRole(account, { p_space_id: house, p_user_id: sam, p_role: 'admin' });
    await members.changeRole(account, { p_space_id: house, p_user_id: sam, p_role: 'member' });
    await members.changeRole(account, { p_space_id: house, p_user_id: riley, p_role: 'owner' });
    const refreshed = await workspace.load(account);
    assert.deepEqual(refreshed.memberships.filter((row) => row.space_id === house && row.role === 'owner').map((row) => row.user_id), [riley]);
    assert.equal(refreshed.memberships.find((row) => row.space_id === house && row.user_id === account).role, 'admin');
    await assert.rejects(members.changeRole(account, { p_space_id: house, p_user_id: sam, p_role: 'admin' }), codeIs('forbidden_role'));
    await members.removeMember(account, { p_space_id: house, p_user_id: sam });
    assert.equal((await workspace.load(account)).memberships.find((row) => row.space_id === house && row.user_id === sam).status, 'removed');
    await assert.rejects(members.removeMember(account, { p_space_id: house, p_user_id: sam }), codeIs('member_not_found'));
  });

  test('owner can remove an admin, but former members and self are ineligible', async () => {
    const workspace = createSpaceFixture(account);
    await assert.rejects(workspace.members.removeMember(account, { p_space_id: house, p_user_id: former }), codeIs('member_not_found'));
    await assert.rejects(workspace.members.removeMember(account, { p_space_id: house, p_user_id: account }), codeIs('forbidden_role'));
    await workspace.members.removeMember(account, { p_space_id: house, p_user_id: riley });
    assert.equal((await workspace.load(account)).memberships.find((row) => row.space_id === house && row.user_id === riley).status, 'removed');
  });

  test('personal and cross-account actions are refused and former/deleted names have safe fallbacks', async () => {
    const workspace = createSpaceFixture(account);
    const { members } = workspace;
    await assert.rejects(members.listInvites(account, { p_space_id: home }), codeIs('personal_space_restricted'));
    await assert.rejects(members.listInvites(other, { p_space_id: house }), codeIs('not_authenticated'));
    await assert.rejects(workspace.leave(account, { p_space_id: home }), /personal space/);
    await assert.rejects(workspace.leave(account, { p_space_id: house }), /Transfer ownership/);
    assert.equal(memberName(undefined, 'left'), 'Former member');
    assert.equal(memberName({ display_name: 'Old name', avatar: '🙂', deleted_at: expiry }, 'removed'), 'Deleted user');
    assert.equal(memberName({ display_name: 'Jamie' }, 'left'), 'Jamie');
  });
});

describe('invitation fixtures', () => {
  test('owner and admin can create, list and revoke with the contract’s role restrictions', async () => {
    const { members } = createSpaceFixture(account);
    const ownerInvite = await members.createInvite(account, { space_id: house, role: 'admin' });
    assert.equal(parseDeepLink(ownerInvite.link)?.type, 'invite');
    assert.equal(normalizeInviteCode(ownerInvite.code), ownerInvite.code);
    const adminInvite = await members.createInvite(account, { space_id: trip, role: 'member' });
    await assert.rejects(members.createInvite(account, { space_id: trip, role: 'admin' }), codeIs('forbidden_role'));
    await assert.rejects(members.createInvite(account, { space_id: friends, role: 'member' }), codeIs('forbidden_role'));
    await assert.rejects(members.listInvites(account, { p_space_id: friends }), codeIs('forbidden_role'));
    const [pending] = await members.listInvites(account, { p_space_id: trip });
    assert.deepEqual(Object.keys(pending).sort(), ['created_at', 'created_by', 'expires_at', 'id', 'invited_role']);
    assert.equal(pending.id, adminInvite.invitation_id);
    await assert.rejects(members.revokeInvite(other, { invitation_id: pending.id }), codeIs('not_authenticated'));
    await members.revokeInvite(account, { invitation_id: pending.id });
    await members.revokeInvite(account, { invitation_id: pending.id });
    assert.deepEqual(await members.listInvites(account, { p_space_id: trip }), []);
  });

  test('archived spaces reject creation while managers can list and revoke existing invitations', async () => {
    const workspace = createSpaceFixture(account);
    await assert.rejects(workspace.members.createInvite(account, { space_id: archived, role: 'member' }), codeIs('space_archived'));
    const invitation = await workspace.members.createInvite(account, { space_id: house, role: 'member' });
    await workspace.update(account, house, { archived_at: expiry });
    assert.equal((await workspace.members.listInvites(account, { p_space_id: house })).length, 1);
    await workspace.members.revokeInvite(account, { invitation_id: invitation.invitation_id });
    assert.deepEqual(await workspace.members.listInvites(account, { p_space_id: house }), []);
  });

  test('joining needs an explicit acceptance and token and code redeem the same invitation only once', async () => {
    const workspace = createSpaceFixture(account);
    const { members } = workspace;
    const preview = await members.previewInvite(account, { code: 'junn2345' });
    assert.equal(preview.role, 'member');
    assert.equal(preview.space_name, 'Sample holiday');
    assert.equal((await workspace.load(account)).spaces.length, 5);
    const joined = await members.acceptInvite(account, { token });
    assert.equal(joined.space_id, 'sample-invited-space');
    const data = await workspace.load(account);
    assert.equal(data.spaces.length, 6);
    assert.equal(data.memberships.filter((row) => row.space_id === joined.space_id && row.user_id === account).length, 1);
    await assert.rejects(members.acceptInvite(account, entry), codeIs('invitation_used'));
  });

  test('preview and accept distinguish invalid, expired, used, revoked and already-member invitations', async () => {
    const workspace = createSpaceFixture(account);
    const { members } = workspace;
    for (const [code, error] of [
      ['WRNG-2345', 'invitation_invalid'], ['PAST-2345', 'invitation_expired'],
      ['USED-2345', 'invitation_used'], ['GANE-2345', 'invitation_revoked'], ['XXXX-0000', 'invalid_input'],
    ]) {
      await assert.rejects(members.previewInvite(account, { code }), codeIs(error));
      await assert.rejects(members.acceptInvite(account, { code }), codeIs(error));
    }
    const own = await members.createInvite(account, { space_id: house, role: 'member' });
    await assert.rejects(members.previewInvite(account, { code: own.code }), codeIs('already_member'));
    await assert.rejects(members.previewInvite(account, { token, code: entry.code }), codeIs('invalid_input'));
    await assert.rejects(members.previewInvite(other, entry), codeIs('not_authenticated'));
  });

  test('losing invitation permission revokes pending access and leaving removes membership data', async () => {
    const workspace = createSpaceFixture(account);
    const { members } = workspace;
    const adminInvite = await members.createInvite(account, { space_id: house, role: 'admin' });
    const memberInvite = await members.createInvite(account, { space_id: house, role: 'member' });
    await members.changeRole(account, { p_space_id: house, p_user_id: riley, p_role: 'owner' });
    assert.deepEqual((await members.listInvites(account, { p_space_id: house })).map((row) => row.id), [memberInvite.invitation_id]);
    await assert.rejects(members.previewInvite(account, { code: adminInvite.code }), codeIs('invitation_revoked'));
    await workspace.leave(account, { p_space_id: house });
    await assert.rejects(members.listInvites(account, { p_space_id: house }), codeIs('not_member'));
    await assert.rejects(members.revokeInvite(account, { invitation_id: memberInvite.invitation_id }), codeIs('invitation_invalid'));
    assert.ok(!(await workspace.load(account)).spaces.some((row) => row.id === house));
  });
});

describe('invitation sharing verification', () => {
  test('after a workspace refresh, a revoked invitation is hidden and cannot open the native share sheet', async () => {
    const workspace = createSpaceFixture(account);
    const { members } = workspace;
    const invitation = await members.createInvite(account, { space_id: house, role: 'member' });
    const created = { invitation, role: 'member', verifyFrom: 1 };
    const pending = () => members.listInvites(account, { p_space_id: house });
    assert.equal(invitationShareStatus(created, { sequence: 1, rows: await pending() }), 'pending');

    await members.revokeInvite(account, { invitation_id: invitation.invitation_id });
    await workspace.load(account);
    const refreshed = { sequence: 2, rows: await pending() };
    const opens = [];
    assert.equal(invitationShareStatus(created, refreshed), 'missing');
    assert.equal(await sharePendingInvitation(created, {
      isAuthorized: () => true,
      verifyPending: async () => refreshed,
      share: async (message) => opens.push(message),
    }), 'missing');
    assert.deepEqual(opens, []);
  });

  test('a same-scope workspace refresh during creation can verify and share the delayed receipt', async () => {
    const workspace = createSpaceFixture(account);
    const { members } = workspace;
    const response = deferred();
    const pending = () => members.listInvites(account, { p_space_id: house });
    const creating = members.createInvite(account, { space_id: house, role: 'member' }).then(async (receipt) => {
      await response.promise;
      return { invitation: receipt, role: 'member', verifyFrom: 2 };
    });
    await workspace.load(account);
    const beforeReceipt = { sequence: 1, rows: await pending() };
    response.resolve();
    const created = await creating;
    const opens = [];
    assert.equal(invitationShareStatus(created, beforeReceipt), 'unverified');
    assert.equal(invitationShareStatus(created, null), 'unverified');
    await sharePendingInvitation(created, {
      isAuthorized: () => true,
      verifyPending: async () => null,
      share: async (message) => opens.push(message),
    });
    assert.equal(opens.length, 0);
    await sharePendingInvitation(created, {
      isAuthorized: () => true,
      verifyPending: async () => ({ sequence: 2, rows: await pending() }),
      share: async (message) => opens.push(message),
    });
    assert.equal(opens.length, 1);
    assert.ok(opens[0].includes(created.invitation.link));
  });

  test('authorization lost during verification prevents native sharing', async () => {
    const { members } = createSpaceFixture(account);
    const invitation = await members.createInvite(account, { space_id: house, role: 'member' });
    const proof = { sequence: 1, rows: await members.listInvites(account, { p_space_id: house }) };
    const waiting = deferred();
    let authorized = true;
    let opens = 0;
    const sharing = sharePendingInvitation({ invitation, role: 'member', verifyFrom: 1 }, {
      isAuthorized: () => authorized,
      verifyPending: () => waiting.promise,
      share: async () => { opens++; },
    });
    authorized = false;
    waiting.resolve(proof);
    await sharing;
    assert.equal(opens, 0);
  });
});

describe('invitation URLs and authentication intent', () => {
  test('only strict MoneyMate invite links with a complete URL-safe token are parsed', () => {
    assert.deepEqual(parseDeepLink(link), { type: 'invite', token });
    assert.deepEqual(parseDeepLink(link.replace('moneymateapp', 'MONEYMATEAPP')), { type: 'invite', token });
    for (const url of [undefined, '', appLink('invite/abc'), appLink('invite/' + 'a'.repeat(44)), link + '\n',
      link + '?account=other', link + '#other', link + '/extra', link.replace('moneymateapp:', 'moneymate:'), link.replace(token, '%2F')]) {
      assert.equal(parseDeepLink(url), null, String(url).replace(token, '<fixture>'));
    }
    assert.equal(normalizeInviteCode(' junn2345 '), 'JUNN-2345');
    assert.equal(normalizeInviteCode('JOIN-2345'), null);
  });

  test('cold-start and signed-out links wait for the first account and cannot cross an account switch', () => {
    const intent = createInviteIntent();
    const revision = intent.initialRevision();
    intent.receiveUrl(link, revision);
    const pending = intent.snapshot();
    assert.equal(pending.accountId, null);
    intent.setAccount(account);
    assert.equal(intent.snapshot().id, pending.id);
    assert.equal(intent.snapshot().accountId, account);
    intent.receiveUrl(link);
    assert.equal(intent.snapshot().id, pending.id, 'duplicate initial/live URL does not restart preview');
    intent.setAccount(null);
    assert.equal(intent.snapshot(), null);
    intent.setAccount(other);
    intent.receiveUrl(link, revision);
    assert.equal(intent.snapshot(), null, 'an initial URL from the previous account is stale');
    intent.receiveUrl(link);
    assert.equal(intent.snapshot().accountId, other, 'a newly opened link belongs to the current account');
  });

  test('a delayed cold-start result cannot replace a newly opened link or a manual entry', () => {
    const intent = createInviteIntent();
    const original = intent.initialRevision();
    intent.setAccount(account);
    intent.queue(entry);
    intent.receiveUrl(link, original);
    assert.deepEqual(intent.snapshot().credential, entry);
    intent.dismiss(intent.snapshot().id);
    intent.receiveUrl(link, original);
    assert.equal(intent.snapshot(), null);
  });
});

describe('invitation review and retries', () => {
  test('review waits for onboarding and a preview alone cannot accept an invitation', async () => {
    const workspace = createSpaceFixture(account);
    let ready = false;
    const review = createInviteReview({ accountId: account, credential: entry, adapter: workspace.members, canContinue: () => ready });
    await review.preview();
    await review.accept();
    assert.equal(review.snapshot().status, 'idle');
    ready = true;
    await review.preview();
    assert.equal(review.snapshot().status, 'review');
    assert.equal((await workspace.load(account)).spaces.length, 5);
    assert.equal((await review.accept()).role, 'member');
  });

  test('duplicate preview/accept taps are ignored, and an account switch discards late responses', async () => {
    const workspace = createSpaceFixture(account);
    let current = true;
    let previews = 0;
    let accepts = 0;
    const waitingPreview = deferred();
    const waitingAccept = deferred();
    const review = createInviteReview({ accountId: account, credential: entry, canContinue: () => current, adapter: {
      previewInvite: () => { previews++; return waitingPreview.promise; },
      acceptInvite: () => { accepts++; return waitingAccept.promise; },
    } });
    const loading = review.preview();
    await review.preview();
    assert.equal(previews, 1);
    current = false;
    waitingPreview.resolve(await workspace.members.previewInvite(account, entry));
    await loading;
    assert.notEqual(review.snapshot().status, 'review');

    current = true;
    review.cancel();
    await review.preview();
    const accepting = review.accept();
    await review.accept();
    assert.equal(accepts, 1);
    current = false;
    waitingAccept.resolve({ space_id: 'late-response', role: 'member' });
    assert.equal(await accepting, null);
    assert.notEqual(review.snapshot().status, 'joined');
  });

  test('lost acceptance result can replay the same code without claiming success from a used response', async () => {
    const workspace = createSpaceFixture(account);
    let attempts = 0;
    const review = createInviteReview({ accountId: account, credential: entry, canContinue: () => true, adapter: {
      previewInvite: workspace.members.previewInvite,
      async acceptInvite(id, credential) {
        assert.deepEqual(credential, entry);
        attempts++;
        await workspace.members.acceptInvite(id, credential);
        throw new InvitationError('unavailable');
      },
    } });
    await review.preview();
    assert.equal(await review.accept(), null);
    assert.equal(review.snapshot().uncertain, true);
    assert.equal(await review.accept(), null);
    assert.equal(attempts, 2);
    assert.equal(review.snapshot().status, 'error');
    assert.match(review.snapshot().message, /Check your spaces/);
    assert.equal((await workspace.load(account)).spaces.length, 6);
  });

  test('a failed preview exposes retry without exposing server error text or credentials', async () => {
    let online = false;
    const workspace = createSpaceFixture(account);
    const review = createInviteReview({ accountId: account, credential: { token }, canContinue: () => true, adapter: {
      ...workspace.members,
      async previewInvite(...args) {
        if (!online) throw new Error(`Request failed with raw URL ${link}`);
        return workspace.members.previewInvite(...args);
      },
    } });
    await review.preview();
    assert.equal(review.snapshot().retryable, true);
    assert.ok(!review.snapshot().message.includes(token));
    online = true;
    await review.preview();
    assert.equal(review.snapshot().status, 'review');
  });
});

describe('hosted adapter wire contract', () => {
  const uuid = '98765432-1111-4111-8111-123456789abc';
  const preview = { space_name: 'Fixture space', space_kind: 'family', role: 'member', member_count: 2,
    expires_at: expiry, invited_by: { display_name: null, avatar: null } };
  const session = { user: { id: account }, access_token: 'fake-account-token' };
  function clientWith({ invoke, onRpc = () => ({ data: [], error: null }) }) {
    return {
      auth: { getSession: async () => ({ data: { session }, error: null }) },
      functions: { invoke },
      rpc(name, args) {
        return { setHeader(key, value) {
          assert.equal(key, 'Authorization');
          assert.equal(value, 'Bearer fake-account-token');
          return { abortSignal: () => name === 'list_space_invitations' ? {
            order() { return this; },
            range(from, to) { return Promise.resolve(onRpc(name, args, { from, to })); },
          } : Promise.resolve(onRpc(name, args)) };
        } };
      },
    };
  }

  test('uses the four Edge Functions and documented RPC names with pinned auth and minimal payloads', async () => {
    const calls = [];
    const adapter = createRemoteMembers(clientWith({
      async invoke(name, options) {
        assert.equal(options.headers.Authorization, 'Bearer fake-account-token');
        calls.push([name, options.body]);
        const data = { 'invite-create': { invitation_id: uuid, link, code: entry.code, expires_at: expiry },
          'invite-preview': preview, 'invite-accept': { space_id: uuid, role: 'member' }, 'invite-revoke': { revoked: true } };
        return { data: data[name], error: null };
      },
      onRpc(name, args) { calls.push([name, args]); return { data: [], error: null }; },
    }), (id) => id === account);
    assert.equal((await adapter.createInvite(account, { space_id: uuid, role: 'member' })).link, link);
    assert.deepEqual(await adapter.previewInvite(account, { code: 'junn2345' }), preview);
    assert.equal((await adapter.acceptInvite(account, { token })).space_id, uuid);
    await adapter.revokeInvite(account, { invitation_id: uuid });
    await adapter.listInvites(account, { p_space_id: uuid });
    await adapter.changeRole(account, { p_space_id: uuid, p_user_id: uuid, p_role: 'owner' });
    await adapter.removeMember(account, { p_space_id: uuid, p_user_id: uuid });
    assert.deepEqual(calls, [
      ['invite-create', { space_id: uuid, role: 'member' }], ['invite-preview', entry], ['invite-accept', { token }],
      ['invite-revoke', { invitation_id: uuid }], ['list_space_invitations', { p_space_id: uuid }],
      ['change_role', { p_space_id: uuid, p_user_id: uuid, p_role: 'owner' }], ['remove_member', { p_space_id: uuid, p_user_id: uuid }],
    ]);
  });

  test('maps edge errors without exposing the server message and refuses a different account', async () => {
    let calls = 0;
    const adapter = createRemoteMembers(clientWith({ async invoke() {
      calls++;
      return { data: null, error: { context: new Response(JSON.stringify({ error: { code: 'invitation_expired', message: link } }), { status: 410 }) } };
    } }), () => true);
    await assert.rejects(adapter.previewInvite(account, { token }), (error) => codeIs('invitation_expired')(error) && !error.message.includes(token));
    await assert.rejects(adapter.previewInvite(other, { token }), codeIs('not_authenticated'));
    assert.equal(calls, 1);
    assert.equal(invitationError('MM003').code, 'forbidden_role');
    assert.equal(invitationError(null, 401).code, 'not_authenticated');
    assert.ok(!invitationErrorMessage(new Error(link)).includes(token));
  });

  test('accepts a null space kind in preview while rejecting unknown or missing kinds', async () => {
    let data = { ...preview, space_kind: null };
    const adapter = createRemoteMembers(clientWith({ async invoke() { return { data, error: null }; } }), () => true);
    assert.deepEqual(await adapter.previewInvite(account, entry), data);
    data = { ...preview, space_kind: 'unknown' };
    await assert.rejects(adapter.previewInvite(account, entry), codeIs('unavailable'));
    delete data.space_kind;
    await assert.rejects(adapter.previewInvite(account, entry), codeIs('unavailable'));
  });

  test('pending invites page in order and return each invitation once', async () => {
    const pages = [];
    const item = { invited_role: 'member', created_at: expiry, expires_at: expiry, created_by: uuid };
    const adapter = createRemoteMembers(clientWith({
      invoke() { throw new Error('Pending invitations use an RPC'); },
      onRpc(_name, _args, range) {
        pages.push(range);
        const data = range.from === 0 ? Array.from({ length: 200 }, (_, i) => ({ ...item, id: String(i) }))
          : [{ ...item, id: '199' }, { ...item, id: '200' }];
        return { data, error: null };
      },
    }), () => true);
    assert.equal((await adapter.listInvites(account, { p_space_id: uuid })).length, 201);
    assert.deepEqual(pages, [{ from: 0, to: 199 }, { from: 200, to: 399 }]);
  });

  test('malformed receipts and authorization changes during a request discard the response', async () => {
    const request = deferred();
    let current = true;
    const badAdapter = createRemoteMembers(clientWith({ async invoke() {
      return { data: { invitation_id: uuid, link: 'https://example.invalid/', code: entry.code, expires_at: expiry }, error: null };
    } }), () => true);
    await assert.rejects(badAdapter.createInvite(account, { space_id: uuid, role: 'member' }), codeIs('unavailable'));

    const started = deferred();
    const adapter = createRemoteMembers(clientWith({ invoke() { started.resolve(); return request.promise; } }), () => current);
    const pending = adapter.previewInvite(account, entry);
    await started.promise;
    current = false;
    request.resolve({ data: preview, error: null });
    await assert.rejects(pending, codeIs('not_authenticated'));
  });
});

describe('https invitation links (#44)', () => {
  const host = 'invite.example.com';
  const httpsLink = `https://${host}/invite/${token}`;
  const earlierLink = `https://${host}/invite#${token}`;

  test('an https link on the configured host opens the same invitation as the app link', () => {
    assert.deepEqual(parseDeepLink(httpsLink, host), { type: 'invite', token });
    assert.deepEqual(parseDeepLink(`${httpsLink}/`, host), { type: 'invite', token });
    assert.deepEqual(parseDeepLink(`https://INVITE.example.com/invite/${token}`, host), { type: 'invite', token });
    assert.deepEqual(parseDeepLink(link, host), parseDeepLink(httpsLink, host));
  });

  test('links shared before the path form still open', () => {
    assert.deepEqual(parseDeepLink(earlierLink, host), { type: 'invite', token });
    assert.deepEqual(parseDeepLink(`https://INVITE.example.com/invite/#${token}`, host), { type: 'invite', token });
  });

  test('other hosts, plain http, tokens in the query and malformed tokens are ignored', () => {
    for (const url of [
      `https://evil.example.com/invite/${token}`, `http://${host}/invite/${token}`, `https://${host}/invite/${token}/x`,
      `https://${host}/invite?t=${token}`, `https://${host}/invite/${token}x`, `https://${host}/invite/short`,
      `https://${host}/invite/${token}?x=1`, `https://${host}/invite/${token}#${token}`,
      `https://user@${host}/invite/${token}`, `https://${host}:8443/invite/${token}`, `https://${host}/invites/${token}`,
      `https://evil.example.com/invite#${token}`, `https://${host}/invite#${token}x`, `https://${host}/invite#short`,
    ]) assert.equal(parseDeepLink(url, host), null, url);
    assert.equal(parseDeepLink(httpsLink, null), null, 'a build without an invite host ignores https links');
    assert.equal(tokenFromHttpsInvite(httpsLink, null), null);
  });

  test('a shared invitation uses the https link when the build has a host, and the app link otherwise', async () => {
    const created = { invitation: { invitation_id: 'id', link, code: 'JUNN-2345', expires_at: '2999-01-01T00:00:00Z' },
      role: 'member', verifyFrom: 1 };
    const read = { sequence: 1, rows: [{ id: 'id', invited_role: 'member' }] };
    const share = async (inviteHost) => {
      const messages = [];
      await sharePendingInvitation(created, { isAuthorized: () => true, verifyPending: async () => read,
        share: async (message) => { messages.push(message); } }, inviteHost);
      return messages[0];
    };
    assert.equal(await share(host), `Join my MoneyMate space!\n\n${httpsLink}\n\nInvitation code: JUNN-2345`);
    assert.equal(await share(null), `Join my MoneyMate space!\n\n${link}\n\nInvitation code: JUNN-2345`);
  });

  test('the install referrer gives back the token from the Play redirect, and nothing else', () => {
    assert.equal(tokenFromInstallReferrer(`invite=${token}`), token);
    assert.equal(tokenFromInstallReferrer(`utm_source=x&invite=${token}&utm_medium=y`), token);
    assert.equal(tokenFromInstallReferrer(`invite%3D${token}`), token);
    for (const value of [null, undefined, '', 'utm_source=google-play&utm_medium=organic', `invite=${token}x`, 'invite=short',
      `invitation=${token}`, `invite=${token}`.padStart(2100, 'x'), '%E0%A4%A']) assert.equal(tokenFromInstallReferrer(value), null, String(value));
  });

  test('an install from an invitation opens it once, and a link that opened the app wins', async () => {
    const stored = new Map();
    const storage = { getItem: async (k) => stored.get(k) ?? null, setItem: async (k, v) => { stored.set(k, v); } };
    let reads = 0;
    const play = (referrer) => ({ platform: 'android', storage, read: async () => { reads++; return referrer; } });

    assert.equal(await recoverInstallInvite(play(`invite=${token}`)), token);
    assert.equal(stored.get(INSTALL_REFERRER_KEY), '1', 'only a marker is kept, never the token');
    assert.equal(await recoverInstallInvite(play(`invite=${token}`)), null, 'never twice');
    assert.equal(reads, 1);

    // Organic installs, other platforms and a failing read.
    stored.clear();
    assert.equal(await recoverInstallInvite(play('utm_source=google-play')), null);
    assert.equal(await recoverInstallInvite({ ...play(`invite=${token}`), platform: 'ios' }), null);
    stored.clear();
    assert.equal(await recoverInstallInvite({ ...play(''), read: async () => { throw new Error('play services'); } }), null);
    assert.equal(stored.has(INSTALL_REFERRER_KEY), false, 'a failed read is tried again next launch');
    assert.equal(await recoverInstallInvite({ ...play(`invite=${token}`), storage: { ...storage, setItem: async () => { throw new Error('disk'); } } }),
      null, 'unless it is remembered first, it is not used');

    // Two callers at once read Play once.
    stored.clear(); reads = 0;
    const both = await Promise.all([recoverInstallInvite(play(`invite=${token}`)), recoverInstallInvite(play(`invite=${token}`))]);
    assert.deepEqual(both, [token, token]);
    assert.equal(reads, 1);

    // The intent: a recovered token queues the usual review, but not over a link.
    const intent = createInviteIntent();
    let revision = intent.initialRevision();
    intent.receiveToken(token, revision);
    assert.deepEqual(intent.snapshot().credential, { token });
    const other = 'K'.repeat(43);
    revision = intent.initialRevision();
    intent.receiveUrl(appLink(`invite/${other}`));
    intent.receiveToken(token, revision);
    assert.deepEqual(intent.snapshot().credential, { token: other });
    intent.receiveToken('bad', undefined);
    assert.deepEqual(intent.snapshot().credential, { token: other });
  });

  test('the host setting must be a bare hostname', () => {
    assert.equal(normalizeInviteHost(undefined), null);
    assert.equal(normalizeInviteHost('  '), null);
    assert.equal(normalizeInviteHost(' Invite.Example.COM '), host);
    for (const bad of ['https://invite.example.com', 'invite.example.com/invite', 'invite.example.com:443', 'localhost', 'exa mple.com', '-a.example.com'])
      assert.throws(() => normalizeInviteHost(bad), /must be a hostname/, bad);
  });
});

describe('a removed member whose space is open (#45)', () => {
  const personal = { id: 'personal', is_archived: false };
  const household = { id: 'household', is_archived: false };

  function clock() {
    const queue = [];
    return {
      timers: { set: (run, ms) => { queue.push({ run, ms }); return queue.length; }, clear: (handle) => { queue[handle - 1] = null; } },
      pending: () => queue.filter(Boolean).length,
      async tick() {
        const index = queue.findIndex(Boolean);
        const next = queue[index];
        queue[index] = null;
        next.run();
        for (let i = 0; i < 5; i++) await Promise.resolve();
        return next.ms;
      },
    };
  }

  test('access is compared by space and archive state, not order', async () => {
    const listed = accessSignature([personal, household]);
    assert.equal(accessSignature([household, personal]), listed);
    assert.equal(await checkSpaceAccess(listed, async () => [household, personal]), 'same');
    assert.deepEqual(await checkSpaceAccess(listed, async () => [personal]), { lost: ['household'], denied: false });
    assert.deepEqual(await checkSpaceAccess(listed, async () => [personal, { ...household, is_archived: true }]), { lost: [], denied: false });
    assert.deepEqual(await checkSpaceAccess(listed, async () => [personal, household, { id: 'trip', is_archived: false }]),
      { lost: [], denied: false });
    assert.deepEqual(await checkSpaceAccess(listed, async () => { throw new SpaceAccessError('Space access changed.'); }),
      { lost: ['household', 'personal'], denied: true });
    assert.equal(await checkSpaceAccess(listed, async () => { throw new Error('Network request failed'); }), 'unknown');
  });

  test('losing a shared space while it is open reloads the workspace without a manual refresh', async () => {
    const time = clock();
    let server = [personal, household];
    let reloads = 0;
    const changes = [];
    const stop = watchSpaceAccess({ listed: accessSignature([personal, household]), probe: async () => server,
      isActive: () => true, onChange: (change) => { reloads++; changes.push(change); }, timers: time.timers });
    assert.equal(await time.tick(), ACCESS_CHECK_MS);
    assert.equal(reloads, 0);
    server = [personal]; // the owner removed this account
    await time.tick();
    assert.equal(reloads, 1);
    assert.equal(accessReaction(changes[0], 'household'), 'drop', 'the open space is gone: clear it now');
    assert.equal(time.pending(), 0, 'one reload, then the next workspace starts its own watch');
    stop();
  });

  test('a change to a different space reloads in place, so the open space and its form stay', async () => {
    const trip = { id: 'trip', is_archived: false };
    const listed = accessSignature([personal, household, trip]);
    const open = 'household'; // a settlement is half-written here
    const archived = await checkSpaceAccess(listed, async () => [personal, household, { ...trip, is_archived: true }]);
    const removedElsewhere = await checkSpaceAccess(listed, async () => [personal, household]);
    const joined = await checkSpaceAccess(listed, async () => [personal, household, trip, { id: 'new', is_archived: false }]);
    for (const change of [archived, removedElsewhere, joined]) assert.equal(accessReaction(change, open), 'reload');
    assert.deepEqual(removedElsewhere.lost, ['trip']);
    // On the tabs nothing is open, so even a lost space reloads in place and simply drops out.
    assert.equal(accessReaction(removedElsewhere, null), 'reload');
    // Losing the open space, or every space, still clears at once.
    assert.equal(accessReaction(await checkSpaceAccess(listed, async () => [personal, trip]), open), 'drop');
    assert.equal(accessReaction({ lost: [], denied: true }, null), 'drop');
  });

  test('the check keeps running after a failed refresh, and pauses only while reloading (#49 review)', () => {
    // A refresh failed (stale data still listed): a removal right after the drop must still be noticed.
    assert.equal(watchesAccess({ hasList: true, reloading: false, hasShared: true }), true);
    assert.equal(watchesAccess({ hasList: true, reloading: true, hasShared: true }), false);
    assert.equal(watchesAccess({ hasList: false, reloading: false, hasShared: true }), false, 'nothing listed, nothing to clear');
    assert.equal(watchesAccess({ hasList: true, reloading: false, hasShared: false }), false, 'a personal space cannot be lost');
  });

  test('an offline check proves nothing, a background app checks nothing, and stopping ends the watch', async () => {
    const time = clock();
    let active = true;
    let probes = 0;
    let reloads = 0;
    const stop = watchSpaceAccess({ listed: accessSignature([personal, household]),
      probe: async () => { probes++; throw new Error('Network request failed'); },
      isActive: () => active, onChange: () => { reloads++; }, timers: time.timers });
    await time.tick();
    assert.equal(probes, 1);
    active = false;
    await time.tick();
    assert.equal(probes, 1);
    assert.equal(reloads, 0);
    assert.equal(time.pending(), 1);
    stop();
    assert.equal(time.pending(), 0);
  });
});
