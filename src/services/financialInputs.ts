import type { Database, Tables } from '../types/database';
import { rupees } from './money';

type Functions = Database['public']['Functions'];
export type ExpenseFields = Omit<Functions['update_expense']['Args'], 'p_expense_id' | 'p_splits'> & {
  p_splits: { user_id: string; amount_owed: number }[];
};
export type SettlementFields = Omit<Functions['create_settlement']['Args'], 'p_client_request_id' | 'p_space_id'>;
export type ExpenseFormValues = {
  title: string; amount: string; categoryId: string; date: Date; payer: string; notes: string;
  shares: { id: string; amount: string }[]; equal: boolean;
};

export function parsePaise(value: string, allowZero = false): bigint {
  const match = /^(?:(\d{1,10})(?:\.(\d{0,2}))?|\.(\d{1,2}))$/.exec(value.trim());
  if (!match) throw new Error('Enter a valid amount with up to two decimal places.');
  const cents = BigInt(match[1] ?? '0') * 100n + BigInt((match[2] ?? match[3] ?? '').padEnd(2, '0'));
  if (!allowZero && cents === 0n) throw new Error('Enter an amount greater than zero.');
  return cents;
}

export function financialText(value: string, length: number, label: string, optional = false) {
  const trimmed = value.trim();
  if ((!optional && !trimmed) || [...trimmed].length > length) {
    throw new Error(`${label} must be ${optional ? 'at most' : 'between 1 and'} ${length} characters.`);
  }
  return trimmed;
}

export function financialDate(date: Date) {
  if (!Number.isFinite(date.getTime())) throw new Error('Choose a valid date.');
  return date.toISOString();
}

export function validateCategory(id: string, categories: readonly { id: string }[]) {
  if (!categories.some((category) => category.id === id)) throw new Error('Choose an available category.');
  return id;
}

export function expenseFields(form: ExpenseFormValues, space: {
  active: readonly string[]; personalOwner?: string; categories: readonly { id: string }[];
}): ExpenseFields {
  const amount = parsePaise(form.amount);
  const payer = space.personalOwner ?? form.payer;
  const shares = space.personalOwner ? [{ id: space.personalOwner, amount: form.amount }] : form.shares;
  const ids = new Set(shares.map(({ id }) => id));
  if (!space.active.includes(payer)) throw new Error('Choose an active member as payer.');
  if (!shares.length || ids.size !== shares.length || shares.some(({ id }) => !space.active.includes(id))) {
    throw new Error('Choose distinct active members for the split.');
  }
  const count = BigInt(shares.length);
  const remainder = amount % count;
  if (form.equal && remainder !== 0n && !ids.has(payer)) {
    throw new Error('Include the payer to receive the remaining paise.');
  }
  const cents = shares.map(({ id, amount: value }) => ({
    user_id: id,
    cents: form.equal ? amount / count + (id === payer ? remainder : 0n) : parsePaise(value, true),
  }));
  if (cents.reduce((sum, share) => sum + share.cents, 0n) !== amount) {
    throw new Error('The split amounts must add up to the expense amount.');
  }
  return {
    p_amount: rupees(amount), p_title: financialText(form.title, 80, 'Title'), p_paid_by: payer,
    p_category_id: validateCategory(form.categoryId, space.categories), p_date: financialDate(form.date),
    p_notes: financialText(form.notes, 500, 'Notes', true) || undefined,
    p_splits: cents.map(({ user_id, cents: value }) => ({ user_id, amount_owed: rupees(value) })),
  };
}

export function settlementFields(form: { amount: string; from: string; to: string; date: Date; note: string },
  active: readonly string[]): SettlementFields {
  if (form.from === form.to || !active.includes(form.from) || !active.includes(form.to)) {
    throw new Error('Choose two different active members.');
  }
  return {
    p_amount: rupees(parsePaise(form.amount)), p_paid_by: form.from, p_paid_to: form.to,
    p_date: financialDate(form.date), p_note: financialText(form.note, 200, 'Note', true) || undefined,
  };
}

export type EditableExpense = Pick<Tables<'expenses'>,
  'id' | 'space_id' | 'created_by' | 'title' | 'amount' | 'category_id' | 'paid_by' | 'date' | 'notes' | 'updated_at'> & {
    expense_splits: ExpenseFields['p_splits'];
  };

export function matchesExpense(row: EditableExpense, fields: ExpenseFields) {
  const splits = new Map(row.expense_splits.map((split) => [split.user_id, split.amount_owed]));
  return row.amount === fields.p_amount && row.title === fields.p_title && row.category_id === fields.p_category_id &&
    row.paid_by === fields.p_paid_by && Date.parse(row.date) === Date.parse(fields.p_date) &&
    row.notes === (fields.p_notes ?? null) && splits.size === fields.p_splits.length &&
    fields.p_splits.every((split) => splits.get(split.user_id) === split.amount_owed);
}
