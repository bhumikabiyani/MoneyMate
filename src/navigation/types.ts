import type { NavigatorScreenParams } from '@react-navigation/native';
import type { InboxLink } from './pushIntent';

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

export type InsightsView = 'spending' | 'budgets' | 'saved';

/** A form to open as soon as a space has loaded. */
export type SpaceShortcut = 'expense' | 'settlement';
/** An entry to act on when a space opens: edit or delete it from the all-spaces Activity tab. */
export type SpaceEntryAction = { kind: 'expense' | 'settlement'; id: string; action: 'edit' | 'delete' };

/** Authenticated tabs. `Add` is an action in the tab bar; it never becomes the current screen. */
export type SpacesTabParamList = {
  Home: undefined;
  Activity: undefined;
  Add: undefined;
  Insights: { view?: InsightsView; add?: number } | undefined;
  Inbox: { open?: InboxLink & { id: number } } | undefined;
};

/** Screens pushed over the tabs. */
export type SpacesStackParamList = {
  Tabs: NavigatorScreenParams<SpacesTabParamList> | undefined;
  Space: { spaceId: string; shortcut?: SpaceShortcut; entry?: SpaceEntryAction };
  Account: undefined;
};
