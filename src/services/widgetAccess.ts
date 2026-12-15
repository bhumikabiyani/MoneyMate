import type { SessionStorage } from './secureSessionStorage';
import { SpaceAccessError, type Space } from './spaces';

type Ticket = { revision: number; accountId: string | null | undefined };
export type WidgetBalance = { space: Space; balance: number };
type Selection = { accountId: string; spaceId: string };

export function createWidgetAccess() {
  let ticket: Ticket = { revision: 0, accountId: undefined };
  const listeners = new Set<(mode: 'neutral' | 'refresh') => void>();
  function emit(mode: 'neutral' | 'refresh') {
    for (const listener of listeners) listener(mode);
  }
  return {
    snapshot: () => ticket,
    current: (value: Ticket) => ticket === value,
    bind(accountId: string | null) {
      if (ticket.accountId !== accountId) {
        ticket = { revision: ticket.revision + 1, accountId };
        emit('neutral');
      }
    },
    invalidate() {
      ticket = { ...ticket, revision: ticket.revision + 1 };
      emit('neutral');
    },
    refresh() { emit('refresh'); },
    subscribe(listener: (mode: 'neutral' | 'refresh') => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export const widgetAccess = createWidgetAccess();

export function createWidgetController(
  access: ReturnType<typeof createWidgetAccess>,
  storage: SessionStorage,
  resolveAccount: (ticket: Ticket) => Promise<string | null>,
  list: (account: string, ticket: Ticket) => Promise<Space[]>,
  balance: (account: string, spaceId: string, ticket: Ticket) => Promise<WidgetBalance>,
  timeoutMs = 4500,
) {
  const key = (id: number) => `widget.space.v2.${id}`;
  let tail: Promise<unknown> = Promise.resolve();
  const serialize = <T>(action: () => Promise<T>) => {
    const result = tail.then(action, action);
    tail = result.catch(() => undefined);
    return result;
  };

  async function read(id: number): Promise<Selection | null> {
    const raw = await storage.getItem(key(id));
    if (!raw) return null;
    const selection = JSON.parse(raw) as Partial<Selection>;
    return typeof selection.accountId === 'string' && typeof selection.spaceId === 'string'
      ? { accountId: selection.accountId, spaceId: selection.spaceId } : null;
  }

  async function checked<T>(run: (id: string, ticket: Ticket, valid: () => boolean) => Promise<T>): Promise<T | null> {
    const ticket = access.snapshot();
    if (ticket.accountId === null) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expired = false;
    const valid = () => !expired && access.current(ticket);
    try {
      return await Promise.race([
        (async () => {
          const account = await resolveAccount(ticket);
          if (!account || !valid() || (ticket.accountId && ticket.accountId !== account)) return null;
          const result = await run(account, ticket, valid);
          return valid() ? result : null;
        })(),
        new Promise<null>((resolve) => { timer = setTimeout(() => { expired = true; resolve(null); }, timeoutMs); }),
      ]);
    } catch {
      return null;
    } finally { clearTimeout(timer); }
  }

  return {
    async choices() {
      return checked(async (accountId, ticket) => ({ accountId, spaces: await list(accountId, ticket) }));
    },

    async select(widgetId: number, accountId: string, spaceId: string) {
      return checked(async (currentId, ticket, valid) => {
        if (currentId !== accountId) return null;
        const data = await balance(currentId, spaceId, ticket);
        return serialize(async () => {
          if (!valid() || data.space.is_archived) return null;
          await storage.setItem(key(widgetId), JSON.stringify({ accountId, spaceId }));
          return valid() ? data : null;
        });
      });
    },

    async read(widgetId: number) {
      return checked(async (accountId, ticket, valid) => {
        const selection = await read(widgetId);
        if (!selection || selection.accountId !== accountId || !valid()) return null;
        try {
          const data = await balance(accountId, selection.spaceId, ticket);
          const latest = await read(widgetId);
          return data.space.is_archived || latest?.accountId !== accountId || latest.spaceId !== selection.spaceId ? null : data;
        } catch (err) {
          if (err instanceof SpaceAccessError && valid()) {
            await serialize(async () => {
              const latest = await read(widgetId);
              if (valid() && latest?.accountId === accountId && latest.spaceId === selection.spaceId) {
                await storage.removeItem(key(widgetId));
              }
            });
          }
          return null;
        }
      });
    },

    forget(widgetId: number) {
      return serialize(() => storage.removeItem(key(widgetId)));
    },

    /** Removes this widget's selection if it belongs to `accountId` (account deletion, #15). */
    forgetAccount(widgetId: number, accountId: string) {
      return serialize(async () => {
        const selection = await read(widgetId).catch(() => null);
        if (selection?.accountId === accountId) await storage.removeItem(key(widgetId));
      });
    },
  };
}
