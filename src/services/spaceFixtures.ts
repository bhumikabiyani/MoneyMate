import type { MemberManagementAdapter } from './invitations';
import { createMemberFixtures } from './memberFixtures';
import {
  SpaceAccessError, spaceKinds, spacePermissions, validateSnapshot, validateSpaceName,
  type Space, type SpaceAdapter, type SpaceKind, type SpaceSnapshot,
} from './spaces';

/** In-memory sample data. The signed-in ID partitions the fixture without using any account profile data. */
export function createSpaceFixture(accountId: string, today = new Date()): SpaceAdapter & { members: MemberManagementAdapter } {
  const partner = 'sample-riley';
  const third = 'sample-sam';
  const former = 'sample-jamie';
  const personal = 'sample-personal';
  const household = 'sample-household';
  const trip = 'sample-trip';
  const friends = 'sample-friends';
  const archived = 'sample-archived';
  const makeSpace = (id: string, name: string, kind: SpaceKind | null, at: string | null = null): Space => ({
    id, name, type: kind === null ? 'personal' : 'shared', kind, is_archived: at !== null, archived_at: at,
  });
  const date = today.toISOString();
  const lastMonth = new Date(today.getFullYear(), today.getMonth() - 1, 15, 12).toISOString();
  let sequence = 0;
  const data: SpaceSnapshot = {
    accountId,
    spaces: [
      makeSpace(personal, 'My finances', null), makeSpace(household, 'Household', 'family'),
      makeSpace(trip, 'Weekend trip', 'friends'), makeSpace(friends, 'Friends', 'friends'),
      makeSpace(archived, 'Old apartment', 'roommates', date),
    ],
    memberships: [
      { space_id: personal, user_id: accountId, role: 'owner', status: 'active' },
      { space_id: household, user_id: accountId, role: 'owner', status: 'active' },
      { space_id: household, user_id: partner, role: 'admin', status: 'active' },
      { space_id: household, user_id: third, role: 'member', status: 'active' },
      { space_id: household, user_id: former, role: 'member', status: 'left' },
      { space_id: trip, user_id: accountId, role: 'admin', status: 'active' },
      { space_id: trip, user_id: partner, role: 'owner', status: 'active' },
      { space_id: friends, user_id: accountId, role: 'member', status: 'active' },
      { space_id: friends, user_id: third, role: 'owner', status: 'active' },
      { space_id: archived, user_id: accountId, role: 'owner', status: 'active' },
    ],
    profiles: [
      { id: accountId, display_name: 'You', avatar: '🙂' },
      { id: partner, display_name: 'Riley', avatar: '🌻' },
      { id: third, display_name: 'Sam', avatar: '🦊' },
      { id: former, display_name: 'Jamie', avatar: '🌙' },
    ],
    categories: [
      { id: 'food', name: 'Food', icon: '🍽️', space_id: null },
      { id: 'travel', name: 'Travel', icon: '🚌', space_id: null },
      { id: 'home', name: 'Home', icon: '🏠', space_id: null },
    ],
    expenses: [
      { id: 'lunch', space_id: personal, title: 'Lunch', amount: 250, paid_by: accountId, category_id: 'food', date, notes: null },
      { id: 'groceries', space_id: household, title: 'Groceries', amount: 1200, paid_by: partner, category_id: 'food', date, notes: null },
      { id: 'train', space_id: trip, title: 'Train tickets', amount: 1600, paid_by: accountId, category_id: 'travel', date, notes: null },
      { id: 'rent', space_id: archived, title: 'Repairs', amount: 500, paid_by: accountId, category_id: 'home', date: lastMonth, notes: null },
    ],
    splits: [
      { expense_id: 'lunch', space_id: personal, user_id: accountId, amount_owed: 250 },
      { expense_id: 'groceries', space_id: household, user_id: accountId, amount_owed: 400 },
      { expense_id: 'groceries', space_id: household, user_id: partner, amount_owed: 350 },
      { expense_id: 'groceries', space_id: household, user_id: third, amount_owed: 350 },
      { expense_id: 'groceries', space_id: household, user_id: former, amount_owed: 100 },
      { expense_id: 'train', space_id: trip, user_id: accountId, amount_owed: 800 },
      { expense_id: 'train', space_id: trip, user_id: partner, amount_owed: 800 },
      { expense_id: 'rent', space_id: archived, user_id: accountId, amount_owed: 500 },
    ],
    settlements: [
      { id: 'sample-transfer', space_id: household, paid_by: accountId, paid_to: partner, amount: 50, date, note: null },
    ],
    savings: [{ id: 'sample-saving', user_id: accountId, category_id: 'food', amount_saved: 180, title: 'Made coffee at home', date, note: null }],
    budgets: [{ id: 'sample-budget', user_id: accountId, category_id: 'food', monthly_limit: 2500 }],
  };

  const memberFixture = createMemberFixtures(data);

  function requireAccount(requester: string) {
    if (requester !== accountId) throw new SpaceAccessError('This workspace belongs to another account.');
  }

  function requireSpace(requester: string, spaceId: string) {
    requireAccount(requester);
    const space = data.spaces.find((item) => item.id === spaceId);
    if (!space) throw new SpaceAccessError('Space access changed.');
    const permissions = spacePermissions(space, data.memberships, accountId);
    if (!permissions.role) throw new SpaceAccessError('Space access changed.');
    return { space, permissions };
  }

  return {
    members: memberFixture.adapter,
    async load(requester) {
      requireAccount(requester);
      return validateSnapshot(accountId, {
        ...data, spaces: data.spaces.map((space) => ({ ...space })),
        memberships: data.memberships.map((member) => ({ ...member })),
        budgets: data.budgets.map((budget) => ({ ...budget })),
      });
    },
    async create(requester, { p_name, p_kind }) {
      requireAccount(requester);
      const name = validateSpaceName(p_name);
      if (!name || !spaceKinds.includes(p_kind)) throw new Error('Enter a valid name and space kind.');
      const space = makeSpace(`sample-created-${++sequence}`, name, p_kind);
      data.spaces.push(space);
      data.memberships.push({ space_id: space.id, user_id: requester, role: 'owner', status: 'active' });
      return { ...space };
    },
    async update(requester, spaceId, changes) {
      const { space, permissions } = requireSpace(requester, spaceId);
      if (!permissions.canManage) throw new SpaceAccessError('Only an owner or admin can change this shared space.');
      const name = changes.name === undefined ? space.name : validateSpaceName(changes.name);
      if (!name || (changes.kind !== undefined && !spaceKinds.includes(changes.kind))) throw new Error('Enter a valid name and space kind.');
      space.name = name;
      if (changes.kind !== undefined) space.kind = changes.kind;
      if (changes.archived_at !== undefined) {
        space.archived_at = changes.archived_at;
        space.is_archived = changes.archived_at !== null;
      }
    },
    async leave(requester, { p_space_id }) {
      const { space, permissions } = requireSpace(requester, p_space_id);
      if (!permissions.canLeave) throw new SpaceAccessError(permissions.ownerMustTransfer
        ? 'Transfer ownership before leaving this space.' : 'You cannot leave your personal space.');
      const member = data.memberships.find((row) => row.space_id === p_space_id && row.user_id === requester)!;
      member.status = 'left';
      memberFixture.revokeForSpace(space.id);
      if (permissions.soleOwner) {
        space.is_archived = true;
        space.archived_at = new Date().toISOString();
      }
    },
    async saveBudget(requester, budget) {
      requireAccount(requester);
      if (!Number.isFinite(budget.monthly_limit) || budget.monthly_limit <= 0 ||
          !validateSnapshot(accountId, data).categories.some((category) => category.id === budget.category_id)) {
        throw new Error('Choose a category and enter a valid limit.');
      }
      const existing = data.budgets.find((row) => row.category_id === budget.category_id);
      if (existing) existing.monthly_limit = budget.monthly_limit;
      else data.budgets.push({ id: `sample-budget-${++sequence}`, user_id: requester, ...budget });
    },
    async removeBudget(requester, id) {
      requireAccount(requester);
      const at = data.budgets.findIndex((row) => row.id === id);
      if (at < 0) throw new Error('This budget was already deleted.');
      data.budgets.splice(at, 1);
    },
  };
}
