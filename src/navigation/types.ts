/** v1 (device-id) screens. Not mounted since issue #8; kept for porting to schema v2. */
export type RootStackParamList = {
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

/** Signed-in profile gate and post-onboarding application. */
export type AccountStackParamList = {
  AccountHome: undefined;
};

/** Authenticated tabs. */
export type SpacesTabParamList = {
  Dashboard: undefined;
  History: undefined;
  Analytics: undefined;
  Budgets: undefined;
  SavedInstead: { add?: number } | undefined;
  Inbox: undefined;
};
