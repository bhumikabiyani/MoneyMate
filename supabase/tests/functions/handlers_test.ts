import { handler } from "../../functions/_shared/handler.ts";
import {
  type Action,
  type Data,
  digest,
  type Services,
} from "../../functions/_shared/api.ts";

const actor = crypto.randomUUID(),
  space = crypto.randomUUID(),
  entity = crypto.randomUUID();
const event = { space_id: space, entity_id: entity, event: "expense_created" };
const make = { space_id: space, role: "member" };
const code = { code: "ABCD-2345" };
function check(ok: unknown): asserts ok {
  if (!ok) throw Error("unexpected response");
}
function request(
  action: Action,
  body: Data,
  options: Partial<Services> = {},
  headers: Record<string, string> = { Authorization: "Bearer test" },
) {
  const deps: Services = {
    authenticate: (jwt) => Promise.resolve(jwt === "test" ? actor : null),
    deleteAuthUser: () => Promise.reject(Error("unexpected deletion")),
    rpc: () => Promise.reject(Error("unexpected RPC")),
    expo: () => Promise.reject(Error("unexpected Expo call")),
    scheduler: () => Promise.resolve(false),
    ...options,
  };
  return handler(action, deps)(
    new Request("https://example.test", {
      method: "POST",
      body: JSON.stringify(body),
      headers,
    }),
  );
}
for (
  const action of [
    "create",
    "preview",
    "accept",
    "revoke",
    "notify",
    "account-delete",
  ] as const
) {
  Deno.test(
    action + " rejects missing and invalid sessions before service calls",
    async () => {
      for (
        const headers of [{}, { Authorization: "Bearer expired" }] as Record<
          string,
          string
        >[]
      ) {
        check((await request(action, {}, {}, headers)).status === 401);
      }
    },
  );
}
Deno.test("invites send only hashes to storage and return secrets once", async () => {
  let saved: Data = {};
  let attempts = 0;
  const created = await request("create", make, {
    rpc: (name, args) => {
      check(name === "edge_invite" && args.p_actor === actor);
      saved = args.p_input as Data;
      return Promise.resolve(
        ++attempts === 1 ? { error: "collision" } : {
          invitation_id: entity,
          expires_at: "later",
          token_hash: "private",
        },
      );
    },
  });
  const body = await created.json();
  check(
    created.status === 200 && attempts === 2 && saved.hours === 72 &&
      !body.token_hash,
  );
  const token = body.link.split("/").pop();
  check(token.length === 43 && saved.token_hash === await digest(token));
  check(saved.code_hash === await digest(body.code.replace("-", "")));
  check(!("token" in saved) && !("code" in saved));
  const preview = await request("preview", { code: body.code.toLowerCase() }, {
    rpc: (_, args) => {
      check((args.p_input as Data).code_hash === saved.code_hash);
      return Promise.resolve({
        invited_by: { avatar: "A", token: "private" },
        token_hash: "private",
        role: "member",
      });
    },
  });
  check(preview.ok && !(await preview.text()).includes("private"));
  const joined = await request("accept", { token }, {
    rpc: (_, args) => {
      check((args.p_input as Data).token_hash === saved.token_hash);
      return Promise.resolve({
        space_id: space,
        role: "member",
        code_hash: "private",
      });
    },
  });
  check(joined.ok && !(await joined.text()).includes("private"));
});
Deno.test("strict body validation prevents client overrides", async () => {
  const cases: [Action, Data][] = [
    ["create", { ...make, role: "owner" }],
    ["create", { ...make, expires_in_hours: 169 }],
    ["create", { ...make, expires_in_hours: 0 }],
    ["create", { ...make, expires_in_hours: 1.5 }],
    ["accept", { ...code, space_id: space }],
    ["accept", { ...code, token: "a".repeat(43) }],
    ["preview", { code: "!!!!-0000" }],
    ["revoke", { invitation_id: "invalid" }],
    ["notify", { ...event, body: "spoofed" }],
    ["notify", { ...event, event: "bogus" }],
  ];
  for (const [action, input] of cases) {
    check((await request(action, input)).status === 400);
  }
});
Deno.test("role, expiry, reuse, revoke and rate errors are sanitized", async () => {
  const cases: [Action, Data, string, number][] = [
    ["create", make, "forbidden_role", 403],
    ["preview", code, "invitation_expired", 410],
    ["accept", code, "invitation_used", 410],
    ["accept", code, "invitation_revoked", 410],
    ["accept", code, "rate_limited", 429],
    ["revoke", { invitation_id: entity }, "invitation_invalid", 404],
    ["notify", event, "entity_not_found", 404],
    ["notify", event, "not_member", 403],
  ];
  for (const [action, input, error, status] of cases) {
    const res = await request(action, input, {
      rpc: () => Promise.resolve({ error, token: "private" }),
    });
    check(res.status === status && (await res.json()).error.code === error);
  }
  const result = await request("revoke", { invitation_id: entity }, {
    rpc: () => Promise.resolve({ revoked: true, token: "private" }),
  });
  check(await result.text() === '{"revoked":true}');
});
const device = {
  id: entity,
  user_id: actor,
  last_seen_at: "2026-01-01",
  token: "ExpoPushToken[private]",
};
Deno.test("a retried save sends one push and exposes no token", async () => {
  let calls = 0, sent = 0;
  const deps: Partial<Services> = {
    rpc: (name, args) => {
      if (name === "edge_push_batch") return Promise.resolve([device]);
      if (name === "edge_push_results") {
        check(!JSON.stringify(args).includes("private"));
        return Promise.resolve(null);
      }
      check(
        args.p_actor === actor && args.p_entity === entity &&
          args.p_space === space,
      );
      return Promise.resolve(
        ++calls === 1 ? { devices: [device] } : { already_notified: true },
      );
    },
    expo: (path, payload) => {
      check(
        path === "send" && Array.isArray(payload) && payload.length === 1 &&
          payload[0].data.spaceId === space,
      );
      sent++;
      return Promise.resolve([{ status: "ok", id: "ticket" }]);
    },
  };
  for (const count of [1, 0]) {
    const res = await request("notify", event, deps);
    check(
      await res.text() ===
        JSON.stringify({ sent: count, already_notified: count === 0 }),
    );
  }
  check(sent === 1);
});
Deno.test("ticket batches and receipt cleanup are versioned", async () => {
  const sizes: number[] = [];
  let removed = 0;
  const deps: Partial<Services> = {
    scheduler: (key) => Promise.resolve(key === "worker"),
    rpc: (name, args) => {
      if (name === "edge_due_receipts") {
        return Promise.resolve([{ ...device, done: "id1" }, {
          ...device,
          done: "missing",
        }]);
      }
      if (name === "edge_claim_push") {
        return Promise.resolve({ devices: Array(101).fill(device) });
      }
      if (name === "edge_push_batch") return Promise.resolve(args.p_devices);
      for (const row of args.p_results as Data[]) {
        check(
          row.invalid && row.id === device.id &&
            row.last_seen_at === device.last_seen_at,
        );
        removed++;
      }
      return Promise.resolve(null);
    },
    expo: (path, payload) => {
      const error = {
        status: "error",
        details: { error: "DeviceNotRegistered" },
      };
      if (path === "getReceipts") return Promise.resolve({ id1: error });
      check(Array.isArray(payload));
      sizes.push(payload.length);
      return Promise.resolve(payload.map(() => error));
    },
  };
  check(
    (await request("notify", { ...event, event: "settlement_created" }, deps))
      .ok,
  );
  check(sizes.join() === "100,1" && removed === 101);
  check(
    (await request("notify", {}, deps, { "x-receipt-secret": "wrong" }))
      .status === 401,
  );
  const result = await request("notify", {}, deps, {
    "x-receipt-secret": "worker",
  });
  check((await result.json()).processed === 1 && Number(removed) === 102);
});
Deno.test("upstream errors never echo raw secrets", async () => {
  const result = await request("notify", event, {
    rpc: (name) =>
      Promise.resolve(
        name === "edge_push_batch" ? [device] : { devices: [device] },
      ),
    expo: () => Promise.reject(Error(device.token)),
  });
  check(result.status === 503 && !(await result.text()).includes("private"));
});

