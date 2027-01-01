import React from 'react';
import { Heart, House, Plane, User, Users, type LucideIcon } from 'lucide-react-native';
import { Icon } from '../../components/ui/Icon';
import { Tile } from '../../components/ui/ListRow';
import { spaceKindLabels, type Space, type SpaceKind } from '../../services/spaces';
import type { Palette } from '../../theme/tokens';

const kindStyle: Record<SpaceKind, { icon: LucideIcon; tone: 'primary' | 'gold' | 'raised'; color: keyof Palette }> = {
  couple: { icon: Heart, tone: 'gold', color: 'onGoldSoft' },
  family: { icon: House, tone: 'gold', color: 'onGoldSoft' },
  roommates: { icon: House, tone: 'primary', color: 'primary' },
  friends: { icon: Plane, tone: 'raised', color: 'ink' },
  other: { icon: Users, tone: 'raised', color: 'ink' },
};

export function SpaceTile({ space }: { space: Space }) {
  const style = space.type === 'personal' ? { icon: User, tone: 'primary' as const, color: 'primary' as const } : kindStyle[space.kind ?? 'other'];
  return <Tile tone={style.tone}><Icon icon={style.icon} size={22} color={style.color} /></Tile>;
}

/** "Only you", or "Friends · 4 members" (the count is left out when it isn't known). */
export function spaceSubtitle(space: Space, members?: number): string {
  const label = space.type === 'personal' ? 'Only you' : [space.kind ? spaceKindLabels[space.kind] : 'Shared',
    members ? `${members} ${members === 1 ? 'member' : 'members'}` : null].filter(Boolean).join(' · ');
  return space.is_archived ? `${label} · Archived` : label;
}
