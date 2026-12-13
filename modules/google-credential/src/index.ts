import { requireNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

/**
 * JS side of the GoogleCredential native module (Android Credential Manager).
 * signIn() resolves the Google ID token and the raw nonce whose SHA-256 is the
 * token's `nonce` claim; both go straight to supabase.auth.signInWithIdToken and
 * are never stored. Rejections carry a code only (see GoogleCredentialModule.kt).
 */
export type GoogleCredentialResult = { idToken: string; rawNonce: string };

type GoogleCredentialNative = {
  signIn(webClientId: string): Promise<GoogleCredentialResult>;
  signOut(): Promise<boolean>;
};

let native: GoogleCredentialNative | null = null;
if (Platform.OS === 'android') {
  try {
    native = requireNativeModule('GoogleCredential');
  } catch {
    native = null; // Expo Go / unbuilt client
  }
}

/** False when this binary does not include the module (then sign-in is unsupported). */
export const isGoogleCredentialAvailable = native !== null;

export function signIn(webClientId: string): Promise<GoogleCredentialResult> {
  if (!native) return Promise.reject(Object.assign(new Error('UNSUPPORTED'), { code: 'UNSUPPORTED' }));
  return native.signIn(webClientId);
}

export async function signOut(): Promise<boolean> {
  if (!native) return false;
  try {
    return await native.signOut();
  } catch {
    return false;
  }
}
