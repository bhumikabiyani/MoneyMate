import { supabase, isSupabaseConfigured } from './supabase';
import {
  User,
  Group,
  GroupMember,
  Expense,
  ExpenseSplit,
  Category,
  Settlement,
  Saving,
  Budget,
  BalanceDetail,
  Debt
} from '../types';
import { DEFAULT_CATEGORIES } from '../utils/constants';

// Database Service (Supabase Based)
export const DBService = {
  // ==========================================
  // USERS SERVICES
  // ==========================================
  async getUser(userId: string): Promise<User | null> {
    if (!isSupabaseConfigured || !supabase) return null;
    try {
      const { data, error } = await supabase.from('users').select('*').eq('id', userId).single();
      if (error) throw error;
      return data as User;
    } catch (e) {
      console.error('Error fetching user:', e);
      return null;
    }
  },

  async getAllUsers(): Promise<User[]> {
    if (!isSupabaseConfigured || !supabase) return [];
    try {
      const { data, error } = await supabase.from('users').select('*');
      if (error) throw error;
      return (data || []) as User[];
    } catch (e) {
      console.error('Error fetching all users:', e);
      return [];
    }
  },

  async createUser(name: string, avatar: string, deviceId: string): Promise<User> {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase not configured');
    const id = Math.random().toString(36).substring(2, 15);

    const newUser = {
      id,
      device_id: deviceId,
      name,
      avatar,
      created_at: new Date().toISOString(),
    };

    const { data, error } = await supabase.from('users').upsert([newUser]).select().single();
    if (error) throw error;
    return data as User;
  },

  async updateUserPushToken(userId: string, token: string): Promise<void> {
    if (!isSupabaseConfigured || !supabase) return;
    try {
      const { error } = await supabase
        .from('users')
        .update({ push_token: token })
        .eq('id', userId);
      if (error) throw error;
    } catch (e) {
      console.error('Error updating push token:', e);
    }
  },

  async clearUserPushToken(userId: string): Promise<void> {
    if (!isSupabaseConfigured || !supabase) return;
    const { error } = await supabase
      .from('users')
      .update({ push_token: null })
      .eq('id', userId);
    if (error) throw error;
  },

  async getUsersByIds(userIds: string[]): Promise<User[]> {
    if (!isSupabaseConfigured || !supabase || userIds.length === 0) return [];
    try {
      const { data, error } = await supabase.from('users').select('*').in('id', userIds);
      if (error) throw error;
      return data as User[];
    } catch (e) {
      console.error('Error fetching users by ids:', e);
      return [];
    }
  },

  // ==========================================
  // GROUPS SERVICES
  // ==========================================
  async getGroups(userId: string): Promise<Group[]> {
    if (!isSupabaseConfigured || !supabase) return [];
    try {
      const { data: members, error: memError } = await supabase
        .from('group_members')
        .select('group_id')
        .eq('user_id', userId);
        
      if (memError) throw memError;
      if (!members || members.length === 0) return [];

      const groupIds = members.map(m => m.group_id);
      const { data: groups, error: groupsError } = await supabase
        .from('groups')
        .select('*')
        .in('id', groupIds);
        
      if (groupsError) throw groupsError;
      return (groups || []).map((g: any) => ({
        ...g,
        is_archived: Boolean(g.is_archived),
      })) as Group[];
    } catch (e) {
      console.error('Error fetching groups:', e);
      return [];
    }
  },

  async archiveGroup(groupId: string, isArchived: boolean = true): Promise<void> {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase not configured');
    const { error } = await supabase
      .from('groups')
      .update({
        is_archived: isArchived,
        archived_at: isArchived ? new Date().toISOString() : null,
      })
      .eq('id', groupId);
    if (error) throw error;
  },

  async ensureMonthlyPersonalGroup(userId: string): Promise<Group | null> {
    if (!isSupabaseConfigured || !supabase) return null;
    try {
      const now = new Date();
      const currentMonthStr = now.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
      const currentExpectedName = `Personal - ${currentMonthStr}`;

      const allGroups = await this.getGroups(userId);

      // Auto-archive any previous monthly personal groups that are still active
      const monthlyPattern = /^Personal\s*-\s*([A-Za-z]+)\s*(\d{4})/i;
      for (const grp of allGroups) {
        const match = grp.name.match(monthlyPattern);
        if (match) {
          const isCurrentMonth = grp.name.trim().toLowerCase() === currentExpectedName.toLowerCase();
          if (!isCurrentMonth && !grp.is_archived) {
            // Older monthly personal group that is still active -> auto-archive it
            await this.archiveGroup(grp.id, true);
            grp.is_archived = true;
          }
        }
      }

      // Check if current month's personal group already exists
      const existingCurrent = allGroups.find(
        (g) => g.name.trim().toLowerCase() === currentExpectedName.toLowerCase()
      );

      if (existingCurrent) {
        if (existingCurrent.is_archived) {
          await this.archiveGroup(existingCurrent.id, false);
          existingCurrent.is_archived = false;
        }
        return existingCurrent;
      }

      // Create new monthly personal group for current month
      const newGroup = await this.createGroup(currentExpectedName, userId, true);
      return newGroup;
    } catch (e) {
      console.error('Error ensuring monthly personal group:', e);
      return null;
    }
  },

  async createGroup(name: string, userId: string, isPersonal: boolean = false): Promise<Group> {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase not configured');
    
    const groupId = Math.random().toString(36).substring(2, 15);
    const newGroup = {
      id: groupId,
      name,
      created_by: userId,
      created_at: new Date().toISOString(),
      is_archived: false,
      archived_at: null,
    };

    // Insert Group
    const { data: groupData, error: groupError } = await supabase.from('groups').insert([newGroup]).select().single();
    if (groupError) throw groupError;

    // Insert Members
    const membersToInsert = [
      {
        id: Math.random().toString(36).substring(2, 15),
        group_id: groupId,
        user_id: userId,
        joined_at: new Date().toISOString()
      }
    ];

    if (!isPersonal) {
      // Find other users in the system to automatically invite/add to the shared group
      const { data: otherUsers } = await supabase.from('users').select('id').neq('id', userId);
      if (otherUsers && otherUsers.length > 0) {
        otherUsers.forEach((u) => {
          membersToInsert.push({
            id: Math.random().toString(36).substring(2, 15),
            group_id: groupId,
            user_id: u.id,
            joined_at: new Date().toISOString()
          });
        });
      }
    }

    const { error: membersError } = await supabase.from('group_members').insert(membersToInsert);
    if (membersError) throw membersError;

    return groupData as Group;
  },

  async getGroupMembers(groupId: string): Promise<User[]> {
    if (!isSupabaseConfigured || !supabase) return [];
    try {
      const { data, error } = await supabase
        .from('group_members')
        .select('user_id, users(*)')
        .eq('group_id', groupId);

      if (error) throw error;
      if (!data) return [];

      return data.map((item: any) => item.users).filter(Boolean) as User[];
    } catch (e) {
      console.error('Error fetching group members:', e);
      return [];
    }
  },

  // ==========================================
  // EXPENSES SERVICES
  // ==========================================
  async getGroupExpenses(groupId: string): Promise<Expense[]> {
    if (!isSupabaseConfigured || !supabase) return [];
    try {
      const { data, error } = await supabase
        .from('expenses')
        .select('*')
        .eq('group_id', groupId)
        .order('date', { ascending: false });

      if (error) throw error;
      return (data || []) as Expense[];
    } catch (e) {
      console.error('Error fetching expenses:', e);
      return [];
    }
  },

  async getExpenseSplits(expenseIds: string[]): Promise<ExpenseSplit[]> {
    if (!isSupabaseConfigured || !supabase || expenseIds.length === 0) return [];
    try {
      const { data, error } = await supabase
        .from('expense_splits')
        .select('*')
        .in('expense_id', expenseIds);

      if (error) throw error;
      return (data || []) as ExpenseSplit[];
    } catch (e) {
      console.error('Error fetching expense splits:', e);
      return [];
    }
  },

  async addExpense(
    expenseData: Omit<Expense, 'id' | 'created_at'>,
    splitsData: Omit<ExpenseSplit, 'id' | 'expense_id'>[]
  ): Promise<Expense> {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase not configured');
    
    const expenseId = Math.random().toString(36).substring(2, 15);
    const newExpense = {
      ...expenseData,
      id: expenseId,
      created_at: new Date().toISOString(),
    };

    const { data: insertedExpense, error: expenseError } = await supabase.from('expenses').insert([newExpense]).select().single();
    if (expenseError) throw expenseError;

    const splitsToInsert = splitsData.map(split => ({
      ...split,
      id: Math.random().toString(36).substring(2, 15),
      expense_id: expenseId,
    }));

    const { error: splitsError } = await supabase.from('expense_splits').insert(splitsToInsert);
    if (splitsError) throw splitsError;

    return insertedExpense as Expense;
  },

  // ==========================================
  // SETTLEMENTS SERVICES
  // ==========================================
  async getGroupSettlements(groupId: string): Promise<Settlement[]> {
    if (!isSupabaseConfigured || !supabase) return [];
    try {
      const { data, error } = await supabase
        .from('settlements')
        .select('*')
        .eq('group_id', groupId)
        .order('date', { ascending: false });

      if (error) throw error;
      return (data || []) as Settlement[];
    } catch (e) {
      console.error('Error fetching settlements:', e);
      return [];
    }
  },

  async addSettlement(settlementData: Omit<Settlement, 'id'>): Promise<Settlement> {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase not configured');
    
    const id = Math.random().toString(36).substring(2, 15);
    const newSettlement = {
      ...settlementData,
      id,
    };

    const { data, error } = await supabase.from('settlements').insert([newSettlement]).select().single();
    if (error) throw error;

    return data as Settlement;
  },

  // ==========================================
  // SPLITWISE BALANCE ENGINE
  // ==========================================
  async calculateBalances(groupId: string): Promise<{ balances: BalanceDetail[]; debts: Debt[] }> {
    const members = await this.getGroupMembers(groupId);
    const expenses = await this.getGroupExpenses(groupId);
    const settlements = await this.getGroupSettlements(groupId);
    
    let splits: ExpenseSplit[] = [];
    if (expenses.length > 0 && isSupabaseConfigured && supabase) {
      const expenseIds = expenses.map(e => e.id);
      const { data } = await supabase.from('expense_splits').select('*').in('expense_id', expenseIds);
      if (data) splits = data as ExpenseSplit[];
    }

    // Initialize balance map
    const netBalances: Record<string, number> = {};
    members.forEach((m) => {
      netBalances[m.id] = 0;
    });

    // 1. Process Expenses & Splits
    expenses.forEach((expense) => {
      // Payer gets credit
      if (netBalances[expense.paid_by] !== undefined) {
        netBalances[expense.paid_by] += Number(expense.amount);
      }

      // Filter splits for this expense
      const expenseSplits = splits.filter((s) => s.expense_id === expense.id);
      expenseSplits.forEach((split) => {
        if (netBalances[split.user_id] !== undefined) {
          netBalances[split.user_id] -= Number(split.amount_owed);
        }
      });
    });

    // 2. Process Settlements
    settlements.forEach((settlement) => {
      if (netBalances[settlement.paid_by] !== undefined) {
        netBalances[settlement.paid_by] += Number(settlement.amount);
      }
      if (netBalances[settlement.paid_to] !== undefined) {
        netBalances[settlement.paid_to] -= Number(settlement.amount);
      }
    });

    // Map to list format
    const balances: BalanceDetail[] = members.map((m) => ({
      user_id: m.id,
      name: m.name,
      avatar: m.avatar,
      net_balance: Number((netBalances[m.id] || 0).toFixed(2)),
    }));

    // 3. Simplify Debts Algorithm (Minimize transactions)
    const creditors = balances
      .filter((b) => b.net_balance > 0.01)
      .map((b) => ({ ...b }))
      .sort((a, b) => b.net_balance - a.net_balance);

    const debtors = balances
      .filter((b) => b.net_balance < -0.01)
      .map((b) => ({ ...b, abs_balance: Math.abs(b.net_balance) }))
      .sort((a, b) => b.abs_balance - a.abs_balance);

    const debts: Debt[] = [];

    let cIdx = 0;
    let dIdx = 0;

    while (cIdx < creditors.length && dIdx < debtors.length) {
      const creditor = creditors[cIdx];
      const debtor = debtors[dIdx];

      const settleAmount = Math.min(creditor.net_balance, debtor.abs_balance);

      debts.push({
        from: debtor.user_id,
        from_name: debtor.name,
        to: creditor.user_id,
        to_name: creditor.name,
        amount: Number(settleAmount.toFixed(2)),
      });

      creditor.net_balance -= settleAmount;
      debtor.abs_balance -= settleAmount;

      if (creditor.net_balance < 0.01) {
        cIdx++;
      }
      if (debtor.abs_balance < 0.01) {
        dIdx++;
      }
    }

    return { balances, debts };
  },

  // ==========================================
  // SAVINGS SERVICES
  // ==========================================
  async getSavings(userId: string): Promise<Saving[]> {
    if (!isSupabaseConfigured || !supabase) return [];
    try {
      const { data, error } = await supabase
        .from('savings')
        .select('*')
        .eq('user_id', userId)
        .order('date', { ascending: false });

      if (error) throw error;
      return (data || []) as Saving[];
    } catch (e) {
      console.error('Error fetching savings:', e);
      return [];
    }
  },

  async addSaving(savingData: Omit<Saving, 'id'>): Promise<Saving> {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase not configured');
    const id = Math.random().toString(36).substring(2, 15);
    const newSaving = {
      ...savingData,
      id,
    };

    const { data, error } = await supabase.from('savings').insert([newSaving]).select().single();
    if (error) throw error;
    return data as Saving;
  },

  // ==========================================
  // BUDGETS SERVICES
  // ==========================================
  async getBudgets(userId: string): Promise<Budget[]> {
    if (!isSupabaseConfigured || !supabase) return [];
    try {
      const { data, error } = await supabase
        .from('budgets')
        .select('*')
        .eq('user_id', userId);

      if (error) throw error;
      return (data || []) as Budget[];
    } catch (e) {
      console.error('Error fetching budgets:', e);
      return [];
    }
  },

  async saveBudget(budgetData: Omit<Budget, 'id'>): Promise<Budget> {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase not configured');

    const { data: existing } = await supabase
      .from('budgets')
      .select('*')
      .eq('user_id', budgetData.user_id)
      .eq('category', budgetData.category)
      .single();

    if (existing) {
      const { data, error } = await supabase
        .from('budgets')
        .update({ monthly_limit: budgetData.monthly_limit })
        .eq('id', existing.id)
        .select()
        .single();
      if (error) throw error;
      return data as Budget;
    } else {
      const id = Math.random().toString(36).substring(2, 15);
      const newBudget = { ...budgetData, id };
      const { data, error } = await supabase.from('budgets').insert([newBudget]).select().single();
      if (error) throw error;
      return data as Budget;
    }
  },

  // ==========================================
  // CUSTOM CATEGORIES
  // ==========================================
  async getCategories(): Promise<Category[]> {
    if (!isSupabaseConfigured || !supabase) return DEFAULT_CATEGORIES;
    try {
      const { data, error } = await supabase.from('categories').select('*');
      if (error) throw error;
      
      const defaultIds = new Set(DEFAULT_CATEGORIES.map(c => c.id));
      const customCats = (data || [])
        .filter(c => !defaultIds.has(c.id))
        .map(c => ({
          ...c,
          is_custom: true
        })) as Category[];
      
      return [...DEFAULT_CATEGORIES, ...customCats];
    } catch (e) {
      console.error('Error fetching categories:', e);
      return DEFAULT_CATEGORIES;
    }
  },

  async addCustomCategory(name: string, iconEmoji: string): Promise<Category> {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase not configured');

    const all = await this.getCategories();
    const existing = all.find(c => c.name.toLowerCase() === name.toLowerCase());
    if (existing) return existing;

    const id = `custom_${name.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${Math.random().toString(36).substring(2, 5)}`;
    
    const newCategory = {
      id,
      name,
      icon: iconEmoji
    };

    const { data, error } = await supabase.from('categories').insert([newCategory]).select().single();
    if (error) throw error;

    return { ...data, is_custom: true } as Category;
  },

  // ==========================================
  // DELETE SERVICES
  // ==========================================
  async deleteExpense(expenseId: string): Promise<void> {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase not configured');
    
    await supabase.from('expense_splits').delete().eq('expense_id', expenseId);
    
    const { error } = await supabase.from('expenses').delete().eq('id', expenseId);
    if (error) throw error;
  },

  async deleteSettlement(settlementId: string): Promise<void> {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase not configured');
    const { error } = await supabase.from('settlements').delete().eq('id', settlementId);
    if (error) throw error;
  },
};
