import { SpaceAccessError } from './spaces';

/** How often an open workspace with shared spaces confirms the account can still open them. */
export const ACCESS_CHECK_MS = 20_000;

export type SpaceAccess = { id: string; is_archived: boolean };

/** The spaces an account can open, in a form that compares equal when nothing changed. */
export function accessSignature(spaces: readonly SpaceAccess[]): string {
  return spaces.map((space) => `${space.id}:${space.is_archived ? 1 : 0}`).sort().join(',');
}

/**
 * Asks the server which spaces the account can open now. `changed` means the screens
 * show access the account no longer has (or lack access it has gained); `unknown`
 * means the check itself failed, for example offline, and proves nothing.
 */
export async function checkSpaceAccess(listed: string, probe: () => Promise<readonly SpaceAccess[]>) {
  try {
    return accessSignature(await probe()) === listed ? 'same' : 'changed';
  } catch (error) {
    return error instanceof SpaceAccessError ? 'changed' : 'unknown';
  }
}

/**
 * Checks access every `intervalMs` while `isActive()`, and calls `onChange` once when it
 * differs from `listed`. Nothing else tells an open screen that its member was removed.
 * Returns a stop function.
 */
export function watchSpaceAccess({ listed, probe, onChange, isActive, intervalMs = ACCESS_CHECK_MS, timers }: {
  listed: string; probe(): Promise<readonly SpaceAccess[]>; onChange(): void; isActive(): boolean; intervalMs?: number;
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
      if (result === 'changed') {
        onChange();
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
