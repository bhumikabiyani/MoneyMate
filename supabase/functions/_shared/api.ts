export type Data = Record<string, unknown>;
export type Action =
  | "create"
  | "preview"
  | "accept"
  | "revoke"
  | "notify"
  | "account-delete";
export interface Services {
  authenticate(jwt: string, action: Action): Promise<string | null>;
  deleteAuthUser(id: string): Promise<void>;
  rpc(name: string, args: Data): Promise<unknown>;
  expo(path: "send" | "getReceipts", body: unknown): Promise<unknown>;
  scheduler(key: string): Promise<boolean>;
}

const errors = {
  confirmation_required: [400, "Confirm deletion with DELETE."],
  not_authenticated: [401, "Sign in to continue."],
  not_member: [403, "You are not a member of this space."],
  forbidden_role: [403, "Your role does not allow this action."],
  personal_space_restricted: [409, "Personal spaces cannot be shared."],
  space_archived: [409, "This space is archived."],
  invitation_invalid: [404, "This invitation is invalid."],
  invitation_expired: [410, "This invitation has expired."],
  invitation_revoked: [410, "This invitation was revoked."],
  invitation_used: [410, "This invitation was already accepted."],
  already_member: [409, "You already belong to this space."],
  rate_limited: [429, "Too many requests. Try again later."],
  entity_not_found: [404, "This record was not found in the space."],
  invalid_input: [400, "Check the request fields."],
  method_not_allowed: [405, "Use POST."],
  unavailable: [503, "The service is temporarily unavailable."],
} as const;

export function response(body: Data, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}
export function failure(reason: unknown) {
  const code = typeof reason === "string" && Object.hasOwn(errors, reason)
    ? reason as keyof typeof errors
    : "unavailable";
  const [status, message] = errors[code];
  return response({ error: { code, message } }, status);
}
export function object(value: unknown): value is Data {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
export function uuid(id: unknown): id is string {
  return typeof id === "string" &&
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id);
}
export async function digest(value: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(
    new Uint8Array(bytes),
    (x) => x.toString(16).padStart(2, "0"),
  ).join("");
}

export function production(): Services {
  const base = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const headers = (key: string, jwt: string) => ({
    apikey: key,
    Authorization: "Bearer " + jwt,
    "Content-Type": "application/json",
  });
  return {
    async authenticate(jwt, action) {
      const options = {
        headers: headers(anon, jwt),
        signal: AbortSignal.timeout(8000),
        redirect: "error" as const,
      };
      const auth = await fetch(base + "/auth/v1/user", options);
      if (auth.status === 401 || auth.status === 403) return null;
      if (!auth.ok) throw Error();
      const user = await auth.json();
      if (!uuid(user.id)) return null;
      // Only this action can finish Auth cleanup after a committed deletion.
      if (action === "account-delete") return user.id;
      // With the user's own JWT, RLS also rejects de-identified profiles.
      const profile = await fetch(
        base + "/rest/v1/profiles?select=id&id=eq." + user.id +
          "&deleted_at=is.null",
        options,
      );
      if (!profile.ok) throw Error();
      return (await profile.json())[0]?.id === user.id ? user.id : null;
    },
    async deleteAuthUser(id) {
      const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
      const result = await fetch(base + "/auth/v1/admin/users/" + id, {
        method: "DELETE",
        headers: headers(service, service),
        signal: AbortSignal.timeout(10000),
        redirect: "error",
      });
      // Two requests can both verify before the first deletes the account.
      if (
        !result.ok && !(result.status === 404 &&
          (await result.json()).code === "user_not_found")
      ) throw Error();
    },
    async rpc(name, args) {
      const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
      const result = await fetch(base + "/rest/v1/rpc/" + name, {
        method: "POST",
        headers: headers(service, service),
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(10000),
        redirect: "error",
      });
      if (!result.ok) throw Error();
      return result.status === 204 ? null : result.json();
    },
    async expo(path, body) {
      const access = Deno.env.get("EXPO_ACCESS_TOKEN");
      const result = await fetch("https://exp.host/--/api/v2/push/" + path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(access ? { Authorization: "Bearer " + access } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10000),
        redirect: "error",
      });
      if (!result.ok) throw Error();
      return (await result.json()).data;
    },
    async scheduler(value) {
      const secret = Deno.env.get("PUSH_RECEIPT_SECRET");
      return !!secret && secret.length >= 32 &&
        await digest(secret) === await digest(value);
    },
  };
}
