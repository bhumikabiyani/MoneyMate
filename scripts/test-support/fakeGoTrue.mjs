import { createHash } from 'node:crypto';
// Scripted in-memory GoTrue (tests only): what supabase-js calls for Google ID
// token sign-in (token?grant_type=id_token), refresh with rotation, logout and
// user (plus the earlier email OTP endpoints, unused by the app). Synthetic data.
// Google ID tokens are made with g.googleToken({ sub, email, ... }) and checked
// like GoTrue does: provider enabled, issuer, audience = the Web client ID,
// expiry, and the nonce rule (a token with a nonce needs one passed).
// Flags: offline (fetch throws), rateLimitSeconds, accessTtl (negative = issued
// already expired), refreshDelayMs (slow refresh), logoutDelayMs / logoutHang
// (slow or never-answering revocation), revokeAll(email).

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
export function makeGoTrue() {
  let seq = 0;
  const g = {
    offline: false,
    rateLimitSeconds: 0,
    accessTtl: 3600,
    googleEnabled: true,
    deleteMode: 'ok',
    userSeq: 100,
    deleteRequests: [],
    deletedIds: new Set(),
    committedIds: new Set(),
    googleClientId: 'test-web-client.apps.googleusercontent.com',
    users: new Map(), // email -> user
    codes: new Map(), // email -> code
    sessions: new Map(), // sid -> { userId, revoked }
    access: new Map(), // access token -> sid
    refresh: new Map(), // refresh token -> { sid, used }
    issued: [], // every code and token handed out (for leak checks)
    calls: [],
  };
  const json = (status, body) =>
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', 'x-supabase-api-version': '2024-01-01' },
    });
  const issue = (userId, sid = `sid-${++seq}`) => {
    const user = [...g.users.values()].find((u) => u.id === userId);
    const now = Math.floor(Date.now() / 1000);
    // Same claims as a local GoTrue access token (so sizes match real sessions)
    const claims = {
      iss: 'http://gotrue.test/auth/v1', sub: userId, aud: 'authenticated', exp: now + g.accessTtl, iat: now,
      email: user.email, phone: '', app_metadata: user.app_metadata, user_metadata: user.user_metadata,
      role: 'authenticated', aal: 'aal1', amr: [{ method: 'otp', timestamp: now }], session_id: sid, is_anonymous: false,
    };
    const access_token = `${b64url({ alg: 'ES256', kid: 'test-key-id', typ: 'JWT' })}.${b64url(claims)}.${Buffer.from(`sig${++seq}`.padEnd(64, '-')).toString('base64url')}`;
    const refresh_token = `rt-${++seq}-${Math.random().toString(36).slice(2)}`;
    g.sessions.set(sid, g.sessions.get(sid) ?? { userId, revoked: false });
    g.access.set(access_token, sid);
    g.refresh.set(refresh_token, { sid, used: false });
    g.issued.push(access_token, refresh_token);
    return { access_token, token_type: 'bearer', expires_in: g.accessTtl, expires_at: now + g.accessTtl, refresh_token, user };
  };
  const bearer = (init) => {
    const h = new Headers(init.headers);
    return (h.get('authorization') ?? '').replace(/^Bearer /, '');
  };
  g.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const path = url.pathname.replace(/^\/auth\/v1/, '');
    g.calls.push(`${init.method ?? 'GET'} ${path}${url.search}`);
    if (g.offline) throw new TypeError('Network request failed');
    const body = init.body ? JSON.parse(init.body) : {};

    if (path === '/otp') {
      if (g.rateLimitSeconds) return json(429, { code: 'over_email_send_rate_limit', msg: `For security purposes, you can only request this after ${g.rateLimitSeconds} seconds.` });
      if (!g.users.has(body.email)) {
        const id = `00000000-0000-4000-8000-${String(g.users.size + 1).padStart(12, '0')}`;
        const at = new Date().toISOString();
        const meta = { email: body.email, email_verified: true, phone_verified: false, sub: id };
        g.users.set(body.email, {
          id, aud: 'authenticated', role: 'authenticated', email: body.email, email_confirmed_at: at, phone: '',
          confirmed_at: at, last_sign_in_at: at, app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: meta,
          identities: [{ identity_id: id, id, user_id: id, identity_data: meta, provider: 'email', last_sign_in_at: at, created_at: at, updated_at: at, email: body.email }],
          created_at: at, updated_at: at, is_anonymous: false,
        });
      }
      const code = String(100000 + Math.floor(Math.random() * 900000));
      g.codes.set(body.email, code);
      g.issued.push(code);
      return json(200, {});
    }
    if (path === '/verify') {
      if (!body.token || g.codes.get(body.email) !== body.token) return json(403, { code: 'otp_expired', msg: 'Token has expired or is invalid' });
      g.codes.delete(body.email);
      return json(200, issue(g.users.get(body.email).id));
    }
    if (path === '/token' && url.searchParams.get('grant_type') === 'id_token') {
      if (g.idTokenDelayMs) await new Promise((r) => setTimeout(r, g.idTokenDelayMs));
      if (g.idTokenStatus) return json(g.idTokenStatus, { code: 'unexpected_failure', msg: 'Database error saving new user' });
      if (body.provider !== 'google') return json(400, { code: 'validation_failed', msg: 'Unsupported provider' });
      if (!g.googleEnabled) return json(400, { code: 'provider_disabled', msg: 'Provider (issuer "https://accounts.google.com") is not enabled' });
      let claims;
      try {
        claims = JSON.parse(Buffer.from(String(body.id_token).split('.')[1], 'base64url').toString());
      } catch {
        return json(400, { code: 'validation_failed', msg: 'Bad ID token' });
      }
      if (claims.iss !== 'https://accounts.google.com') return json(400, { code: 'validation_failed', msg: 'Bad ID token' });
      if (claims.aud !== g.googleClientId) return json(400, { code: 'validation_failed', msg: 'Unacceptable audience in id_token' });
      if (!(claims.exp > Math.floor(Date.now() / 1000))) return json(400, { code: 'validation_failed', msg: 'Bad ID token' });
      // GoTrue's rule (nonce check ON): both or neither, and SHA-256(raw) must equal the claim.
      if (Boolean(claims.nonce) !== Boolean(body.nonce)) {
        return json(400, { code: 'validation_failed', msg: 'Passed nonce and nonce in id_token should either both exist or not.' });
      }
      if (claims.nonce && createHash('sha256').update(String(body.nonce), 'utf8').digest('hex') !== claims.nonce) {
        return json(400, { code: 'validation_failed', msg: 'Nonces mismatch' });
      }
      const email = claims.email;
      // A deleted Auth user is gone: the same Google account signs up again as a new user id.
      if (g.users.has(email) && g.deletedIds.has(g.users.get(email).id)) g.users.delete(email);
      if (!g.users.has(email)) {
        const id = `00000000-0000-4000-8000-${String(++g.userSeq).padStart(12, '0')}`;
        const at = new Date().toISOString();
        const meta = { iss: claims.iss, sub: claims.sub, email, email_verified: true, provider_id: claims.sub, full_name: 'Test User' };
        g.users.set(email, {
          id, aud: 'authenticated', role: 'authenticated', email, email_confirmed_at: at, phone: '',
          confirmed_at: at, last_sign_in_at: at, app_metadata: { provider: 'google', providers: ['google'] }, user_metadata: meta,
          identities: [{ identity_id: `${id}-g`, id: claims.sub, user_id: id, identity_data: meta, provider: 'google', last_sign_in_at: at, created_at: at, updated_at: at, email }],
          created_at: at, updated_at: at, is_anonymous: false,
        });
      }
      g.idTokenGrants = (g.idTokenGrants ?? 0) + 1;
      return json(200, issue(g.users.get(email).id));
    }
    if (path === '/token' && url.searchParams.get('grant_type') === 'refresh_token') {
      if (g.refreshDelayMs) await new Promise((r) => setTimeout(r, g.refreshDelayMs));
      if (g.offline) throw new TypeError('Network request failed');
      const r = g.refresh.get(body.refresh_token);
      if (!r || g.sessions.get(r.sid)?.revoked) return json(400, { code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' });
      if (r.used) return json(400, { code: 'refresh_token_already_used', msg: 'Invalid Refresh Token: Already Used' });
      r.used = true;
      return json(200, issue(g.sessions.get(r.sid).userId, r.sid));
    }
    if (path === '/logout') {
      if (g.logoutHang) return new Promise(() => {}); // e.g. the app is killed mid-request
      if (g.logoutDelayMs) await new Promise((r) => setTimeout(r, g.logoutDelayMs));
      const sid = g.access.get(bearer(init));
      if (sid) g.sessions.get(sid).revoked = true;
      return json(204);
    }
    // account-delete Edge Function (#15), following supabase/functions/_shared/handler.ts:
    // JWT must belong to an existing user (else 401), body must be exactly
    // { "confirm": "DELETE" } (else 400). g.deleteMode scripts the outcome:
    //   'ok' | '503' | 'commitThen503' (data deleted, Auth deletion failed once)
    //   | 'hang' | 'drop' (fails before reaching the server) | 'lost' (server deletes, response lost)
    //   | 'oddBody' (200 without deleted:true)
    if (url.pathname === '/functions/v1/account-delete') {
      const headers = new Headers(init.headers);
      g.deleteRequests.push({ body: init.body ?? null, authorization: headers.get('authorization'), method: init.method });
      if (g.deleteMode === 'drop') throw new TypeError('Network request failed');
      if (g.deleteMode === 'hang') return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
      const sid = g.access.get(bearer(init));
      const session = sid && g.sessions.get(sid);
      const user = session && !session.revoked && [...g.users.values()].find((u) => u.id === session.userId);
      if (!user || g.deletedIds.has(user.id)) return json(401, { error: { code: 'not_authenticated', message: 'Sign in to continue.' } });
      if (body.confirm !== 'DELETE') return json(400, { error: { code: 'confirmation_required', message: 'Confirm deletion with DELETE.' } });
      if (Object.keys(body).length !== 1) return json(400, { error: { code: 'invalid_input', message: 'Check the request fields.' } });
      if (g.deleteMode === '503') return json(503, { error: { code: 'unavailable', message: 'The service is temporarily unavailable.' } });
      // The gateway rejects a JWT it considers expired (e.g. device clock skew) although the user exists.
      if (g.deleteMode === 'gateway401') return json(401, { msg: 'Invalid JWT' });
      g.committedIds.add(user.id); // steps 1-6 (idempotent)
      if (g.deleteMode === 'commitThen503') {
        g.deleteMode = 'ok'; // Auth deletion fails this time only
        return json(503, { error: { code: 'unavailable', message: 'The service is temporarily unavailable.' } });
      }
      // step 7: the Auth user and all its sessions are gone
      g.deletedIds.add(user.id);
      for (const s2 of g.sessions.values()) if (s2.userId === user.id) s2.revoked = true;
      if (g.deleteMode === 'lost') throw new TypeError('Network request failed');
      if (g.deleteMode === 'oddBody') return json(200, { ok: 'maybe' });
      return json(200, { deleted: true });
    }
    if (path === '/user') {
      const sid = g.access.get(bearer(init));
      const s = sid && g.sessions.get(sid);
      // GoTrue loads the user from the JWT's sub before the session.
      if (s && g.deletedIds.has(s.userId)) return json(403, { code: 'user_not_found', msg: 'User from sub claim in JWT does not exist' });
      if (!s || s.revoked) return json(403, { code: 'session_not_found', msg: 'Session from session_id claim in JWT does not exist' });
      return json(200, [...g.users.values()].find((u) => u.id === s.userId));
    }
    return json(404, { code: 'not_found', msg: 'not found' });
  };
  /** A synthetic Google ID token (unsigned; the fake server trusts its own format). */
  g.googleToken = ({ sub = 'g-1', email = 'alice@example.test', aud = g.googleClientId, iss = 'https://accounts.google.com', expired = false, nonce } = {}) => {
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss, aud, sub, email, email_verified: true, iat: now, exp: expired ? now - 60 : now + 3600, ...(nonce ? { nonce } : {}) };
    const token = `${b64url({ alg: 'RS256', kid: 'google-test' })}.${b64url(claims)}.gsig${++seq}`;
    g.issued.push(token);
    return token;
  };

  /** Server-side revocation of every session of a user (e.g. admin sign-out). */
  g.revokeAll = (email) => {
    const id = g.users.get(email).id;
    for (const s of g.sessions.values()) if (s.userId === id) s.revoked = true;
  };
  return g;
}
