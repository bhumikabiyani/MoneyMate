// In-memory stand-in for @react-native-async-storage/async-storage (tests only).
// `faults.failSetItem(key)` makes writes fail; `faults.delayGetMs` delays reads.
export const store = new Map();
export const faults = { failSetItem: null, delayGetMs: 0 };
const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : null);
const AsyncStorage = {
  // Snapshot at call time, then delay: like real storage, a slow read returns
  // the value as it was when the read started (this is what makes races visible)
  async getItem(key) { const v = store.has(key) ? store.get(key) : null; await sleep(faults.delayGetMs); return v; },
  async setItem(key, value) {
    if (faults.failSetItem && faults.failSetItem(key)) throw new Error('disk full');
    store.set(key, String(value));
  },
  async removeItem(key) { store.delete(key); },
  async getAllKeys() { return [...store.keys()]; },
  async multiRemove(keys) { for (const k of keys) store.delete(k); },
  async clear() { store.clear(); },
};
export default AsyncStorage;
