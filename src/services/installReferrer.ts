import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { tokenFromInstallReferrer } from '../navigation/inviteLinks';

/**
 * Deferred invitations (#44). Someone without MoneyMate taps an invitation link;
 * Firebase Hosting sends them to Google Play with `referrer=invite%3D<token>`.
 * After installing, the first launch reads the token back here and opens the same
 * invitation preview as a tapped link: nothing joins until the person accepts,
 * and the server checks the token then.
 *
 * Play keeps returning the referrer for months, so it is used once per install:
 * the device remembers that it was read (never the token itself). An install from
 * an APK or the Play listing directly has no invitation, and the code in the
 * shared message still works from Home → Join a space.
 */
export const INSTALL_REFERRER_KEY = 'invite.installReferrer.read.v1';

type Dependencies = {
  platform: string;
  read(): Promise<string>;
  storage: Pick<typeof AsyncStorage, 'getItem' | 'setItem'>;
};

const device = (): Dependencies => ({
  platform: Platform.OS,
  // Loaded here so other platforms and tests never touch the native module.
  read: () => require('expo-application').getInstallReferrerAsync(),
  storage: AsyncStorage,
});

let running: Promise<string | null> | null = null;

/** The invitation token this install came from, once; otherwise null. */
export function recoverInstallInvite(dependencies: Dependencies = device()): Promise<string | null> {
  running ??= recover(dependencies).finally(() => { running = null; });
  return running;
}

async function recover({ platform, read, storage }: Dependencies): Promise<string | null> {
  if (platform !== 'android') return null;
  try {
    if (await storage.getItem(INSTALL_REFERRER_KEY)) return null;
    // A failed read (Play services busy or missing) is tried again next launch.
    const referrer = await read();
    // Remembered before use, so the invitation can't open twice.
    await storage.setItem(INSTALL_REFERRER_KEY, '1');
    return tokenFromInstallReferrer(referrer);
  } catch {
    return null;
  }
}