for (const fault of ["validation", "timeout", "malformed", "receipts"]) {
  Deno.test(
    "later batch survives first batch " + fault + " failure without resending",
    async () => {
      let checks = 0, submissions = 0, recorded = 0, claimed = false;
      const deps: Partial<Services> = {
        rpc: (name, args) => {
          if (name === "edge_claim_push") {
            if (claimed) return Promise.resolve({ already_notified: true });
            claimed = true;
            return Promise.resolve({
              devices: Array(101).fill({
                id: device.id,
                user_id: device.user_id,
                last_seen_at: device.last_seen_at,
              }),
            });
          }
          if (name === "edge_push_batch") {
            checks++;
            check(
              args.p_actor === actor && args.p_space === space &&
                Array.isArray(args.p_devices),
            );
            check(args.p_devices.length === (checks === 1 ? 100 : 1));
            if (checks === 1 && fault === "validation") {
              return Promise.reject(Error("lookup failed"));
            }
            return Promise.resolve(args.p_devices.map(() => device));
          }
          check(name === "edge_push_results");
          if (checks === 1 && fault === "receipts") {
            return Promise.reject(Error("database failed"));
          }
          recorded += (args.p_results as Data[]).length;
          return Promise.resolve(null);
        },
        expo: (_, batch) => {
          check(Array.isArray(batch));
          submissions += batch.length;
          if (checks === 1 && fault === "timeout") {
            return Promise.reject(Error(device.token));
          }
          if (checks === 1 && fault === "malformed") return Promise.resolve([]);
          return Promise.resolve(
            batch.map(() => ({ status: "ok", id: crypto.randomUUID() })),
          );
        },
      };
      const failed = await request("notify", event, deps);
      check(
        failed.status === 503 && !(await failed.text()).includes(device.token),
      );
      const retry = await request("notify", event, deps);
      check(retry.ok && (await retry.json()).already_notified);
      check(
        checks === 2 && recorded === 1 &&
          submissions === (fault === "validation" ? 1 : 101),
      );
    },
  );
}
Deno.test("reassigned registration is skipped even when the claim originally included it", async () => {
  let sent = false;
  const res = await request("notify", event, {
    rpc: (name) =>
      Promise.resolve(name === "edge_claim_push" ? { devices: [device] } : []),
    expo: () => {
      sent = true;
      return Promise.resolve([]);
    },
  });
  check(res.ok && (await res.json()).sent === 0 && !sent);
});

