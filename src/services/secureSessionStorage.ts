/**
 * Supabase Auth session storage backed only by Expo SecureStore.
 *
 * There is deliberately no AsyncStorage fallback: refresh and access tokens are
 * credentials and must stay in the platform keystore. If SecureStore fails,
 * the session is not persisted (the user signs in again) rather than being
 * written somewhere weaker.
 *
 * Layout for a logical key K (K must match [A-Za-z0-9._-]+, like SecureStore keys):
 *   K.m        manifest  {"v":1,"slot":"a"|"b","n":<chunks>,"len":<chars>,"sum":<fnv1a>}
 *   K.a.<i>    chunk i of slot a   (i < MAX_CHUNKS)
 *   K.b.<i>    chunk i of slot b
 *
 * - Values are split into chunks of at most CHUNK_BYTES UTF-8 bytes, because
 *   SecureStore warns about (and on some platforms rejects) values over 2048 bytes.
 * - Crash-safe replacement: a new value is written into the slot the manifest does
 *   NOT point at, then the manifest is rewritten (one SecureStore write: the commit
 *   point), then the old slot is deleted. A crash before the commit leaves the old
 *   value intact; a crash after it leaves the new value intact. Either way, stale
 *   chunks are removed by the next write.
 * - Corrupted or incomplete data (unparseable manifest, missing chunk, length or
 *   checksum mismatch, a keystore read error) is never returned: everything under
 *   the key is wiped and the session is treated as absent (signed out).
 *   Callers using preserveUnreadable fail closed without overwriting the value.
 * - SecureStore cannot list keys, so cleanup deletes the fixed key range
 *   [0, MAX_CHUNKS) of a slot; deleting a missing key is a no-op.
 * - Interrupted deletions: the manifest is removed first (the session is gone
 *   from then on). Chunks that survive an interrupted wipe could still hold a
 *   refresh token, so the first read in each process that finds no manifest
 *   sweeps both slots, even if no session is ever written again.
 *
 * Nothing here logs values. `onIssue` reports only the kind of problem.
 */
import * as SecureStore from 'expo-secure-store';

/** Storage key Supabase Auth uses for the session (also prefixes `-code-verifier` and `-user`). */
export const AUTH_STORAGE_KEY = 'moneymate.auth';

/** Max UTF-8 bytes per stored chunk (SecureStore's soft limit is 2048). */
export const CHUNK_BYTES = 1800;
/** Max chunks per value: 8 x 1800 B = 14.4 KB, several times a normal session. */
export const MAX_CHUNKS = 8;

const FORMAT_VERSION = 1;
const KEY_PATTERN = /^[A-Za-z0-9._-]+$/;

type Slot = 'a' | 'b';
type Manifest = { v: number; slot: Slot; n: number; len: number; sum: string };

export type StorageIssue =
  | 'corrupt' // manifest or chunks inconsistent: wiped
  | 'unreadable' // the keystore threw while reading: wiped
  | 'tooLarge' // value exceeds MAX_CHUNKS * CHUNK_BYTES: not stored
  | 'cleanupFailed'; // a stale chunk could not be deleted (harmless, retried next write)

/** Minimal async key-value surface (SecureStore in the app, a Map in tests). */
export interface SecureKeyValueBackend {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
}

/** The storage interface Supabase Auth expects (`auth.storage`). */
export interface SessionStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export class SessionTooLargeError extends Error {
  constructor() {
    super('Session is too large for secure storage');
    this.name = 'SessionTooLargeError';
  }
}

function utf8Length(codePoint: number): number {
  if (codePoint < 0x80) return 1;
  if (codePoint < 0x800) return 2;
  if (codePoint < 0x10000) return 3;
  return 4;
}

