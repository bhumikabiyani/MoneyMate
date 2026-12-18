import React from 'react';
import { View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { Modal } from '../../components/Modal';
import { Icon } from '../../components/ui/Icon';
import { ListRow } from '../../components/ui/ListRow';
import type { Space } from '../../services/spaces';
import { SpaceTile, spaceSubtitle } from './spaceDisplay';

/** Asks which space an action is for. */
export function SpacePicker({ title, spaces, onPick, onClose }: {
  title: string; spaces: Space[]; onPick(space: Space): void; onClose(): void;
}) {
  return <Modal visible title={title} onClose={onClose}>
    <View className="rounded-card bg-surface border border-line overflow-hidden">
      {spaces.map((space, index) => <ListRow key={space.id} divider={index > 0} leading={<SpaceTile space={space} />} title={space.name}
        subtitle={spaceSubtitle(space)} trailing={<Icon icon={ChevronRight} size={20} color="muted" />} onPress={() => onPick(space)} />)}
    </View>
  </Modal>;
}
