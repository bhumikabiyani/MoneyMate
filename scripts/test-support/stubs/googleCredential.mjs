// Stand-in for the google-credential native module (Android Credential Manager),
// tests only. Mirrors GoogleCredentialModule.kt: each signIn() makes a fresh raw
// nonce (32 random bytes, hex) and hands SHA-256(raw) to the "Google" side, which
// puts it in the ID token's nonce claim; resolves { idToken, rawNonce }.
// `credential.next` is a queue of outcomes:
//   { mint: (hashedNonce) => idToken }  -> success
//   { mint, rawNonce: 'x' }              -> success but with a different raw nonce
//   'cancelled' | { code: 'NO_CREDENTIAL' | 'UNSUPPORTED' | 'FAILED' | ... } -> rejection
import { createHash, randomBytes } from 'node:crypto';

export const credential = {
  next: [],
  available: true,
  delayMs: 0,
  signedIn: false,
  lastNonce: null, // { raw, hashed } of the last attempt (for assertions)
  calls: { signIn: 0, signOut: 0 },
  reset() {
    this.next = []; this.available = true; this.delayMs = 0; this.signedIn = false; this.lastNonce = null;
    this.calls = { signIn: 0, signOut: 0 };
  },
};

export const sha256Hex = (value) => createHash('sha256').update(value, 'utf8').digest('hex');
const coded = (code) => Object.assign(new Error(code), { code });
const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : null);
let open = false;

export const isGoogleCredentialAvailable = true;

export async function signIn(webClientId) {
  credential.calls.signIn++;
  if (!credential.available) throw coded('UNSUPPORTED');
  if (!webClientId) throw coded('NOT_CONFIGURED');
  if (open) throw coded('IN_PROGRESS');
  open = true;
  try {
    await sleep(credential.delayMs);
    const outcome = credential.next.length ? credential.next.shift() : 'cancelled';
    if (outcome === 'cancelled') throw coded('CANCELLED');
    if (outcome.code) throw coded(outcome.code);
    const raw = randomBytes(32).toString('hex');
    const hashed = sha256Hex(raw);
    credential.lastNonce = { raw, hashed };
    credential.signedIn = true;
    return { idToken: outcome.mint(hashed), rawNonce: outcome.rawNonce ?? raw };
  } finally {
    open = false;
  }
}

export async function signOut() {
  credential.calls.signOut++;
  credential.signedIn = false;
  return true;
}
