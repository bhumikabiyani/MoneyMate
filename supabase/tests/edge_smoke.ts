// For a disposable local stack only. Creates synthetic accounts and records.
// Feed local CLI status through stdin. Expo is replaced before sending.
import { type Data, production } from "../functions/_shared/api.ts";
import { handler } from "../functions/_shared/handler.ts";
const cfg = JSON.parse(await new Response(Deno.stdin.readable).text());
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(cfg.API_URL)) {
  throw Error("Local stack required");
}
Deno.env.set("SUPABASE_URL", cfg.API_URL);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", cfg.SERVICE_ROLE_KEY);
Deno.env.set("SUPABASE_ANON_KEY", cfg.ANON_KEY);
async function post(path: string, body: Data, jwt?: string, status = 200) {
  const key = jwt ? cfg.ANON_KEY : cfg.SERVICE_ROLE_KEY;
  const res = await fetch(cfg.API_URL + path, {
    method: "POST",
    redirect: "error",
    headers: {
      apikey: key,
      Authorization: "Bearer " + (jwt ?? key),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (res.status !== status) {
    throw Error(path + " unexpected HTTP " + res.status);
  }
  return status === 204 ? null : res.json();
}
async function session() {
  const link = await post("/auth/v1/admin/generate_link", {
    type: "magiclink",
    email: crypto.randomUUID() + "@example.test",
  });
  return await post("/auth/v1/verify", {
    type: "email",
    token_hash: link.hashed_token,
  });
}
const a = await session(), b = await session();
const rpc = "/rest/v1/rpc/", fn = "/functions/v1/";
const space = (await post(
  rpc + "create_space",
  { p_name: "Local test", p_kind: "friends" },
  a.access_token,
)).id;
const invite = { space_id: space, role: "member" };
const link = await post(fn + "invite-create", invite, a.access_token);
const hidden = await post(
  fn + "invite-revoke",
  { invitation_id: link.invitation_id },
  b.access_token,
  404,
);
const missing = await post(
  fn + "invite-revoke",
  { invitation_id: crypto.randomUUID() },
  b.access_token,
  404,
);
if (JSON.stringify(hidden) !== JSON.stringify(missing)) {
  throw Error("Revocation reveals inaccessible link");
}
await post(fn + "invite-preview", { code: link.code }, b.access_token);
await post(
  fn + "invite-accept",
  { token: link.link.split("/").pop() },
  b.access_token,
);
await post(fn + "invite-accept", { code: link.code }, b.access_token, 410);
await post(fn + "invite-create", invite, b.access_token, 403);
const other = await post(fn + "invite-create", invite, a.access_token);
await post(
  fn + "invite-revoke",
  { invitation_id: other.invitation_id },
  a.access_token,
);
await post(fn + "invite-preview", { code: other.code }, b.access_token, 410);
await post(
  fn + "notify-space",
  { space_id: space, event: "expense_created", entity_id: crypto.randomUUID() },
  a.access_token,
  404,
);
await post(rpc + "edge_due_receipts", {}, a.access_token, 403);

const device = "ExpoPushToken[" + crypto.randomUUID() + "]";
await post(
  rpc + "register_push_token",
  { p_token: device, p_platform: "android" },
  b.access_token,
  204,
);
const save = {
  p_space_id: space,
  p_title: "Trip",
  p_amount: 10,
  p_paid_by: a.user.id,
  p_category_id: "food",
  p_date: new Date().toISOString(),
  p_splits: [{ user_id: b.user.id, amount_owed: 10 }],
  p_client_request_id: crypto.randomUUID(),
};
const first = await post(rpc + "create_expense", save, a.access_token);
const retry = await post(rpc + "create_expense", save, a.access_token);
if (first.id !== retry.id) throw Error("Retry changed expense");
let sends = 0;
const notify = handler("notify", {
  ...production(),
  expo: (_, payload) => {
    if (
      !Array.isArray(payload) || payload.length !== 1 ||
      payload[0].to !== device
    ) throw Error("Unexpected recipients");
    sends++;
    return Promise.resolve([{ status: "ok", id: crypto.randomUUID() }]);
  },
});
for (const entity of [first, retry]) {
  const res = await notify(
    new Request(cfg.API_URL, {
      method: "POST",
      headers: { Authorization: "Bearer " + a.access_token },
      body: JSON.stringify({
        space_id: space,
        event: "expense_created",
        entity_id: entity.id,
      }),
    }),
  );
  if (!res.ok || (await res.json()).sent !== (entity === first ? 1 : 0)) {
    throw Error("Unexpected notification response");
  }
}
if (sends !== 1) throw Error("Duplicate delivery");
console.log(
  "Local Auth, invitation lifecycle, service permissions and one delivery after retry passed",
);

// Simulate the gap after the DB commit but before Auth cleanup. No other
// endpoint may admit this still-signed-in, de-identified user.
const deletion = { confirm: "DELETE" };
await post(fn + "account-delete", {}, a.access_token, 400);
await post(
  fn + "account-delete",
  { ...deletion, user_id: b.user.id },
  a.access_token,
  400,
);
await post(
  rpc + "edge_account_delete",
  { p_actor: b.user.id },
  a.access_token,
  403,
);
await post(rpc + "edge_account_delete", { p_actor: a.user.id });
await post(fn + "invite-create", invite, a.access_token, 401);
for (const session of [a, b]) {
  const result = await post(
    fn + "account-delete",
    deletion,
    session.access_token,
  );
  if (result.deleted !== true) throw Error("Missing deletion acknowledgement");
  const gone = await fetch(
    cfg.API_URL + "/auth/v1/admin/users/" + session.user.id,
    {
      headers: {
        apikey: cfg.SERVICE_ROLE_KEY,
        Authorization: "Bearer " + cfg.SERVICE_ROLE_KEY,
      },
    },
  );
  if (gone.status !== 404) throw Error("Auth account still exists");
  await post(fn + "account-delete", deletion, session.access_token, 401);
  await post(
    "/auth/v1/token?grant_type=refresh_token",
    {
      refresh_token: session.refresh_token,
    },
    undefined,
    400,
  );
}
console.log("Local account deletion, identity isolation and retry passed");
