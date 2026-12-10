import { requireNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

export type RawInboxEvent = {
  key: string;
  packageName: string;
  title: string | null;
  text: string | null;
  postTime: number;
};

type ExpenseInboxNative = {
  isListenerEnabled(): boolean;
  openAccessSettings(): Promise<boolean>;
  drainEvents(): Promise<RawInboxEvent[]>;
  // Added with the two-phase queue; absent in older installed binaries
  beginDrain?(): Promise<{ batchId: string | null; events: RawInboxEvent[] }>;
  ackDrain?(batchId: string): Promise<boolean>;
};

export type DrainBatch = {
  /** Pass to ackDrain() once the events are persisted; null = nothing to acknowledge. */
  batchId: string | null;
  events: RawInboxEvent[];
  /** The native call failed; events (if any) are still safely on disk. */
  failed: boolean;
};

let native: ExpenseInboxNative | null = null;
if (Platform.OS === 'android') {
  try {
    native = requireNativeModule('ExpenseInbox');
  } catch {
    // Expo Go / web / unbuilt client: module absent.
    native = null;
  }
}

export const isInboxNativeAvailable = native !== null;

export async function isListenerEnabled(): Promise<boolean> {
  try {
    return native?.isListenerEnabled() ?? false;
  } catch {
    return false;
  }
}

export async function openAccessSettings(): Promise<boolean> {
  try {
    return (await native?.openAccessSettings()) ?? false;
  } catch {
    return false;
  }
}

/**
 * Two-phase drain: the returned events stay on disk until ackDrain(batchId).
 * Falls back to the one-shot drainEvents() on binaries built before this API
 * (then batchId is null and the events are already removed natively).
 * Never throws.
 */
export async function beginDrain(): Promise<DrainBatch> {
  if (!native) return { batchId: null, events: [], failed: false };
  try {
    if (typeof native.beginDrain !== 'function') {
      const events = await native.drainEvents();
      return { batchId: null, events: Array.isArray(events) ? events : [], failed: false };
    }
    const res = await native.beginDrain();
    return {
      batchId: typeof res?.batchId === 'string' ? res.batchId : null,
      events: Array.isArray(res?.events) ? res.events : [],
      failed: false,
    };
  } catch {
    return { batchId: null, events: [], failed: true };
  }
}

/** Deletes an acknowledged batch natively. Never throws; false if not acknowledged. */
export async function ackDrain(batchId: string): Promise<boolean> {
  try {
    return typeof native?.ackDrain === 'function' ? Boolean(await native.ackDrain(batchId)) : false;
  } catch {
    return false;
  }
}

/** @deprecated One-shot drain (events are removed before JS persists them). Use beginDrain/ackDrain. */
export async function drainEvents(): Promise<RawInboxEvent[]> {
  try {
    return (await native?.drainEvents()) ?? [];
  } catch {
    return [];
  }
}
