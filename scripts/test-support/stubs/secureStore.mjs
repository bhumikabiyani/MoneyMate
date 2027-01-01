// In-memory stand-in for expo-secure-store (tests only). Enforces SecureStore's
// key alphabet and rejects values over 2048 bytes, so chunking bugs fail loudly.
// `secureFaults` injects failures: failSet(key, value) / failGet(key) / failDelete(key)
// return true to make that call throw; `writes` counts setItemAsync calls.
export const secureStore = new Map();
export const secureFaults = { failSet: null, failGet: null, failDelete: null };
export const secureStats = { writes: 0, maxValueBytes: 0 };
const KEY = /^[\w.-]+$/;
const check = (key) => {
  if (typeof key !== 'string' || !KEY.test(key)) throw new Error('Invalid SecureStore key');
};
export function resetSecureStore() {
  secureStore.clear();
  secureFaults.failSet = secureFaults.failGet = secureFaults.failDelete = null;
  secureStats.writes = 0;
  secureStats.maxValueBytes = 0;
}
export const AFTER_FIRST_UNLOCK = 0;
export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY = 1;
export async function getItemAsync(key) {
  check(key);
  if (secureFaults.failGet?.(key)) throw new Error('Could not decrypt the value');
  return secureStore.has(key) ? secureStore.get(key) : null;
}
export async function setItemAsync(key, value) {
  check(key);
  if (typeof value !== 'string') throw new Error('SecureStore values must be strings');
  const bytes = Buffer.byteLength(value, 'utf8');
  if (bytes > 2048) throw new Error('Value larger than 2048 bytes');
  if (secureFaults.failSet?.(key, value)) throw new Error('Keystore write failed');
  secureStats.writes += 1;
  secureStats.maxValueBytes = Math.max(secureStats.maxValueBytes, bytes);
  secureStore.set(key, value);
}
export async function deleteItemAsync(key) {
  check(key);
  if (secureFaults.failDelete?.(key)) throw new Error('Keystore delete failed');
  secureStore.delete(key);
}
