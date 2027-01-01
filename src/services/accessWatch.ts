import { SpaceAccessError } from './spaces';

/** How often an open workspace with shared spaces confirms the account can still open them. */
export const ACCESS_CHECK_MS = 20_000;

export type SpaceAccess = { id: string; is_archived: boolean };

/** The spaces an account can open, in a form that compares equal when nothing changed. */
export function accessSignature(spaces: readonly SpaceAccess[]): string {
  return spaces.map((space) => `${space.id}:${space.is_archived ? 1 : 0}`).sort().join(',');
}

/**
 * What changed in the spaces an account can open. `lost` are listed spaces it can no
 * longer open; `denied` means the server refused the check itself (signed out, or no
 * personal space), so every listed space is in doubt. Anything else, such as a space
 * added, archived or restored, has `lost` empty.
 */
export type AccessChange = { lost: string[]; denied: boolean };

const listedIds = (listed: string) => listed ? listed.split(',').map((entry) => entry.slice(0, entry.lastIndexOf(':'))) : [];

/**
 * Asks the server which spaces the account can open now. `same` means nothing changed;
 * `unknown` means the check itself failed, for example offline, and proves nothing.
 */
export async function checkSpaceAccess(listed: string, probe: () => Promise<readonly SpaceAccess[]>):
  Promise<'same' | 'unknown' | AccessChange> {
  try {
    const current = await probe();
    if (accessSignature(current) === listed) return 'same';
    const open = new Set(current.map((space) => space.id));
    return { lost: listedIds(listed).filter((id) => !open.has(id)), denied: false };
  } catch (error) {
    return error instanceof SpaceAccessError ? { lost: listedIds(listed), denied: true } : 'unknown';
  }
}

/**
 * `drop` hides the workspace until it reloads (refreshAccess): the open space, or all
 * access, is gone. `reload` refreshes in place, so the open screen and its form stay.
 * `openSpace` is the space whose screen is open, or null on the tabs.
 */
export function accessReaction({ lost, denied }: AccessChange, openSpace: string | null): 'drop' | 'reload' {
  return denied || (openSpace !== null && lost.includes(openSpace)) ? 'drop' : 'reload';
}

/**
 * Whether an open workspace should keep checking its access. It does whenever the
 * spaces it lists are on screen with shared spaces among them, including after a
 * refresh failed: a removal just after the connection dropped must still clear the
 * screen once the check gets through. (An access failure hides the list, so there is
 * nothing to watch then.) It waits while a reload is in flight.
 */
export function watchesAccess({ hasList, reloading, hasShared }: { hasList: boolean; reloading: boolean; hasShared: boolean }) {
  return hasList && !reloading && hasShared;
}

/**
 * Checks access every `intervalMs` while `isActive()`, and calls `onChange` once when it
 * differs from `listed`. Nothing else tells an open screen that its member was removed.
 * Returns a stop function.
 */
export function watchSpaceAccess({ listed, probe, onChange, isActive, intervalMs = ACCESS_CHECK_MS, timers }: {
  listed: string; probe(): Promise<readonly SpaceAccess[]>; onChange(change: AccessChange): void; isActive(): boolean; intervalMs?: number;
  timers?: { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };
}): () => void {
  const set = timers?.set ?? ((run: () => void, ms: number) => setTimeout(run, ms));
  const clear = timers?.clear ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  let stopped = false;
  let handle: unknown;
  const schedule = () => { handle = set(() => void tick(), intervalMs); };
  async function tick() {
    if (stopped) return;
    if (isActive()) {
      const result = await checkSpaceAccess(listed, probe);
      if (stopped) return;
      if (typeof result === 'object') {
        onChange(result);
        return;
      }
    }
    schedule();
  }
  schedule();
  return () => {
    stopped = true;
    clear(handle);
  };
}
