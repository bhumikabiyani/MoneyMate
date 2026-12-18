import React, { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft } from 'lucide-react-native';
import { Icon } from '../../components/ui/Icon';
import { PressableScale } from '../../components/ui/PressableScale';
import { Text } from '../../components/ui/Text';
import type { SpaceShortcut } from '../../navigation/types';
import { SpaceDetailsScreen } from './SpaceDetailsScreen';
import { useSpaces } from './SpaceWorkspace';

/**
 * One space, pushed over the tabs so Android back and the iOS swipe work.
 * Writes require the workspace scope to be this space: whoever opens the screen
 * selects it first, and closing it returns the tabs to all spaces.
 */
export function SpaceScreen({ spaceId, shortcut, onShortcut, onBack }: {
  spaceId: string; shortcut?: SpaceShortcut; onShortcut(): void; onBack(): void;
}) {
  const workspace = useSpaces();
  const insets = useSafeAreaInsets();
  const latest = useRef(workspace);
  latest.current = workspace;
  useEffect(() => () => {
    if (latest.current.scope === spaceId) latest.current.select(null);
  }, [spaceId]);

  return <View className="flex-1 bg-canvas" style={{ paddingTop: insets.top }}>
    <View className="flex-row items-center px-3 py-2">
      <PressableScale accessibilityRole="button" accessibilityLabel="Back" onPress={onBack}
        className="w-12 h-12 items-center justify-center rounded-full">
        <Icon icon={ChevronLeft} size={26} />
      </PressableScale>
      <Text variant="heading" accessibilityRole="header" numberOfLines={1} className="flex-1 ml-1 mr-3">
        {workspace.index?.spaces.get(spaceId)?.name ?? 'Space'}
      </Text>
    </View>
    <SpaceDetailsScreen key={spaceId} spaceId={spaceId} shortcut={shortcut} onShortcut={onShortcut} onBack={onBack} />
  </View>;
}
