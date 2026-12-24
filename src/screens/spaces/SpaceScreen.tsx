import React, { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { SpaceEntryAction, SpaceShortcut } from '../../navigation/types';
import { SpaceDetailsScreen } from './SpaceDetailsScreen';
import { useSpaces } from './SpaceWorkspace';

/**
 * One space, pushed over the tabs so Android back and the iOS swipe work.
 * Writes require the workspace scope to be this space: whoever opens the screen
 * selects it first, and closing it returns the tabs to all spaces.
 */
export function SpaceScreen({ spaceId, shortcut, onShortcut, entry, onEntry, onBack }: {
  spaceId: string; shortcut?: SpaceShortcut; onShortcut(): void; entry?: SpaceEntryAction; onEntry(): void; onBack(): void;
}) {
  const workspace = useSpaces();
  const insets = useSafeAreaInsets();
  const latest = useRef(workspace);
  latest.current = workspace;
  useEffect(() => () => {
    if (latest.current.scope === spaceId) latest.current.select(null);
  }, [spaceId]);

  return <View className="flex-1 bg-canvas" style={{ paddingTop: insets.top }}>
    <SpaceDetailsScreen key={spaceId} spaceId={spaceId} shortcut={shortcut} onShortcut={onShortcut}
      entry={entry} onEntry={onEntry} onBack={onBack} />
  </View>;
}
