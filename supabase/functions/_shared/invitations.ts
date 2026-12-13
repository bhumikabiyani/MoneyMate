import {
  type Action,
  type Data,
  digest,
  failure,
  object,
  response,
  type Services,
  uuid,
} from "./api.ts";

const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function secrets() {
  const token = btoa(
    String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))),
  )
    .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  const code = Array.from(
    crypto.getRandomValues(new Uint8Array(8)),
    (x) => alphabet[x % 32],
  ).join("");
  return { token, code };
}
export async function invitation(
  action: Exclude<Action, "notify" | "account-delete">,
  actor: string,
  body: Data,
  services: Services,
) {
  const call = async (input: Data) => {
    const result = await services.rpc("edge_invite", {
      p_actor: actor,
      p_action: action,
      p_input: input,
    });
    if (!object(result)) throw Error();
    return result;
  };
  const invalid = () => failure("invalid_input");
  if (action === "create") {
    const { space_id, role, expires_in_hours: hours = 72 } = body;
    if (
      !uuid(space_id) || (role !== "member" && role !== "admin") ||
      typeof hours !== "number" || !Number.isInteger(hours) || hours < 1 ||
      hours > 168 ||
      Object.keys(body).some((k) =>
        !["space_id", "role", "expires_in_hours"].includes(k)
      )
    ) return invalid();
    for (let attempt = 0; attempt < 3; attempt++) {
      const { token, code } = secrets();
      const row = await call({
        space_id,
        role,
        hours,
        token_hash: await digest(token),
        code_hash: await digest(code),
      });
      if (row.error === "collision") continue;
      if (row.error) return failure(row.error);
      return response({
        invitation_id: row.invitation_id,
        expires_at: row.expires_at,
        link: "moneymateapp://invite/" + token,
        code: code.slice(0, 4) + "-" + code.slice(4),
      });
    }
    return failure("unavailable");
  }
  if (Object.keys(body).length !== 1) return invalid();
  let input: Data;
  if (action === "revoke") {
    if (!uuid(body.invitation_id)) return invalid();
    input = { invitation_id: body.invitation_id };
  } else if (typeof body.token === "string" && /^[\w-]{43}$/.test(body.token)) {
    input = { token_hash: await digest(body.token) };
  } else if (
    typeof body.code === "string" &&
    /^[A-HJ-NP-Z2-9]{4}-?[A-HJ-NP-Z2-9]{4}$/i.test(body.code)
  ) {
    input = {
      code_hash: await digest(body.code.replace("-", "").toUpperCase()),
    };
  } else return invalid();
  const row = await call(input);
  if (row.error) return failure(row.error);
  if (action === "revoke") return response({ revoked: row.revoked });
  if (action === "accept") {
    return response({ space_id: row.space_id, role: row.role });
  }
  if (!object(row.invited_by)) throw Error();
  return response({
    space_name: row.space_name,
    space_kind: row.space_kind,
    member_count: row.member_count,
    invited_by: {
      avatar: row.invited_by.avatar,
      display_name: row.invited_by.display_name,
    },
    role: row.role,
    expires_at: row.expires_at,
  });
}
