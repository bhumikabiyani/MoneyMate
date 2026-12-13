/** v1 (device-id) screens. Not mounted since issue #8; kept for porting to schema v2. */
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

/** Signed-out tree (issue #8): Google Sign-In only. */
export type AuthStackParamList = {
  SignIn: undefined;
};

/** Signed-in tree. Temporary until onboarding (#9) and the schema v2 screens (#12). */
export type AccountStackParamList = {
  AccountHome: undefined;
};
