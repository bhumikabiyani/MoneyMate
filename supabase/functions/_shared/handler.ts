import {
  type Action,
  failure,
  object,
  production,
  response,
  type Services,
} from "./api.ts";
import { invitation } from "./invitations.ts";
import { notify, receipts } from "./push.ts";

export function handler(action: Action, services: Services = production()) {
  return async (req: Request): Promise<Response> => {
    try {
      if (req.method !== "POST") return failure("method_not_allowed");
      const scheduler = req.headers.get("x-receipt-secret");
      if (action === "notify" && scheduler !== null) {
        if (!await services.scheduler(scheduler)) {
          return failure("not_authenticated");
        }
        return await receipts(services);
      }
      const bearer = req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i);
      if (!bearer) return failure("not_authenticated");
      const actor = await services.authenticate(bearer[1], action);
      if (!actor) return failure("not_authenticated");
      if (Number(req.headers.get("content-length")) > 4096) {
        return failure("invalid_input");
      }
      let body: unknown;
      try {
        const raw = await req.text();
        if (raw.length > 4096) return failure("invalid_input");
        body = JSON.parse(raw);
      } catch {
        return failure("invalid_input");
      }
      if (!object(body)) return failure("invalid_input");
      if (action === "account-delete") {
        if (body.confirm !== "DELETE") return failure("confirmation_required");
        if (Object.keys(body).length !== 1) return failure("invalid_input");
        const committed = await services.rpc("edge_account_delete", {
          p_actor: actor,
        });
        if (committed !== true) return failure("unavailable");
        await services.deleteAuthUser(actor);
        return response({ deleted: true });
      }
      return action === "notify"
        ? await notify(actor, body, services)
        : await invitation(action, actor, body, services);
    } catch {
      // Upstream errors may include credentials, payloads and device addresses.
      return failure("unavailable");
    }
  };
}
