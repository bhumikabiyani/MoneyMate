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
    console.log('Expo Push Token generated successfully:', token);

    if (Platform.OS === 'android') {
      Notifications.setNotificationChannelAsync('default', {
        name: 'default',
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
 * Sends a push notification using Expo's Push Notification endpoint
 */
export async function sendPushNotificationAsync(
  expoPushToken: string,
  title: string,
  body: string,
  data?: Record<string, any>
): Promise<void> {
  const message = {
    to: expoPushToken,
    sound: 'default',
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
    console.log('Notification send response:', result);
  } catch (error) {
    console.error('Error sending push notification:', error);
  }
}

/**
 * Fetches group members and triggers push notification alerts to everyone except the sender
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

    for (const member of members) {
      if (member.id !== senderId && member.push_token) {
        await sendPushNotificationAsync(member.push_token, title, body, data);
      }
    }
  } catch (error) {
    console.error('Error notifying group members:', error);
  }
}
