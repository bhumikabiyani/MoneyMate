import React, { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import type { WidgetConfigurationScreenProps } from 'react-native-android-widget';
import { Button } from '../components/Button';
import { BrandMark } from '../components/ui/BrandMark';
import { Icon } from '../components/ui/Icon';
import { ListRow } from '../components/ui/ListRow';
import { Text } from '../components/ui/Text';
import { Banner } from '../screens/auth/AuthLayout';
import { SpaceTile } from '../screens/spaces/spaceDisplay';
import { widgetAccess } from '../services/widgetAccess';
import { useTheme } from '../theme/ThemeProvider';
import { chooseWidgetSpace, loadWidgetSpaces } from './GroupBalanceWidget';
import { pausedWidget } from './widgetLayouts';
import { WidgetSetup } from './WidgetSetup';

export function GroupWidgetConfigScreen(props: WidgetConfigurationScreenProps) {
  return <WidgetSetup><SelectSpace {...props} /></WidgetSetup>;
}

function SelectSpace({ widgetInfo, renderWidget, setResult }: WidgetConfigurationScreenProps) {
  const { colors } = useTheme();
  const [state, setState] = useState<Awaited<ReturnType<typeof loadWidgetSpaces>>>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let live = true;
    const load = () => {
      setState(undefined);
      void loadWidgetSpaces().then((value) => { if (live) setState(value); });
    };
    load();
    const unsubscribe = widgetAccess.subscribe((mode) => { if (mode === 'neutral') load(); });
    return () => { live = false; unsubscribe(); };
  }, [retry]);

  async function choose(accountId: string, spaceId: string) {
    if (saving) return;
    setError('');
    setSaving(true);
    const widget = await chooseWidgetSpace(widgetInfo, accountId, spaceId).catch(() => null);
    renderWidget(widget ?? pausedWidget(widgetInfo));
    if (widget) return setResult('ok');
    setError('Could not verify this space. Choose another space or try again.');
    setSaving(false);
  }

  return <>
    <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, paddingTop: 32 }}>
      <View className="mb-5"><BrandMark size={56} /></View>
      <Text variant="title" accessibilityRole="header">Select a space</Text>
      <Text tone="muted" className="mt-1.5 mb-6">Pick a space to show on your home screen.</Text>
      {error !== '' && <Banner tone="error" message={error} />}
      {state === undefined && <ActivityIndicator color={colors.primary} accessibilityLabel="Loading your spaces" />}
      {state === null && <View className="gap-4">
        <Text tone="muted">Open MoneyMate and finish signing in, then try again online.</Text>
        <Button title="Retry" variant="secondary" onPress={() => setRetry((value) => value + 1)} />
      </View>}
      {state?.spaces.length === 0 && <Text tone="muted">No spaces available.</Text>}
      <View className={`gap-3 ${saving ? 'opacity-50' : ''}`}>
        {state?.spaces.map((space) => <View key={space.id} className="rounded-card bg-surface border border-line overflow-hidden">
          <ListRow leading={<SpaceTile space={space} />} title={space.name}
            subtitle={space.type === 'personal' ? 'Only you' : 'Shared space'}
            trailing={<Icon icon={ChevronRight} size={20} color="muted" />}
            onPress={saving ? undefined : () => void choose(state.accountId, space.id)} />
        </View>)}
      </View>
    </ScrollView>
    <View className="px-5 pt-3 pb-4">
      <Button title="Cancel" variant="outline" size="lg" disabled={saving} onPress={() => setResult('cancel')} />
    </View>
  </>;
}
