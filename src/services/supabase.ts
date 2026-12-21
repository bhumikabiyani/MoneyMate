import { AppState, Platform } from 'react-native';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '../types/database';
import { safeProcessLock } from './authLock';
import { fetchWithTimeout } from './requestTimeout';
import { AUTH_STORAGE_KEY, secureSessionStorage } from './secureSessionStorage';

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';

export const isSupabaseConfigured =
  SUPABASE_URL.trim() !== '' &&
  SUPABASE_ANON_KEY.trim() !== '';

export const isLocalSupabase = /^http:\/\/(?:localhost|127\.0\.0\.1|10\.0\.2\.2):\d+\/?$/.test(SUPABASE_URL);

// Every request (database, auth, functions) gets a time limit: see requestTimeout.ts.
const timedFetch = fetchWithTimeout();

export const supabase = isSupabaseConfigured
  ? createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { fetch: timedFetch },
      auth: {
        // Session lives only in SecureStore (chunked, crash-safe); never AsyncStorage.
        storage: secureSessionStorage,
        storageKey: AUTH_STORAGE_KEY,
        persistSession: true,
        autoRefreshToken: true,
        // Native Google sign-in exchanges an ID token without an auth redirect.
        detectSessionInUrl: false,
        // Keep PKCE as the client default for flows that use a code exchange.
        flowType: 'pkce',
        // React Native has no Web Locks API: serialize auth operations in-process.
        lock: safeProcessLock,
      },
    })
  : null;

// Push requests pin the checked JWT per request. This client does not read,
// refresh, or acquire a lock on the active GoTrue session.
export const pinnedSupabase = isSupabaseConfigured
  ? createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, { accessToken: async () => null, global: { fetch: timedFetch } })
  : null;

// Refresh tokens only while the app is in the foreground (Supabase's React Native
// guidance): timers are unreliable in the background, and the session is refreshed
// on return if it expired meanwhile.
if (supabase && Platform.OS !== 'web') {
  if (AppState.currentState === 'active') supabase.auth.startAutoRefresh();
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}
