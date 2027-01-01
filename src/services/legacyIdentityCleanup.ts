import * as SecureStore from 'expo-secure-store';
import { SECURE_STORE_KEYS } from '../utils/constants';

/**
 * Fresh start for device-id accounts (API contract, schema v2): the v1 profile and
 * device id stored on this device are no longer identity and are removed. Nothing
 * is sent anywhere. Idempotent; failures are retried on the next launch.
 */
export async function clearLegacyDeviceIdentity(): Promise<void> {
  for (const key of [SECURE_STORE_KEYS.USER_PROFILE, SECURE_STORE_KEYS.DEVICE_ID]) {
    try {
      await SecureStore.deleteItemAsync(key);
    } catch {
      // retried next launch
    }
  }
}
