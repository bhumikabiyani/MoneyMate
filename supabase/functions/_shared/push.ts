import {
  type Data,
  failure,
  object,
  response,
  type Services,
  uuid,
} from "./api.ts";

function unregistered(result: Data) {
  return result.status === "error" && object(result.details) &&
    result.details.error === "DeviceNotRegistered";
}

export async function notify(actor: string, body: Data, services: Services) {
  const { space_id, event, entity_id } = body;
  if (
    Object.keys(body).length !== 3 || !uuid(space_id) || !uuid(entity_id) ||
    (event !== "expense_created" && event !== "settlement_created")
  ) return failure("invalid_input");
  const claim = await services.rpc("edge_claim_push", {
    p_actor: actor,
    p_space: space_id,
    p_event: event,
    p_entity: entity_id,
  });
  if (!object(claim)) throw Error();
  if (claim.error) return failure(claim.error);
  if (claim.already_notified === true) {
    return response({ sent: 0, already_notified: true });
  }
  if (!Array.isArray(claim.devices)) throw Error();
  // Generic lock-screen text avoids exposing amounts, notes and member names.
  const text = event === "expense_created"
    ? "A new expense was added."
    : "A new settlement was recorded.";
  let sent = 0;
  let failed = false;
  for (let start = 0; start < claim.devices.length; start += 100) {
    try {
      const current = await services.rpc("edge_push_batch", {
        p_actor: actor,
        p_space: space_id,
        p_devices: claim.devices.slice(start, start + 100),
      });
      if (!Array.isArray(current)) throw Error();
      const batch = current.filter((d) =>
        typeof d.token === "string" &&
        /^(Expo|Exponent)PushToken\[[\w-]+\]$/.test(d.token)
      );
      if (!batch.length) continue;
      const tickets = await services.expo(
        "send",
        batch.map((d) => ({
          to: d.token,
          title: "MoneyMate",
          body: text,
          data: { spaceId: space_id },
        })),
      );
      if (!Array.isArray(tickets) || tickets.length !== batch.length) {
        throw Error();
      }
      const results: Data[] = [];
      for (const [i, ticket] of tickets.entries()) {
        const { id, user_id, last_seen_at } = batch[i];
        if (!object(ticket)) {
          failed = true;
          continue;
        }
        if (ticket.status === "ok" && typeof ticket.id === "string") {
          results.push({ id, user_id, last_seen_at, ticket: ticket.id });
          sent++;
        } else if (unregistered(ticket)) {
          results.push({ id, user_id, last_seen_at, invalid: true });
        } else if (ticket.status !== "error") {
          failed = true;
        }
      }
      if (results.length) {
        await services.rpc("edge_push_results", { p_results: results });
      }
    } catch {
      // Never retry an ambiguous submission or expose upstream error text.
      // Later batches still get their own eligibility check and send attempt.
      failed = true;
    }
  }
  if (failed) return failure("unavailable");
  return response({ sent, already_notified: false });
}

export async function receipts(services: Services) {
  const batch = await services.rpc("edge_due_receipts", {});
  if (!Array.isArray(batch)) throw Error();
  if (!batch.length) return response({ processed: 0 });
  const replies = await services.expo("getReceipts", {
    ids: batch.map((r) => r.done),
  });
  if (!object(replies)) throw Error();
  const results: Data[] = [];
  for (const r of batch) {
    const receipt = replies[r.done];
    if (
      object(receipt) && (receipt.status === "ok" || receipt.status === "error")
    ) {
      results.push({ ...r, invalid: unregistered(receipt) });
    }
  }
  if (results.length) {
    await services.rpc("edge_push_results", { p_results: results });
  }
  return response({ processed: results.length });
}
