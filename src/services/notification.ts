import Constants from 'expo-constants';
import { isRunningInExpoGo } from 'expo';
import { Platform } from 'react-native';
import type { DevicePushToken, NotificationResponse } from 'expo-notifications';

type Notifications = typeof import('expo-notifications');
let notifications: Notifications | null | undefined;
export const pushPlatform = Platform.OS === 'android' || Platform.OS === 'ios' ? Platform.OS : null;

function nativeNotifications(): Notifications | null {
  if (notifications !== undefined) return notifications;
  if (!pushPlatform || isRunningInExpoGo()) return (notifications = null);
  try { return (notifications = require('expo-notifications')); }
  catch { return (notifications = null); }
}

export function supportsPush() { return nativeNotifications() !== null; }

export async function readDevicePushToken(
  stillCurrent: () => boolean,
  requestPermission: boolean,
  rotatedToken?: DevicePushToken,
) {
  const api = nativeNotifications();
  if (!api || !stillCurrent()) return null;
  if (pushPlatform === 'android') {
    await api.setNotificationChannelAsync('default', { name: 'Default', importance: api.AndroidImportance.DEFAULT });
  }
  if (!stillCurrent()) return null;
  const allowed = (permission: Awaited<ReturnType<Notifications['getPermissionsAsync']>>) =>
    permission.granted || permission.ios?.status === api.IosAuthorizationStatus.PROVISIONAL;
  let permission = await api.getPermissionsAsync();
  if (!allowed(permission) && requestPermission && stillCurrent()) permission = await api.requestPermissionsAsync();
  if (!allowed(permission) || !stillCurrent()) return null;
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) return null;
  const result = await api.getExpoPushTokenAsync({ projectId, devicePushToken: rotatedToken });
  return stillCurrent() ? result.data : null;
}

export function watchPushToken(onChange: (raw: DevicePushToken) => void) {
  return nativeNotifications()?.addPushTokenListener(onChange);
}

export function listenForPushTaps(receive: (responseId: string, data: unknown) => void, signedIn: () => boolean) {
  const api = nativeNotifications();
  if (!api) return;
  api.setNotificationHandler({
    handleNotification: async () => {
      const show = signedIn();
      return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: false };
    },
  });
  function handle(response: NotificationResponse) {
    if (response.actionIdentifier === api?.DEFAULT_ACTION_IDENTIFIER) {
      const request = response.notification.request;
      receive(request.identifier, request.content.data);
    }
    try { api?.clearLastNotificationResponse(); } catch { /* earlier client */ }
  }
  const listener = api.addNotificationResponseReceivedListener(handle);
  try {
    const initial = api.getLastNotificationResponse();
    if (initial) handle(initial);
  } catch { /* an unsupported build has no initial response */ }
  return () => {
    listener.remove();
    api.setNotificationHandler(null);
  };
}
