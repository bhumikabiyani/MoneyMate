// Stand-in for the native expense-inbox module (tests only). Mirrors the native
// two-phase semantics of InboxEventLog: beginDrain() moves queued events into an
// in-flight batch that is returned again until ackDrain(batchId).
export const native = {
  queue: [],          // events captured natively, not yet handed out
  inflight: null,     // { batchId, events }
  enabled: true,
  calls: { begin: 0, ack: 0 },
  failBegin: false,   // beginDrain fails (native error)
  legacyBinary: false, // binary without beginDrain/ackDrain: one-shot drain
  beginDelayMs: 0,
  reset() {
    this.queue = []; this.inflight = null; this.enabled = true;
    this.calls = { begin: 0, ack: 0 }; this.failBegin = false; this.legacyBinary = false; this.beginDelayMs = 0;
  },
};
let seq = 0;
const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : null);

export async function beginDrain() {
  native.calls.begin++;
  await sleep(native.beginDelayMs);
  if (native.failBegin) return { batchId: null, events: [], failed: true };
  if (native.legacyBinary) {
    const events = native.queue; native.queue = [];
    return { batchId: null, events, failed: false };
  }
  if (!native.inflight && native.queue.length > 0) {
    native.inflight = { batchId: `b${++seq}`, events: native.queue };
    native.queue = [];
  }
  return native.inflight ? { batchId: native.inflight.batchId, events: [...native.inflight.events], failed: false } : { batchId: null, events: [], failed: false };
}
export async function ackDrain(batchId) {
  native.calls.ack++;
  if (native.inflight && native.inflight.batchId === batchId) { native.inflight = null; return true; }
  return false;
}
export async function drainEvents() { const b = await beginDrain(); if (b.batchId) await ackDrain(b.batchId); return b.events; }
export async function isListenerEnabled() { return native.enabled; }
export async function openAccessSettings() { return true; }
