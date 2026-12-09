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

export async function drainEvents(): Promise<RawInboxEvent[]> {
  try {
    return (await native?.drainEvents()) ?? [];
  } catch {
    return [];
  }
}
