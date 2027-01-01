import { type Data, object } from "./api.ts";

// Names and titles are people's own text: keep each on one line.
const line = (value: unknown) =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";

function money(value: unknown) {
  const amount = Number(value);
  if (value === null || !Number.isFinite(amount)) return "";
  return "₹" + amount.toLocaleString("en-IN", {
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

/**
 * One recipient's notification. `details` comes from edge_push_batch and is null
 * when that person turned details off: they get text that names nobody and no
 * amount. Incomplete details also fall back to it.
 */
export function pushText(
  event: "expense_created" | "settlement_created",
  details: unknown,
): { title: string; body: string } {
  const generic = {
    title: "MoneyMate",
    body: event === "expense_created"
      ? "A new expense was added."
      : "A new settlement was recorded.",
  };
  if (!object(details)) return generic;
  const d: Data = details;
  const title = line(d.space), amount = money(d.amount);
  if (!title || !amount) return generic;
  if (event === "expense_created") {
    const what = line(d.title);
    if (!what) return generic;
    const by = d.by_you === true ? "You" : line(d.by) || "Someone";
    const share = Number(d.share) > 0 ? `\nYour share ${money(d.share)}` : "";
    return { title, body: `${by} added ${what} · ${amount}${share}` };
  }
  const from = d.from_you === true ? "You" : line(d.from) || "Someone";
  const to = d.to_you === true ? "you" : line(d.to) || "someone";
  return { title, body: `${from} paid ${to} ${amount}` };
}
