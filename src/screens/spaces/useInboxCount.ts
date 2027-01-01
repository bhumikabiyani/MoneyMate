import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { InboxService } from '../../services/inbox';

/** Payments waiting in the Inbox, for the tab badge. Re-read whenever the app comes back to the front. */
export function useInboxCount(accountId: string): [count: number, setCount: (count: number) => void] {
  const [state, setState] = useState({ accountId, count: 0 });
  const setCount = useCallback((count: number) => setState({ accountId, count }), [accountId]);
  useEffect(() => {
    let active = true;
    const read = async () => {
      try {
        await InboxService.syncNow(accountId);
        const items = await InboxService.getPending(accountId);
        if (active) setCount(items.length);
      } catch { /* The Inbox itself reports problems; a badge only counts. */ }
    };
    void read();
    const listener = AppState.addEventListener('change', (next) => { if (next === 'active') void read(); });
    return () => { active = false; listener.remove(); };
  }, [accountId, setCount]);
  return [state.accountId === accountId ? state.count : 0, setCount];
}
