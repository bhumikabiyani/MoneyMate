import { AppState, Platform } from 'react-native';
import { createClient } from '@supabase/supabase-js';
import { safeProcessLock } from './authLock';
import { AUTH_STORAGE_KEY, secureSessionStorage } from './secureSessionStorage';

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';

export const isSupabaseConfigured =
  SUPABASE_URL.trim() !== '' &&
  SUPABASE_ANON_KEY.trim() !== '';

export const supabase = isSupabaseConfigured
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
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
