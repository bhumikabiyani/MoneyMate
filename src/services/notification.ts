import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { isRunningInExpoGo } from 'expo';
import { DBService } from './db';

// Safely require expo-notifications only when not running inside Expo Go on Android
// In Expo SDK 53+, expo-notifications throws an error when imported in Expo Go on Android.
let Notifications: typeof import('expo-notifications') | null = null;
const isExpoGoAndroid = isRunningInExpoGo() && Platform.OS === 'android';

if (!isExpoGoAndroid) {
  try {
    Notifications = require('expo-notifications');
    Notifications?.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
        shouldShowBanner: true,
        shouldShowList: true,
      }),
    });
  } catch (e) {
    console.warn('Could not load expo-notifications:', e);
  }
}

// Must match the channel created in registerForPushNotificationsAsync.
// Messages sent without a channelId fall into Android's fallback channel and
// lose the MAX importance / sound / vibration configuration.
const ANDROID_CHANNEL_ID = 'default';

type PushTicket = {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: { error?: string };
};

/**
 * Register for push notifications, retrieve Expo push token, and setup Android channels
 */
export async function registerForPushNotificationsAsync(): Promise<string | undefined> {
  if (isExpoGoAndroid || !Notifications) {
    console.log('Push notifications are not supported in Expo Go on Android. Use a development build.');
    return undefined;
  }
  // iOS Simulators cannot register for push notifications. Android emulators with Play Services can.
  if (!Device.isDevice) {
    if (Platform.OS === 'ios') {
      console.log('Must use physical device for Push Notifications on iOS (simulators will fail to register)');
      return undefined;
    }
    console.log('Registering for Push Notifications on Android Emulator (requires Google Play Services)');
  }

  try {
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;

    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }

    if (finalStatus !== 'granted') {
      console.log('Failed to get push token: permission not granted');
      return undefined;
    }

    const projectId =
      Constants?.expoConfig?.extra?.eas?.projectId ??
      Constants?.easConfig?.projectId;

    if (!projectId) {
      console.warn('EAS Project ID not found in app config. Ensure EAS is configured.');
    }

    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    // The token is a send capability for this device: never log it (not even a prefix).

    if (Platform.OS === 'android') {
      // Await so the channel definitely exists before any notification can arrive.
      await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
        name: 'Default',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#FF231F7C',
      });
    }

    return token;
  } catch (error) {
    console.error('Error registering for push notifications:', error);
    return undefined;
  }
}

/**
 * Sends a push notification using Expo's Push Notification endpoint.
 * Returns the Expo push ticket so callers can react to permanent token errors.
 */
export async function sendPushNotificationAsync(
  expoPushToken: string,
  title: string,
  body: string,
  data?: Record<string, any>
): Promise<PushTicket | null> {
  const message = {
    to: expoPushToken,
    sound: 'default',
    channelId: ANDROID_CHANNEL_ID,
    priority: 'high',
    title,
    body,
    data: data || {},
  };

  try {
    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Accept-encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(message),
    });

    const result = await response.json();
    const ticket: PushTicket | undefined = result?.data;
    if (!ticket) {
      // Don't log the payload: it can contain recipients' push tokens
      console.warn('Unexpected push response payload');
      return null;
    }
    if (ticket.status !== 'ok') {
      // Error details can include the recipient's push token: log the error code only
      console.warn('Push ticket error:', ticket.details?.error ?? 'unknown');
    }
    return ticket;
  } catch (error) {
    console.error('Error sending push notification:', error);
    return null;
  }
}

/**
 * Fetches group members and triggers push notification alerts to everyone except the sender.
 * - Dedupes tokens (same physical device holding multiple profiles).
 * - Clears tokens that Expo reports as permanently unregistered.
 */
export async function notifyGroupMembersAsync(
  groupId: string,
  senderId: string,
  title: string,
  body: string,
  data?: Record<string, any>
): Promise<void> {
  try {
    const members = await DBService.getGroupMembers(groupId);

    // Exclude by id AND by token — a second profile on the sender's device
    // shares the same Expo token and must not be notified either.
    const senderToken = members.find((m) => m.id === senderId)?.push_token;

    const queuedTokens = new Set<string>();
    const targets = members.filter((member) => {
      if (member.id === senderId) return false;
      const token = member.push_token;
      if (!token || token === senderToken) return false;
      if (queuedTokens.has(token)) return false;
      queuedTokens.add(token);
      return true;
    });

    await Promise.all(
      targets.map(async (member) => {
        const ticket = await sendPushNotificationAsync(member.push_token!, title, body, data);
        if (ticket?.status === 'error' && ticket.details?.error === 'DeviceNotRegistered') {
          // No user identifiers in logs
          await DBService.clearUserPushToken(member.id).catch((e) =>
            console.warn('Failed to clear stale push token:', e)
          );
        }
      })
    );
  } catch (error) {
    console.error('Error notifying group members:', error);
  }
}

/**
 * Subscribe to notification taps/cold-starts made visible to the user.
 * Returns a no-op subscription where notifications aren't supported (Expo Go Android).
 */
export function addNotificationTapListener(
  callback: (data: Record<string, any>) => void
): { remove: () => void } {
  if (!Notifications) return { remove: () => undefined };
  return Notifications.addNotificationResponseReceivedListener((response) => {
    const data = response?.notification?.request?.content?.data;
    if (data && typeof data === 'object') {
      callback(data as Record<string, any>);
    }
  });
}

/**
 * Data from the notification that cold-launched the app, if any.
 */
export async function getInitialNotificationData(): Promise<Record<string, any> | null> {
  if (!Notifications) return null;
  try {
    const response = await Notifications.getLastNotificationResponseAsync();
    const data = response?.notification?.request?.content?.data;
    return data && typeof data === 'object' ? (data as Record<string, any>) : null;
  } catch {
    return null;
  }
}
