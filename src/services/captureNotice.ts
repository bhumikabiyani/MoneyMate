import type { CaptureStatus } from 'expense-inbox';

export type CaptureNotice = { off: boolean; title: string; message: string };

/**
 * What the Inbox says while payments aren't being captured, or null when they are.
 * Without it an empty Inbox looks the same as one that can't fill.
 * `status` belongs to the account bound on this phone; another account's says nothing here.
 */
export function captureNotice({ supported, androidAccess, status, accountId }: {
  supported: boolean; androidAccess: boolean; status: CaptureStatus | null; accountId: string;
}): CaptureNotice | null {
  if (!supported) return null;
  if (!androidAccess) {
    return { off: true, title: 'Capture is off',
      message: 'New payments won’t appear here. Let MoneyMate read payment alerts and it will suggest expenses. Nothing is added until you say so.' };
  }
  if (status?.owner !== accountId || status.state === 'on') return null;
  return status.state === 'off'
    ? { off: true, title: 'Capture is off for this account', message: 'New payments won’t appear here until you turn it on.' }
    : { off: false, title: 'Capture is paused', message: 'MoneyMate couldn’t confirm your sign-in for a while. Connect to the internet and open the app again to resume.' };
}
