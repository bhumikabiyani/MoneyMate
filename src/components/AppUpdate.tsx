import React, { useEffect, useState } from 'react';
import { AppState, View } from 'react-native';
import * as Updates from 'expo-updates';
import app from '../../app.json';
import { createUpdateCheck, UPDATE_OPEN_INTERVAL_MS, versionLabel } from '../services/appUpdates';
import { Button } from './Button';
import { Text } from './ui/Text';

// Outside the component: opening the app again mounts a new Home in the same process.
const checkForUpdate = createUpdateCheck(Updates);

/** On Home once an update has been downloaded. Home has no form open, so restarting here loses nothing. */
export function UpdateReady() {
  const { isUpdatePending } = Updates.useUpdates();
  const [restarting, setRestarting] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void checkForUpdate(UPDATE_OPEN_INTERVAL_MS);
    const listener = AppState.addEventListener('change', (next) => { if (next === 'active') void checkForUpdate(); });
    return () => listener.remove();
  }, []);
  if (!isUpdatePending) return null;

  const restart = async () => {
    setRestarting(true);
    setFailed(false);
    try {
      await Updates.reloadAsync();
    } catch {
      setRestarting(false);
      setFailed(true);
    }
  };
  return <View className="flex-row items-center rounded-card bg-surface border border-line p-4 mb-3">
    <View className="flex-1 mr-3">
      <Text variant="bodyStrong">Update ready</Text>
      <Text variant="label" tone="muted" className="mt-0.5">
        {failed ? 'Couldn’t restart. Close MoneyMate and open it again.' : 'Restart to use the latest version.'}</Text>
    </View>
    <Button title="Restart" accessibilityLabel="Restart to update MoneyMate" size="sm" loading={restarting} onPress={() => { void restart(); }} />
  </View>;
}

/** The running version, at the end of Account. */
export function AppVersion() {
  return <Text variant="caption" tone="muted" selectable className="text-center mt-6">
    {versionLabel(app.expo.version, {
      version: process.env.EXPO_PUBLIC_UPDATE_VERSION, id: Updates.updateId, isEmbeddedLaunch: Updates.isEmbeddedLaunch })}</Text>;
}
