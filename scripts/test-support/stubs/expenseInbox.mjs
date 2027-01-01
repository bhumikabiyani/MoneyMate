// Stand-in for the native expense-inbox module (tests only). Mirrors
// OwnedInboxStore + InboxEventLog:
// - capture happens only while an account is bound AND its lease is valid
//   (renewCaptureLease after a confirmed session); otherwise events are dropped;
//   re-binding the same account keeps its lease, a new account starts without;
// - each owner has its own two-phase queue: beginDrain() moves queued events into
//   an in-flight batch that is returned again until ackDrain(batchId);
// - drains are honoured only for the current capture owner;
// - `legacyQueue` is the device-wide queue of earlier binaries: never drained.
// `native.queue = [...]` means "these notifications are captured now".
const consent = new Map();
const queues = new Map(); // owner -> { queue, inflight }
const slot = (owner) => {
  if (!queues.has(owner)) queues.set(owner, { queue: [], inflight: null });
  return queues.get(owner);
};
export const native = {
  owner: null,
  leaseUntil: 0,
  legacyQueue: [],
  enabled: true,
  calls: { begin: 0, ack: 0, setOwner: 0, renew: 0 },
  failBegin: false,   // beginDrain fails (native error)
  unsupported: false, // binary built before per-account queues
  beginDelayMs: 0,
  /** True while the bound account may capture. */
  get capturing() { return Boolean(this.owner) && this.leaseUntil > Date.now(); },
  /** The native rule in full (OwnedInboxStore.activeLocked): bound, leased AND consented. */
  get capturingWithConsent() { return this.capturing && consent.get(this.owner) === true; },
  /** Events captured now go to the capturing account's queue (dropped otherwise). */
  get queue() { return this.owner ? slot(this.owner).queue : []; },
  set queue(events) { if (this.capturing) slot(this.owner).queue = events; },
  get inflight() { return this.owner ? slot(this.owner).inflight : null; },
  queueOf(owner) { return slot(owner).queue; },
  inflightOf(owner) { return slot(owner).inflight; },
  consentFor(owner) { return consent.get(owner) === true; },
  pendingOf(owner) { const s = slot(owner); return s.queue.length + (s.inflight ? s.inflight.events.length : 0); },
  reset() {
    queues.clear();
    consent.clear();
    this.owner = null; this.leaseUntil = 0; this.legacyQueue = []; this.enabled = true;
    this.calls = { begin: 0, ack: 0, setOwner: 0, renew: 0 }; this.failBegin = false; this.unsupported = false; this.beginDelayMs = 0; this.forgotten = []; this.consentFault = null;
  },
};
let seq = 0;
const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : null);
const VALID_OWNER = /^[A-Za-z0-9-]{1,64}$/; // tests use short ids like 'alice'

export function supportsOwnedQueues() { return !native.unsupported; }

export async function setCaptureOwner(owner) {
  if (native.unsupported) return false;
  if (owner !== null && !VALID_OWNER.test(owner)) return false;
  native.calls.setOwner++;
  if (owner !== native.owner) native.leaseUntil = 0;
  native.owner = owner;
  return true;
}

const MAX_LEASE_MS = 30 * 24 * 60 * 60 * 1000;
export async function renewCaptureLease(owner, untilMs) {
  if (native.unsupported || !native.owner || owner !== native.owner) return false;
  const now = Date.now();
  const until = Math.min(untilMs, now + MAX_LEASE_MS);
  if (until <= now) return false;
  native.calls.renew++;
  native.leaseUntil = until;
  return true;
}

export async function beginDrain(owner) {
  if (native.unsupported) return { batchId: null, events: [], failed: true };
  native.calls.begin++;
  await sleep(native.beginDelayMs);
  if (native.failBegin) return { batchId: null, events: [], failed: true };
  if (owner !== native.owner) return { batchId: null, events: [], failed: false };
  const s = slot(owner);
  if (!s.inflight && s.queue.length > 0) {
    s.inflight = { batchId: `b${++seq}`, events: s.queue };
    s.queue = [];
  }
  return s.inflight ? { batchId: s.inflight.batchId, events: [...s.inflight.events], failed: false } : { batchId: null, events: [], failed: false };
}
export async function ackDrain(owner, batchId) {
  native.calls.ack++;
  if (native.unsupported || owner !== native.owner) return false;
  const s = slot(owner);
  if (s.inflight && s.inflight.batchId === batchId) { s.inflight = null; return true; }
  return false;
}
/** Mirrors OwnedInboxStore.forgetOwner: refused while bound; removes the queue and consent. */
export async function forgetOwner(owner) {
  if (native.unsupported || owner === native.owner) return false;
  native.forgotten = [...(native.forgotten ?? []), owner];
  queues.delete(owner);
  consent.delete(owner);
  return true;
}
/** Mirrors OwnedInboxStore.status(). */
export async function getCaptureStatus() {
  if (native.unsupported || !native.owner) return null;
  const allowed = native.enabled && consent.get(native.owner) === true;
  return { owner: native.owner, state: !allowed ? 'off' : native.leaseUntil > Date.now() ? 'on' : 'paused' };
}
export async function isListenerEnabled() { return native.enabled; }
export async function openAccessSettings() { return true; }

export function supportsAccountCaptureConsent() { return !native.unsupported; }
export async function setAccountCaptureConsent(owner, allowed) {
  // consentFault: 'false' | 'throw' makes revoking consent fail (account deletion tests)
  if (!allowed && native.consentFault === 'throw') throw new Error('native consent write failed');
  if (!allowed && native.consentFault === 'false') return false;
  if (native.unsupported || owner !== native.owner || (allowed && !native.enabled)) return false;
  consent.set(owner, allowed);
  return true;
}
