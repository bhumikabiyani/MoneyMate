import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { authService } from '../services/auth';
import { googleAuth } from '../services/googleAuth';
import { accountDeletion } from '../services/accountDeletionInstance';
import type { AuthResult, AuthState } from '../services/auth';
import { foregroundAction } from './authLifecycle';


interface AuthContextValue {
  state: AuthState;
  /** False when this build has no Supabase URL/key or no Google Web client ID. */
  configured: boolean;
  signInWithGoogle(): Promise<AuthResult<{ userId: string }>>;
  signOut(): Promise<AuthResult<{ revokedOnServer: boolean }>>;
}

const NOT_CONFIGURED: AuthResult<any> = { ok: false, error: 'notConfigured' };
const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const service = authService;
  const [state, setState] = useState<AuthState>(
    service ? service.getState() : { status: 'signedOut', reason: 'none' }
  );
  const stateRef = useRef(state);
  stateRef.current = state;
  const lastValidatedRef = useRef(0);

  // Session restore and auth events
  useEffect(() => {
    if (!service) return;
    let active = true;
    const unsubscribe = service.subscribe((s) => active && setState(s));
    service.start().then((s) => {
      if (!active) return;
      setState(s);
      lastValidatedRef.current = Date.now();
      if (s.status === 'signedIn' && !s.offline) void service.validateSession();
    });
    return () => {
      active = false;
      unsubscribe();
      service.stop();
    };
  }, [service]);

  // Finish an interrupted account deletion's local cleanup (#15) once the app is
  // no longer signed in as that account. Never while the session is restoring.
  const settledAccount = state.status === 'signedIn' ? state.userId : state.status;
  useEffect(() => {
    void accountDeletion?.reconcile();
  }, [settledAccount]);

  // Back in the foreground: retry an offline session; periodically confirm a
  // signed-in one with the server (detects revocation and deleted users).
  useEffect(() => {
    if (!service) return;
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      const current = stateRef.current;
      if (current.status === 'signedOut' && current.reason === 'captureCleanupPending') {
        void service.signOut();
        return;
      }
      const action = foregroundAction(current, lastValidatedRef.current, Date.now());
      if (action === 'restore') {
        void service.getSession().then((s) => {
          if (s.status === 'signedIn' && !s.offline) return service.validateSession();
        });
      } else if (action === 'validate') {
        lastValidatedRef.current = Date.now();
        void service.validateSession();
      }
    });
    return () => sub.remove();
  }, [service]);

  const signInWithGoogle = useCallback(
    () => (service ? service.signInWithGoogle() : Promise.resolve(NOT_CONFIGURED)),
    [service]
  );
  const signOut = useCallback(
    () => (service ? service.signOut() : Promise.resolve(NOT_CONFIGURED)),
    [service]
  );

  const value = useMemo<AuthContextValue>(
    () => ({ state, configured: !!service && googleAuth.isConfigured, signInWithGoogle, signOut }),
    [state, service, signInWithGoogle, signOut]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}
