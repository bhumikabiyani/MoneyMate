import React, { useState, type ReactNode } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { LoadErrorCard, StaleDataBanner } from '../../components/LoadError';
import { Modal } from '../../components/Modal';
import { spaceKindLabels, spaceKinds, validateSpaceName, type Space, type SpaceKind } from '../../services/spaces';
import { useSpaces } from './SpaceWorkspace';
import type { LoadView } from '../../utils/latestLoad';
import { SpaceAccessError } from '../../services/spaces';

export const formatMoney = (amount: number) => money.format(amount);
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
export const formatTransactionDate = (date: string) => transactionDate.format(new Date(date));
const transactionDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export function SpaceLoadContent({ children, title, readView, retryRead }: {
  children: ReactNode; title: string; readView?: LoadView<unknown> | null; retryRead?(): void;
}) {
  const { index, view, pending, refresh } = useSpaces();
  const retry = () => void refresh({ force: true });
  if (view.kind === 'loading' || (!index && pending)) return <View className="flex-1 justify-center"><ActivityIndicator size="large" color="#22c55e" /></View>;
  if (!index) {
    const error = view.kind === 'error' ? view.error : view.staleError;
    return <View className="px-5 pt-4"><LoadErrorCard title={title} error={error} onRetry={retry} /></View>;
  }
  if (readView?.kind === 'loading') return <View className="flex-1 justify-center"><ActivityIndicator size="large" color="#22c55e" /></View>;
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

export function SpaceSwitcher({ onSwitch }: { onSwitch?(id: string | null): void } = {}) {
  const { index, scope, select } = useSpaces();
  if (!index) return null;
  return <View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.switcher}>
      {[{ id: null, name: 'All my spaces' }, ...index.data.spaces.map((space) => ({
        id: space.id, name: space.is_archived ? `${space.name} (Archived)` : space.name,
      }))].map(({ id, name }) => (
        <TouchableOpacity key={id ?? 'all'} accessibilityRole="button" accessibilityState={{ selected: scope === id }}
          onPress={() => { select(id); onSwitch?.(id); }}
          className={`mr-2 px-4 py-1.5 rounded-full border ${scope === id ? 'bg-slate-800 border-slate-800' : 'bg-white border-slate-200'}`}>
          <Text className={`text-xs font-bold ${scope === id ? 'text-white' : 'text-slate-600'}`}>{name}</Text>
        </TouchableOpacity>
      ))}
    </ScrollView>
  </View>;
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
    <Text className="text-slate-600 text-xs font-semibold mb-2 uppercase tracking-wider">Space kind</Text>
    <View className="flex-row flex-wrap mb-2">
      {spaceKinds.map((value) => (
        <TouchableOpacity key={value} accessibilityRole="button" accessibilityState={{ selected: kind === value }}
          disabled={saving} onPress={() => setKind(value)}
          className={`px-3 py-2 rounded-xl mr-2 mb-2 ${kind === value ? 'bg-primary-100 border border-primary-500' : 'bg-slate-100'}`}>
          <Text className="text-xs font-semibold text-slate-700">{spaceKindLabels[value]}</Text>
        </TouchableOpacity>
      ))}
    </View>
    <Button title={space ? 'Save changes' : 'Create shared space'} disabled={!enabled} loading={saving} onPress={() => void save()} />
  </Modal>;
}

const styles = StyleSheet.create({ switcher: { paddingHorizontal: 24, paddingBottom: 8 } });
