import {
  isListenerEnabled, openAccessSettings, setAccountCaptureConsent, supportsAccountCaptureConsent,
} from 'expense-inbox';

export interface InboxConsent {
  supported(): boolean;
  hasAndroidAccess(): Promise<boolean>;
  openAndroidSettings(): Promise<boolean>;
  setConsent(accountId: string, allowed: boolean): Promise<boolean>;
}

export const inboxConsent: InboxConsent = {
  supported: supportsAccountCaptureConsent,
  hasAndroidAccess: isListenerEnabled,
  openAndroidSettings: openAccessSettings,
  setConsent: setAccountCaptureConsent,
};
