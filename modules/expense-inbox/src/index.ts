import { requireNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

export type RawInboxEvent = {
  key: string;
  packageName: string;
  title: string | null;
  text: string | null;
  postTime: number;
};

/**
 * Native surface. Captured notifications are stored per account (capture owner);
 * nothing is captured while no owner is set. Binaries built before per-account
 * queues lack these functions: then the inbox does not sync at all, because their
 * single device-wide queue cannot be attributed to an account.
 */
type ExpenseInboxNative = {
  isListenerEnabled(): boolean;
  openAccessSettings(): Promise<boolean>;
  setCaptureOwner?(owner: string | null): Promise<boolean>;
  renewCaptureLease?(owner: string, untilMs: number): Promise<boolean>;
  getCaptureOwner?(): Promise<string | null>;
  getCaptureStatus?(): Promise<CaptureStatus | null>;
  setAccountCaptureConsent?(owner: string, allowed: boolean): Promise<boolean>;
  beginOwnedDrain?(owner: string): Promise<{ batchId: string | null; events: RawInboxEvent[] }>;
  ackOwnedDrain?(owner: string, batchId: string): Promise<boolean>;
  forgetOwner?(owner: string): Promise<boolean>;
};

/** The bound account; 'off' = no consent or Android access, 'paused' = the capture lease ran out. */
export type CaptureStatus = { owner: string; state: 'on' | 'off' | 'paused' };

export type DrainBatch = {
  /** Pass to ackDrain() once the events are persisted; null = nothing to acknowledge. */
  batchId: string | null;
  events: RawInboxEvent[];
  /** The native call failed (or is unsupported); events (if any) are still safely on disk. */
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

/** True if the installed binary keeps captured notifications per account. */
export function supportsOwnedQueues(): boolean {
  return (
    typeof native?.setCaptureOwner === 'function' &&
    typeof native?.renewCaptureLease === 'function' &&
    typeof native?.beginOwnedDrain === 'function' &&
    typeof native?.ackOwnedDrain === 'function'
  );
}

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

export function supportsAccountCaptureConsent(): boolean {
  return supportsOwnedQueues() && typeof native?.setAccountCaptureConsent === 'function';
}

/**
 * Deletes a deleted account's native queue and capture consent (#15). Refused
 * natively while that account is bound. Never throws; false if not done.
 */
export async function forgetOwner(owner: string): Promise<boolean> {
  if (!supportsOwnedQueues() || typeof native?.forgetOwner !== 'function') return false;
  try {
    return (await native.forgetOwner(owner)) === true;
  } catch {
    return false;
  }
}

/** Capture status of the account bound natively; null when signed out or unknown. Never throws. */
export async function getCaptureStatus(): Promise<CaptureStatus | null> {
  try {
    return (await native?.getCaptureStatus?.()) ?? null;
  } catch {
    return null;
  }
}

export async function setAccountCaptureConsent(owner: string, allowed: boolean): Promise<boolean> {
  try {
    return (await native?.setAccountCaptureConsent?.(owner, allowed)) === true;
  } catch {
    return false;
  }
}

/**
 * Binds the account new captures belong to (null = signed out: capture stops).
 * Binding a different account does not authorise capture by itself; see
 * renewCaptureLease. Resolves once durable natively. Never throws.
 */
export async function setCaptureOwner(owner: string | null): Promise<boolean> {
  if (!supportsOwnedQueues()) return false;
  try {
    return Boolean(await native!.setCaptureOwner!(owner));
  } catch {
    return false;
  }
}

/**
 * Authorises capture for the bound account until `untilMs` (natively capped at
 * 30 days). Call only after the account's session was confirmed with the server.
 * Never throws; false if refused.
 */
export async function renewCaptureLease(owner: string, untilMs: number): Promise<boolean> {
  if (!supportsOwnedQueues()) return false;
  try {
    return Boolean(await native!.renewCaptureLease!(owner, untilMs));
  } catch {
    return false;
  }
}

/**
 * Two-phase drain of `owner`'s queue: the returned events stay on disk until
 * ackDrain(owner, batchId). Natively refused unless `owner` is the current
 * capture owner. Never throws.
 */
export async function beginDrain(owner: string): Promise<DrainBatch> {
  if (!supportsOwnedQueues()) return { batchId: null, events: [], failed: native !== null };
  try {
    const res = await native!.beginOwnedDrain!(owner);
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
export async function ackDrain(owner: string, batchId: string): Promise<boolean> {
  if (!supportsOwnedQueues()) return false;
  try {
    return Boolean(await native!.ackOwnedDrain!(owner, batchId));
  } catch {
    return false;
  }
}
