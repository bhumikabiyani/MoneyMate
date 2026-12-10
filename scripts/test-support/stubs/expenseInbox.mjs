// Stand-in for the native expense-inbox module (tests only).
export const native = { queue: [], enabled: true, drained: 0 };
export async function drainEvents() { native.drained++; const out = native.queue; native.queue = []; return out; }
export async function isListenerEnabled() { return native.enabled; }
export async function openAccessSettings() {}
