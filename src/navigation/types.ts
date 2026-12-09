export type RootStackParamList = {
  Welcome: undefined;
  MainTabs: undefined;
  GroupDetails: {
    groupId: string;
    openExpenseModal?: boolean;
    // Expense Inbox auto-import prefill
    prefillAmount?: string;
    prefillTitle?: string;
    prefillDateMs?: number;
    inboxItemId?: string;
  };
  Settle: { groupId: string; defaultDebtorId?: string; defaultCreditorId?: string; defaultAmount?: number };
  Inbox: undefined;
};

export type MainTabParamList = {
  Dashboard: undefined;
  Analytics: undefined;
  SavedInsteadTab: undefined; // renamed slightly to distinguish if needed
  Budgets: undefined;
  History: undefined;
};