/** Splits on code-point boundaries so no chunk exceeds `maxBytes` UTF-8 bytes. */
export function splitIntoChunks(value: string, maxBytes: number = CHUNK_BYTES): string[] {
  if (value === '') return [''];
  const chunks: string[] = [];
  let current = '';
  let bytes = 0;
  for (const ch of value) {
    const size = utf8Length(ch.codePointAt(0)!);
    if (bytes + size > maxBytes) {
      chunks.push(current);
      current = '';
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  chunks.push(current);
  return chunks;
}

/** 32-bit FNV-1a over UTF-16 code units, as 8 hex chars. Detects corruption and mixed chunks. */
export function checksum(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function parseManifest(raw: string): Manifest | null {
  try {
    const m = JSON.parse(raw);
    if (
      m &&
      m.v === FORMAT_VERSION &&
      (m.slot === 'a' || m.slot === 'b') &&
      Number.isInteger(m.n) &&
      m.n >= 1 &&
      m.n <= MAX_CHUNKS &&
      Number.isInteger(m.len) &&
      m.len >= 0 &&
      typeof m.sum === 'string'
    ) {
      return m as Manifest;
    }
  } catch {
    // fall through
  }
  return null;
}

export function createChunkedSecureStorage(
  backend: SecureKeyValueBackend,
  options: { onIssue?: (issue: StorageIssue) => void; preserveUnreadable?: boolean } = {}
): SessionStorage {
  const report = (issue: StorageIssue) => {
    try {
      options.onIssue?.(issue);
    } catch {
      // diagnostics must never break storage
    }
  };

  async function onReadFailure(key: string, issue: 'corrupt' | 'unreadable'): Promise<null> {
    report(issue);
    // Treating an unreadable journal as absent could replace an in-flight request ID.
    if (options.preserveUnreadable) throw new Error('Secure data could not be read.');
    await wipeQuietly(key);
    return null;
  }

  const manifestKey = (key: string) => `${key}.m`;
  /** Keys whose orphan chunks were already swept in this process. */
  const swept = new Set<string>();
  const chunkKey = (key: string, slot: Slot, i: number) => `${key}.${slot}.${i}`;

  const assertKey = (key: string) => {
    if (!KEY_PATTERN.test(key)) throw new Error('Invalid secure storage key');
  };

  // All operations are serialized: SecureStore calls are not atomic across keys,
  // and a read interleaved with a replacement could otherwise see a mixed state.
  let tail: Promise<unknown> = Promise.resolve();
  const serialize = <T>(op: () => Promise<T>): Promise<T> => {
    const run = tail.then(op, op);
    tail = run.catch(() => undefined);
    return run;
  };

  /** Best-effort delete of chunk indices [from, MAX_CHUNKS) of a slot. */
  const deleteSlot = async (key: string, slot: Slot, from = 0) => {
    for (let i = from; i < MAX_CHUNKS; i++) {
      try {
        await backend.deleteItem(chunkKey(key, slot, i));
      } catch {
        report('cleanupFailed');
      }
    }
  };

  /** Removes the manifest first (the session is gone from that moment), then all chunks. */
  const wipe = async (key: string) => {
    await backend.deleteItem(manifestKey(key));
    await deleteSlot(key, 'a');
    await deleteSlot(key, 'b');
  };

  const wipeQuietly = async (key: string) => {
    try {
      await wipe(key);
    } catch {
      report('cleanupFailed');
    }
  };

  const readManifestForWrite = async (key: string): Promise<Manifest | null> => {
    let raw: string | null;
    try {
      raw = await backend.getItem(manifestKey(key));
    } catch {
      return options.preserveUnreadable ? onReadFailure(key, 'unreadable') : null;
    }
    if (raw === null) return null;
    const manifest = parseManifest(raw);
    return !manifest && options.preserveUnreadable ? onReadFailure(key, 'corrupt') : manifest;
  };

  return {
    getItem(key) {
      assertKey(key);
      return serialize(async () => {
        let rawManifest: string | null;
        try {
          rawManifest = await backend.getItem(manifestKey(key));
        } catch {
          return onReadFailure(key, 'unreadable');
        }
        if (rawManifest === null) {
          if (!swept.has(key)) {
            swept.add(key);
            await deleteSlot(key, 'a');
            await deleteSlot(key, 'b');
          }
          return null;
        }

        const manifest = parseManifest(rawManifest);
        if (!manifest) {
          return onReadFailure(key, 'corrupt');
        }

        let value = '';
        for (let i = 0; i < manifest.n; i++) {
          let chunk: string | null;
          try {
            chunk = await backend.getItem(chunkKey(key, manifest.slot, i));
          } catch {
            return onReadFailure(key, 'unreadable');
          }
          if (chunk === null) {
            return onReadFailure(key, 'corrupt');
          }
          value += chunk;
        }

        if (value.length !== manifest.len || checksum(value) !== manifest.sum) {
          return onReadFailure(key, 'corrupt');
        }
        return value;
      });
    },

    setItem(key, value) {
      assertKey(key);
      return serialize(async () => {
        const chunks = splitIntoChunks(String(value));
        if (chunks.length > MAX_CHUNKS) {
          report('tooLarge');
          throw new SessionTooLargeError();
        }

        const current = await readManifestForWrite(key);
        const target: Slot = current?.slot === 'a' ? 'b' : 'a';
        const previous: Slot = target === 'a' ? 'b' : 'a';

        // 1. Write the new value into the inactive slot (old value still committed).
        for (let i = 0; i < chunks.length; i++) {
          await backend.setItem(chunkKey(key, target, i), chunks[i]);
        }
        // 2. Commit: a single write switches readers to the new slot.
        const manifest: Manifest = {
          v: FORMAT_VERSION,
          slot: target,
          n: chunks.length,
          len: String(value).length,
          sum: checksum(String(value)),
        };
        await backend.setItem(manifestKey(key), JSON.stringify(manifest));
        // 3. Remove the previous value and anything left over from an interrupted write.
        await deleteSlot(key, previous);
        await deleteSlot(key, target, chunks.length);
      });
    },

    removeItem(key) {
      assertKey(key);
      return serialize(() => wipe(key));
    },
  };
}

/**
 * SecureStore backend. iOS: readable after the first unlock (so a background
 * token refresh works) and never migrated to another device. Android: values are
 * encrypted with a Keystore key; app data is excluded from backups (withNoBackup).
 */
export function createSecureStoreBackend(): SecureKeyValueBackend {
  const opts: SecureStore.SecureStoreOptions = {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  };
  return {
    getItem: (key) => SecureStore.getItemAsync(key, opts),
    setItem: (key, value) => SecureStore.setItemAsync(key, value, opts),
    deleteItem: (key) => SecureStore.deleteItemAsync(key, opts),
  };
}

/** The app's session storage (pass as `auth.storage` to createClient). */
export const secureSessionStorage: SessionStorage = createChunkedSecureStorage(createSecureStoreBackend());
