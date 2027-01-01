import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Alert, AppState, Linking } from 'react-native';
import type { DevicePushToken } from 'expo-notifications';
import { authService, pushDevice } from '../services/auth';
import { listenForPushTaps, pushPlatform, readDevicePushToken, supportsPush, watchPushToken } from '../services/notification';
import { authenticatedScreenReads } from '../services/screenData';
import { SpaceAccessError } from '../services/spaces';
import { Button } from '../components/Button';
import { createPushIntent, type PushAuth, type PushTarget } from './pushIntent';

function currentAuth(): PushAuth {
  const state = authService?.getState();
  if (state?.status === 'loading') return { status: 'loading' };
  if (state?.status === 'signedIn') {
    const epoch = authService?.getReadGeneration(state.userId);
    if (epoch != null) return { status: 'signedIn', accountId: state.userId, epoch };
  }
  return { status: 'signedOut' };
}

export const appIntent = createPushIntent(currentAuth);

export function AppLinkListener() {
  useEffect(() => {
    appIntent.syncAuth();
    const revision = appIntent.initialRevision();
    let active = true;
    const links = Linking.addEventListener('url', ({ url }) => appIntent.receiveShortcut(url));
    void Linking.getInitialURL().then((url) => {
      if (active) appIntent.receiveShortcut(url, revision);
    }).catch(() => undefined);
    const unsubscribe = authService?.subscribe(appIntent.syncAuth);
    const remove = listenForPushTaps(appIntent.receive, () => currentAuth().status === 'signedIn');
    return () => { active = false; links.remove(); unsubscribe?.(); remove?.(); };
  }, []);
  return null;
}

let sequence = 0;
let prompting = false;
async function registerDevice(accountId: string, prompt = false, rotatedToken?: DevicePushToken, verifyOwnership = false) {
  const epoch = authService?.getReadGeneration(accountId);
  if (epoch == null || !pushDevice || !pushPlatform || (prompting && !prompt)) return false;
  const attempt = ++sequence;
  const current = () => attempt === sequence && authService?.getReadGeneration(accountId) === epoch;
  prompting ||= prompt;
  try {
    const token = await readDevicePushToken(current, prompt, rotatedToken);
    return !!token && current() && await pushDevice.register(accountId, token, pushPlatform, verifyOwnership);
  } catch {
    return false;
  } finally {
    if (prompt) prompting = false;
  }
}

export function ReadyNavigation({ accountId, open }: { accountId: string; open(target: PushTarget): void }) {
  const target = useSyncExternalStore(appIntent.subscribe, appIntent.snapshot);
  useEffect(() => {
    void registerDevice(accountId);
    const rotation = watchPushToken((next) => { void registerDevice(accountId, false, next); });
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') void registerDevice(accountId, false, undefined, true);
    });
    return () => { ++sequence; rotation?.remove(); foreground.remove(); };
  }, [accountId]);

  useEffect(() => {
    const reads = authenticatedScreenReads;
    if (!target || target.accountId !== accountId || !reads) return;
    let active = true;
    // Only a definite access answer drops the tap: on a cold start the first read often
    // fails while the session refreshes, which used to leave the user on Home.
    void appIntent.authorize(target, reads.canOpenSpace, { retryable: (error) => !(error instanceof SpaceAccessError) }).then((allowed) => {
      if (!active || !appIntent.isCurrent(target)) return;
      if (allowed) open(target);
      else appIntent.dismiss(target);
    });
    return () => { active = false; };
  }, [accountId, open, target]);
  return null;
}

export function EnablePushButton({ accountId }: { accountId: string }) {
  const [busy, setBusy] = useState(false);
  if (!supportsPush()) return null;
  function enable() {
    if (prompting || authService?.getReadGeneration(accountId) == null) return;
    const epoch = authService.getReadGeneration(accountId);
    setBusy(true);
    void registerDevice(accountId, true).then((registered) => {
      if (authService?.getReadGeneration(accountId) !== epoch) return;
      setBusy(false);
      Alert.alert(registered ? 'Push notifications enabled' : 'Could not enable push notifications',
        registered ? undefined : 'Check Android or iOS notification settings and try again.');
    });
  }
  return <Button title="Enable push notifications" variant="outline" loading={busy} onPress={enable} />;
}
