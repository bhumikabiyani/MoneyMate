import React, { useState, type ReactNode } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { LoadErrorCard, StaleDataBanner } from '../../components/LoadError';
import { Modal } from '../../components/Modal';
import { Chip } from '../../components/ui/Chip';
import { Icon } from '../../components/ui/Icon';
import { ListRow } from '../../components/ui/ListRow';
import { Text } from '../../components/ui/Text';
import { useTheme } from '../../theme/ThemeProvider';
import { spaceKindLabels, spaceKinds, validateSpaceName, type Space, type SpaceKind } from '../../services/spaces';
import { useSpaces } from './SpaceWorkspace';
import { SpaceTile, spaceSubtitle } from './spaceDisplay';
import { spaceSwitcherLayout } from './spaceSwitcher';
import { Archive, Check } from 'lucide-react-native';
import type { LoadView } from '../../utils/latestLoad';
import { SpaceAccessError } from '../../services/spaces';

export const formatMoney = (amount: number) => money.format(amount);
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
export const formatTransactionDate = (date: string) => transactionDate.format(new Date(date));
const transactionDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export function SpaceLoadContent({ children, title, readView, retryRead, held }: {
  children: ReactNode; title: string; readView?: LoadView<unknown> | null; retryRead?(): void;
  /** Previous figures for the same view, shown while newer ones load. */
  held?: unknown;
}) {
  const { index, view, pending, refresh } = useSpaces();
  const { colors } = useTheme();
  const retry = () => void refresh({ force: true });
  if (view.kind === 'loading' || (!index && pending)) return <View className="flex-1 justify-center"><ActivityIndicator size="large" color={colors.primary} /></View>;
  if (!index) {
    const error = view.kind === 'error' ? view.error : view.staleError;
    return <View className="px-5 pt-4"><LoadErrorCard title={title} error={error} onRetry={retry} /></View>;
  }
  if (readView?.kind === 'loading' && held == null) return <View className="flex-1 justify-center"><ActivityIndicator size="large" color={colors.primary} /></View>;
  if (readView?.kind === 'error' || (readView?.kind === 'content' && readView.staleError instanceof SpaceAccessError)) {
    const error = readView.kind === 'error' ? readView.error : readView.staleError;
    return <View className="px-5 pt-4"><LoadErrorCard title={title} error={error} onRetry={retryRead ?? retry} /></View>;
  }
  return <View className="flex-1">
    {view.kind === 'content' && view.staleError != null && <StaleDataBanner className="mx-5 mt-3" onRetry={retry} />}
    {readView?.kind === 'content' && readView.staleError != null && <StaleDataBanner className="mx-5 mt-3" onRetry={retryRead ?? retry} />}
    {children}
  </View>;
}

/** All spaces and the active ones in a row; archived spaces open from one chip into a sheet. */
export function SpaceSwitcher({ onSwitch }: { onSwitch?(id: string | null): void } = {}) {
  const { index, scope, select } = useSpaces();
  const [archivedOpen, setArchivedOpen] = useState(false);
  if (!index) return null;
  const { chips, archived, archivedLabel } = spaceSwitcherLayout(index.data.spaces, scope);
  const choose = (id: string | null) => {
    select(id);
    onSwitch?.(id);
  };
  return <>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }}
      contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: 4, gap: 8 }}>
      {chips.map(({ id, label }) => <Chip key={id ?? 'all'} label={label} selected={scope === id} onPress={() => choose(id)} />)}
      {archivedLabel && <Chip label={archivedLabel} leading={<Icon icon={Archive} size={15} strokeWidth={2} color="muted" />}
        accessibilityLabel={`Archived spaces, ${archived.length}`} onPress={() => setArchivedOpen(true)} />}
    </ScrollView>
    <Modal visible={archivedOpen} onClose={() => setArchivedOpen(false)} title="Archived spaces">
      <View className="mx-5 mb-2 rounded-[18px] bg-surface overflow-hidden">
        {archived.map((space, i) => <ListRow key={space.id} divider={i > 0} leading={<SpaceTile space={space} />}
          title={space.name} subtitle={spaceSubtitle(space)}
          trailing={scope === space.id ? <Icon icon={Check} size={20} strokeWidth={2.2} color="primary" /> : undefined}
          accessibilityLabel={`${space.name}, archived${scope === space.id ? ', selected' : ''}`}
          onPress={() => { setArchivedOpen(false); choose(space.id); }} />)}
      </View>
    </Modal>
  </>;
}

export function SpaceEditor({ space, onClose, onSave, enabled }: {
  space?: Space; onClose(): void; onSave(name: string, kind: SpaceKind): Promise<void>; enabled: boolean;
}) {
  const [name, setName] = useState(space?.name ?? '');
  const [kind, setKind] = useState<SpaceKind>(space?.kind ?? 'other');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    const value = validateSpaceName(name);
    if (!value) {
      setError('Enter a space name between 1 and 60 characters.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave(value, kind);
    } catch {
      setError('Could not save the space. Check your access and try again.');
    } finally {
      setSaving(false);
    }
  };

  return <Modal visible onClose={() => { if (!saving) onClose(); }} title={space ? 'Edit shared space' : 'Create shared space'}>
    <Input label="Space name" value={name} onChangeText={setName} placeholder="e.g. Our household" editable={!saving} error={error} />
    <Text variant="overline" tone="muted" className="mb-2">Space kind</Text>
    <View className="flex-row flex-wrap gap-2 mb-5">
      {spaceKinds.map((value) => <Chip key={value} label={spaceKindLabels[value]} selected={kind === value} disabled={saving} onPress={() => setKind(value)} />)}
    </View>
    <Button title={space ? 'Save changes' : 'Create shared space'} disabled={!enabled} loading={saving} onPress={() => void save()} />
  </Modal>;
}