Deno.test("account deletion requires exact confirmation and rejects supplied identities", async () => {
  let calls = 0;
  for (
    const body of [{}, { confirm: true }, { confirm: "delete" }, {
      confirm: "DELETE",
      user_id: space,
    }]
  ) {
    const result = await request("account-delete", body, {
      rpc: () => {
        calls++;
        return Promise.resolve(true);
      },
      deleteAuthUser: () => {
        calls++;
        return Promise.resolve();
      },
    });
    check(result.status === 400);
    check(
      (await result.json()).error.code ===
        ("user_id" in body ? "invalid_input" : "confirmation_required"),
    );
  }
  check(calls === 0);
});

Deno.test("cleanup must commit before Auth deletion, retry targets only the verified caller", async () => {
  const order: string[] = [];
  let committed = false;
  let authFails = true;
  const remove = () =>
    request("account-delete", { confirm: "DELETE" }, {
      authenticate: (_, action) =>
        Promise.resolve(action === "account-delete" ? actor : null),
      rpc: (name, args) => {
        check(name === "edge_account_delete" && args.p_actor === actor);
        order.push("rpc");
        return Promise.resolve(committed);
      },
      deleteAuthUser: (id) => {
        check(id === actor);
        order.push("auth");
        return authFails
          ? Promise.reject(Error("private detail"))
          : Promise.resolve();
      },
    });
  check((await remove()).status === 503);
  committed = true;
  const pending = await remove();
  check(
    pending.status === 503 &&
      !(await pending.text()).includes("private detail"),
  );
  authFails = false;
  const result = await remove();
  check(result.status === 200 && (await result.json()).deleted === true);
  check(order.join() === "rpc,rpc,auth,rpc,auth");
});

Deno.test("each person gets their own text, or none of the details", async () => {
  const details = {
    space: "Flat 4B",
    title: "Dinner",
    amount: 1200,
    by: "Asha",
    by_you: false,
    share: 300,
  };
  let sent: Data[] = [];
  const result = await request("notify", event, {
    rpc: (name, args) => {
      if (name === "edge_claim_push") {
        return Promise.resolve({ devices: [device, device] });
      }
      if (name === "edge_push_batch") {
        check(args.p_event === event.event && args.p_entity === entity);
        return Promise.resolve([{ ...device, details }, {
          ...device,
          details: null,
        }]);
      }
      return Promise.resolve(null);
    },
    expo: (_, payload) => {
      sent = payload as Data[];
      return Promise.resolve(sent.map(() => ({ status: "ok", id: "t" })));
    },
  });
  check(result.ok && sent.length === 2);
  check(
    sent[0].title === "Flat 4B" &&
      sent[0].body === "Asha added Dinner · ₹1,200\nYour share ₹300",
  );
  check(
    sent[1].title === "MoneyMate" &&
      sent[1].body === "A new expense was added.",
  );
});
