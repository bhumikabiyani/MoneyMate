import * as SecureStore from 'expo-secure-store';
import { purgeLegacyGmailData, CleanupOutcome } from './legacyGmailCleanup';
import { fetchWithTimeout } from './requestTimeout';

const timedFetch = fetchWithTimeout();

let started: Promise<CleanupOutcome | null> | null = null;

/**
 * Runs the legacy Gmail credential cleanup at most once per app session.
 * Never throws and never blocks the UI (call without awaiting).
 */
export function runLegacyGmailCleanup(): Promise<CleanupOutcome | null> {
  if (!started) {
    started = purgeLegacyGmailData({
      getItem: (key) => SecureStore.getItemAsync(key),
      setItem: (key, value) => SecureStore.setItemAsync(key, value),
      deleteItem: (key) => SecureStore.deleteItemAsync(key),
      fetch: (url, init) => timedFetch(url, init as RequestInit),
    }).catch(() => null);
  }
  return started;
}
