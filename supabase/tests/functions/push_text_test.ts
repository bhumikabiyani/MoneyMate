import { pushText } from "../../functions/_shared/pushText.ts";

function same(actual: unknown, title: string, body: string) {
  const expected = JSON.stringify({ title, body });
  if (JSON.stringify(actual) !== expected) {
    throw Error(`${JSON.stringify(actual)} is not ${expected}`);
  }
}
const bill = {
  space: "Flat 4B",
  title: "Dinner",
  amount: 1200,
  by: "Bhumika",
  by_you: false,
  share: 300,
};
const paid = {
  space: "Flat 4B",
  amount: 860,
  from: "Bhumika",
  from_you: false,
  to: "Asha",
  to_you: true,
};

Deno.test("an expense names the person, title, amount and own share", () => {
  same(
    pushText("expense_created", bill),
    "Flat 4B",
    "Bhumika added Dinner · ₹1,200\nYour share ₹300",
  );
  same(
    pushText("expense_created", { ...bill, amount: 150000.5, share: null }),
    "Flat 4B",
    "Bhumika added Dinner · ₹1,50,000.50",
  );
  same(
    pushText("expense_created", {
      ...bill,
      by: null,
      title: " Late\n dinner ",
      share: 0,
    }),
    "Flat 4B",
    "Someone added Late dinner · ₹1,200",
  );
});
Deno.test("a settlement is written from the reader's side", () => {
  same(
    pushText("settlement_created", paid),
    "Flat 4B",
    "Bhumika paid you ₹860",
  );
  same(
    pushText("settlement_created", { ...paid, from_you: true, to_you: false }),
    "Flat 4B",
    "You paid Asha ₹860",
  );
  same(
    pushText("settlement_created", { ...paid, to: null, to_you: false }),
    "Flat 4B",
    "Bhumika paid someone ₹860",
  );
});
Deno.test("details off, missing or incomplete name nothing", () => {
  for (
    const details of [null, undefined, "Dinner", [], {}, { ...bill, title: "" }, {
      ...bill,
      amount: null,
    }, { ...bill, space: null }]
  ) {
    same(
      pushText("expense_created", details),
      "MoneyMate",
      "A new expense was added.",
    );
  }
  same(
    pushText("settlement_created", null),
    "MoneyMate",
    "A new settlement was recorded.",
  );
});
