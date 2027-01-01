import {
  getCaptureStatus, isListenerEnabled, openAccessSettings, setAccountCaptureConsent, supportsAccountCaptureConsent,
  type CaptureStatus,
} from 'expense-inbox';

export interface InboxConsent {
  supported(): boolean;
  hasAndroidAccess(): Promise<boolean>;
  /** Whether the signed-in account is being captured; null when unknown. */
  status(): Promise<CaptureStatus | null>;
  openAndroidSettings(): Promise<boolean>;
  setConsent(accountId: string, allowed: boolean): Promise<boolean>;
}

export const inboxConsent: InboxConsent = {
  supported: supportsAccountCaptureConsent,
  hasAndroidAccess: isListenerEnabled,
  status: getCaptureStatus,
  openAndroidSettings: openAccessSettings,
  setConsent: setAccountCaptureConsent,
};
