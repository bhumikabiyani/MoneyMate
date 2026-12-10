import AsyncStorage from '@react-native-async-storage/async-storage';
import { drainEvents, isListenerEnabled, openAccessSettings } from 'expense-inbox';
import { parseEventToExpense, InboxItem, ParsedExpenseDraft } from './inboxParse';

/**
 * Expense Inbox
 * -------------
 * Consumes payment notifications captured natively by the notification-listener
 * module (UPI apps, bank SMS and Gmail alert notifications), parses amounts/payees
 * out of them (see inboxParse.ts), dedupes, and keeps a persistent review queue
 * on this device. Statuses: pending -> added | ignored.
 *
 * There is no direct Gmail API access: email alerts are captured only from the
 * notification preview Android shows for the Gmail app.
 */

export type { InboxItem } from './inboxParse';

const STORAGE_KEY = 'expense.inbox.v1';
const MAX_ITEMS = 100;

async function readAll(): Promise<InboxItem[]> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as InboxItem[]) : [];
  } catch {
    return [];
  }
}

async function writeAll(items: InboxItem[]): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, MAX_ITEMS)));
  } catch (e) {
    console.warn('Inbox: failed to persist queue', e);
  }
}

export const InboxService = {
  isListenerEnabled,
  openAccessSettings,

  /**
   * Drain native notification events, parse them, dedupe (exact id + cross-source
   * soft key), and prepend new ones to the queue.
   */
  async syncNow(): Promise<number> {
    const existing = await readAll();
    const known = new Set(existing.map((i) => i.id));
    // Same payment can arrive from several apps (UPI app, bank SMS, email
    // notification): collapse by amount + payee within a 1-hour bucket.
    const softKeyOf = (d: { amount: number; payee: string; whenMs: number }) =>
      `${d.amount}|${d.payee.toLowerCase().trim()}|${Math.round(d.whenMs / (60 * 60 * 1000))}`;
    const softKnown = new Set(existing.map(softKeyOf));

    const drafts: ParsedExpenseDraft[] = [];

    const events = await drainEvents();
    for (const evt of events) {
      const parsed = parseEventToExpense(evt);
      if (parsed) drafts.push(parsed);
    }

    const fresh: InboxItem[] = [];
    for (const parsed of drafts) {
      const soft = softKeyOf(parsed);
      if (known.has(parsed.id) || softKnown.has(soft)) continue;
      known.add(parsed.id);
      softKnown.add(soft);
      fresh.push({ ...parsed, status: 'pending' });
    }

    if (fresh.length > 0) {
      fresh.sort((a, b) => b.whenMs - a.whenMs);
      await writeAll([...fresh, ...existing]);
    }
    return fresh.length;
  },

  async getPending(): Promise<InboxItem[]> {
    const items = await readAll();
    return items.filter((i) => i.status === 'pending').sort((a, b) => b.whenMs - a.whenMs);
  },

  async getPendingCount(): Promise<number> {
    return (await this.getPending()).length;
  },

  async markAdded(id: string): Promise<void> {
    const items = await readAll();
    await writeAll(items.map((i) => (i.id === id ? { ...i, status: 'added' } : i)));
  },

  async markIgnored(id: string): Promise<void> {
    const items = await readAll();
    await writeAll(items.map((i) => (i.id === id ? { ...i, status: 'ignored' } : i)));
  },

  async ignoreAll(): Promise<void> {
    const items = await readAll();
    await writeAll(items.map((i) => (i.status === 'pending' ? { ...i, status: 'ignored' } : i)));
  },
};
