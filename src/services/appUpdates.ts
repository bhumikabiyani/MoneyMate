/**
 * Over-the-air updates: when to look for one, and what to call the running version.
 *
 * expo-updates already looks at every cold start and downloads in the background.
 * Android can keep the app alive for days, so this also looks when it comes back to
 * the front. Nothing here restarts the app: that could lose a half-typed expense, so
 * a downloaded update waits for a tap on Home or for the next cold start.
 */
export const UPDATE_CHECK_INTERVAL_MS = 15 * 60_000;

export interface UpdateSource {
  isEnabled: boolean;
  checkForUpdateAsync(): Promise<{ isAvailable: boolean; isRollBackToEmbedded?: boolean }>;
  fetchUpdateAsync(): Promise<unknown>;
}

/** Returns a check for each return to the foreground. The start of the app counts as the first check. */
export function createUpdateCheck(source: UpdateSource, now: () => number = Date.now, interval = UPDATE_CHECK_INTERVAL_MS) {
  let last = now();
  let running = false;
  return async (): Promise<void> => {
    if (!source.isEnabled || running || now() - last < interval) return;
    running = true;
    last = now();
    try {
      const result = await source.checkForUpdateAsync();
      if (result.isAvailable || result.isRollBackToEmbedded) await source.fetchUpdateAsync();
    } catch {
      // Offline, or the update server failed: the next check tries again.
    } finally {
      running = false;
    }
  };
}

/**
 * "Version 1.0.0" for the code inside the APK, "Version 1.0.0.2" for the second update
 * published for 1.0.0. The publish command sets the number (scripts/publish-update.mjs).
 * An update published without it shows the start of its id instead.
 */
export function versionLabel(version: string, update: { version?: string; id: string | null; isEmbeddedLaunch: boolean }): string {
  if (update.isEmbeddedLaunch || !update.id) return `Version ${version}`;
  return update.version ? `Version ${update.version}` : `Version ${version} · update ${update.id.slice(0, 8)}`;
}
