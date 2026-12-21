import type { Space } from '../../services/spaces';

export type SwitcherChip = { id: string | null; label: string; archived: boolean };

/**
 * What the space switcher shows in its row: All spaces and the active spaces.
 * Archived spaces wait behind one "Archived · N" chip, except the archived space
 * being viewed, which stays in the row (next to All spaces) so the filter in use
 * is always visible.
 */
export function spaceSwitcherLayout<S extends Pick<Space, 'id' | 'name' | 'is_archived'>>(spaces: S[], scope: string | null) {
  const archived = spaces.filter((space) => space.is_archived);
  const viewing = archived.find((space) => space.id === scope);
  const chips: SwitcherChip[] = [
    { id: null, label: 'All spaces', archived: false },
    ...(viewing ? [{ id: viewing.id, label: `${viewing.name} · Archived`, archived: true }] : []),
    ...spaces.filter((space) => !space.is_archived).map(({ id, name }) => ({ id, label: name, archived: false })),
  ];
  return { chips, archived, archivedLabel: archived.length ? `Archived · ${archived.length}` : null };
}
