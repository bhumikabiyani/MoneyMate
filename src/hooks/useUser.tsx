import React from 'react';
import { User } from '../types';
import { authService } from '../services/auth';

/**
 * DEPRECATED. The v1 device-id identity is gone (issue #8): no device id, no
 * locally stored profile, no auto-created "Partner" user, no push-token sync.
 *
 * This shim only keeps the preserved v1 screens compiling until they are ported
 * to schema v2. It never exposes the authenticated user to the v1 data layer:
 * `user` is always null, so no legacy query can run for an authenticated account.
 * Use `useAuth()` for identity.
 */
interface LegacyUserContext {
  user: User | null;
  loading: boolean;
  deviceId: string | null;
  createUserProfile: (name: string, avatarEmoji: string, secondPersonName?: string) => Promise<User>;
  clearUserProfile: () => Promise<void>;
}

const LEGACY_USER: LegacyUserContext = {
  user: null,
  loading: false,
  deviceId: null,
  createUserProfile: async () => {
    throw new Error('Device-based profiles are no longer supported. Sign in with your email.');
  },
  clearUserProfile: async () => {
    await authService?.signOut();
  },
};

export const UserProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => <>{children}</>;

export const useUser = (): LegacyUserContext => LEGACY_USER;
