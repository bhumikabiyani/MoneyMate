import type { Database, Enums, Tables, TablesUpdate } from '../types/database';
import type { LoadView, RunOptions } from '../utils/latestLoad';

export type Space = Pick<Tables<'spaces'>, 'id' | 'name' | 'type' | 'kind' | 'is_archived' | 'archived_at'>;
export type Membership = Pick<Tables<'space_members'>, 'space_id' | 'user_id' | 'role' | 'status'>;
export type SpaceProfile = Pick<Tables<'profiles'>, 'id' | 'display_name' | 'avatar'> & Partial<Pick<Tables<'profiles'>, 'deleted_at'>>;
export type SpaceExpense = Pick<Tables<'expenses'>, 'id' | 'space_id' | 'category_id' | 'paid_by' | 'amount' | 'date' | 'title' | 'notes'> & Partial<Pick<Tables<'expenses'>, 'created_by'>>;
export type SpaceSplit = Tables<'expense_splits'>;
export type SpaceSettlement = Pick<Tables<'settlements'>, 'id' | 'space_id' | 'paid_by' | 'paid_to' | 'amount' | 'date' | 'note'> & Partial<Pick<Tables<'settlements'>, 'created_by'>>;
export type SpaceCategory = Pick<Tables<'categories'>, 'id' | 'space_id' | 'name' | 'icon'> & Partial<Pick<Tables<'categories'>, 'created_by'>>;
export type SpaceSaving = Pick<Tables<'savings'>, 'id' | 'user_id' | 'category_id' | 'amount_saved' | 'date' | 'title' | 'note'>;
export type SpaceBudget = Pick<Tables<'budgets'>, 'id' | 'user_id' | 'category_id' | 'monthly_limit'>;
export type SpaceKind = Enums<'space_kind'>;

export const spaceKindLabels: Record<SpaceKind, string> = {
  couple: 'Couple', family: 'Family', roommates: 'Roommates', friends: 'Friends', other: 'Other',
};
export const spaceKinds = Object.keys(spaceKindLabels) as SpaceKind[];

export type SpaceSnapshot = {
  accountId: string;
  spaces: Space[];
  memberships: Membership[];
  profiles: SpaceProfile[];
  expenses: SpaceExpense[];
  splits: SpaceSplit[];
  settlements: SpaceSettlement[];
  categories: SpaceCategory[];
  savings: SpaceSaving[];
  budgets: SpaceBudget[];
};

type Functions = Database['public']['Functions'];
export type SpaceChanges = Pick<TablesUpdate<'spaces'>, 'name' | 'archived_at'> & { kind?: SpaceKind };
export type SpaceAdapter = {
  load(accountId: string): Promise<SpaceSnapshot>;
  create(accountId: string, args: Functions['create_space']['Args']): Promise<Space>;
  update(accountId: string, spaceId: string, changes: SpaceChanges): Promise<void>;
  leave(accountId: string, args: Functions['leave_space']['Args']): Promise<void>;
  saveBudget(accountId: string, budget: Pick<SpaceBudget, 'category_id' | 'monthly_limit'>): Promise<void>;
  removeBudget(accountId: string, id: string): Promise<void>;
};

export class SpaceAccessError extends Error {}

export const spaceRefreshOptions: Pick<RunOptions, 'discardCachedDataOnError'> = {
  discardCachedDataOnError: (error) => error instanceof SpaceAccessError,
};

export type SpaceRead = { snapshot: SpaceSnapshot; revision: number };

export function visibleSpaceSnapshot(view: LoadView<SpaceRead>, minimumRevision: number) {
  if (view.kind !== 'content' || view.staleError instanceof SpaceAccessError || view.data.revision < minimumRevision) return null;
  return view.data.snapshot;
}

export async function loadSpaceSnapshot(accountId: string, adapter: Pick<SpaceAdapter, 'load'>, isCurrentAccount: () => boolean) {
  if (!isCurrentAccount()) throw new SpaceAccessError('Account changed.');
  const snapshot = await adapter.load(accountId);
  if (!isCurrentAccount()) throw new SpaceAccessError('Account changed.');
  return validateSnapshot(accountId, snapshot);
}

export function validateSpaceName(value: string): string | null {
  const name = value.trim();
  return name && Array.from(name).length <= 60 ? name : null;
}

export function spacePermissions(space: Space, members: Membership[], accountId: string) {
  const active = members.filter((member) => member.space_id === space.id && member.status === 'active');
  const role = active.find((member) => member.user_id === accountId)?.role;
  const shared = space.type === 'shared';
  const canManage = shared && (role === 'owner' || role === 'admin');
  const ownerMustTransfer = shared && role === 'owner' && active.length > 1;
  return { role, canManage, canLeave: shared && !!role && !ownerMustTransfer, ownerMustTransfer,
    soleOwner: shared && role === 'owner' && active.length === 1,
    readOnly: !role || space.is_archived };
}

export function activeSpaceSelection(spaces: Space[], selectedId: string | null): Space | undefined {
  return spaces.find((space) => space.id === selectedId) ?? spaces.find((space) => space.type === 'personal');
}

/** Reapply the membership boundary even if a read returns cached or excess rows. */
export function validateSnapshot(accountId: string, snapshot: SpaceSnapshot): SpaceSnapshot {
  if (snapshot.accountId !== accountId) throw new SpaceAccessError('Space data belongs to a different account.');
  const activeIds = new Set(snapshot.memberships
    .filter((member) => member.user_id === accountId && member.status === 'active')
    .map((member) => member.space_id));
  const spaces = snapshot.spaces.filter((space) => activeIds.has(space.id));
  if (spaces.filter((space) => space.type === 'personal').length !== 1) {
    throw new SpaceAccessError('Your personal space could not be verified.');
  }
  const ids = new Set(spaces.map((space) => space.id));
  const memberships = snapshot.memberships.filter((member) => ids.has(member.space_id));
  const profileIds = new Set(memberships.map((member) => member.user_id));
  const categories = snapshot.categories.filter((category) => category.space_id === null || ids.has(category.space_id));
  const categoryIds = new Set(categories.map((category) => category.id));
  const expenses = snapshot.expenses.filter((expense) => ids.has(expense.space_id));
  const expenseSpaces = new Map(expenses.map((expense) => [expense.id, expense.space_id]));
  return {
    accountId, spaces, memberships, expenses, categories,
    profiles: snapshot.profiles.filter((profile) => profileIds.has(profile.id)),
    splits: snapshot.splits.filter((split) => expenseSpaces.get(split.expense_id) === split.space_id),
    settlements: snapshot.settlements.filter((settlement) => ids.has(settlement.space_id)),
    savings: snapshot.savings.filter((saving) => saving.user_id === accountId),
    budgets: snapshot.budgets.filter((budget) => budget.user_id === accountId && categoryIds.has(budget.category_id)),
  };
}
