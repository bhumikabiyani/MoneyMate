import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, useWindowDimensions, View } from 'react-native';
import { WidgetPreview, type WidgetConfigurationScreenProps } from 'react-native-android-widget';
import { Button } from '../components/Button';
import { BrandMark } from '../components/ui/BrandMark';
import { PressableScale } from '../components/ui/PressableScale';
import { Text } from '../components/ui/Text';
import { Banner } from '../screens/auth/AuthLayout';
import { widgetAccess } from '../services/widgetAccess';
import { useTheme } from '../theme/ThemeProvider';
import { chooseInboxWidget, loadInboxChoice } from './ExpenseInboxWidget';
import { inboxTileHeight, inboxWidget, type InboxTile } from './inboxWidgetLayouts';
import { WidgetSetup } from './WidgetSetup';

const OPTIONS = [
  { payments: false, title: 'Count only', hint: 'How many payments need review' },
  { payments: true, title: 'Show payments', hint: 'Shops and amounts, visible to anyone who sees your home screen' },
];
/** Made-up payments: the preview never shows real ones. */
const SAMPLE = [
  { id: '1', payee: 'Swiggy', source: 'GPay', amount: 349 },
  { id: '2', payee: 'HP Petrol Pump', source: 'HDFC Bank', amount: 2000 },
];

export function InboxWidgetConfigScreen(props: WidgetConfigurationScreenProps) {
  return <WidgetSetup><ChooseContent {...props} /></WidgetSetup>;
}

function ChooseContent({ widgetInfo, renderWidget, setResult }: WidgetConfigurationScreenProps) {
  const { colors } = useTheme();
  const [state, setState] = useState<Awaited<ReturnType<typeof loadInboxChoice>>>();
  const [payments, setPayments] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let live = true;
    const load = () => {
      setState(undefined);
      void loadInboxChoice(widgetInfo.widgetId).then((value) => {
        if (!live) return;
        setState(value);
        setPayments(value?.payments === true);
      });
    };
    load();
    const unsubscribe = widgetAccess.subscribe((mode) => { if (mode === 'neutral') load(); });
    return () => { live = false; unsubscribe(); };
  }, [retry, widgetInfo.widgetId]);

  async function save(accountId: string) {
    if (saving) return;
    setError('');
    setSaving(true);
    try {
      renderWidget(await chooseInboxWidget(widgetInfo, { accountId, payments }));
      setResult('ok');
    } catch {
      setError('Could not save your choice. Try again.');
      setSaving(false);
    }
  }

  return <>
    <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, paddingTop: 32 }}>
      <View className="mb-5"><BrandMark size={56} /></View>
      <Text variant="title" accessibilityRole="header">Expense Inbox widget</Text>
      <Text tone="muted" className="mt-1.5 mb-6">Choose what shows on your home screen.</Text>
      {error !== '' && <Banner tone="error" message={error} />}
      {state === undefined && <ActivityIndicator color={colors.primary} accessibilityLabel="Loading your Inbox" />}
      {state === null && <View className="gap-4">
        <Text tone="muted">Open MoneyMate and finish signing in, then try again.</Text>
        <Button title="Retry" variant="secondary" onPress={() => setRetry((value) => value + 1)} />
      </View>}
      {state && <>
        <View accessibilityRole="radiogroup" accessibilityLabel="What the widget shows" className="gap-3">
          {OPTIONS.map((option) => {
            const selected = option.payments === payments;
            return <PressableScale key={option.title} accessibilityRole="radio" accessibilityState={{ checked: selected, disabled: saving }}
              accessibilityLabel={`${option.title}. ${option.hint}`} disabled={saving} scaleTo={0.985} onPress={() => setPayments(option.payments)}
              className={`min-h-[76px] flex-row items-center px-4 py-3.5 rounded-card bg-surface border-2 ${selected ? 'border-primary' : 'border-line'}`}>
              <View className={`w-6 h-6 rounded-full ${selected ? 'border-[7px] border-primary' : 'border-2 border-muted'}`} />
              <View className="flex-1 ml-3.5">
                <Text variant="bodyStrong">{option.title}</Text>
                <Text variant="label" tone="muted">{option.hint}</Text>
              </View>
            </PressableScale>;
          })}
        </View>
        <Text variant="label" tone="muted" className="mt-6 mb-2">Preview</Text>
        <Preview payments={payments} />
      </>}
    </ScrollView>
    <View className="px-5 pt-3 pb-4 gap-3">
      {state && <Button title={state.payments === null ? 'Add widget' : 'Save'} size="lg" loading={saving} onPress={() => void save(state.accountId)} />}
      <Button title="Cancel" variant="outline" size="lg" disabled={saving} onPress={() => setResult('cancel')} />
    </View>
  </>;
}

/** The real tile with sample payments, in the phone's current colour scheme. */
function Preview({ payments }: { payments: boolean }) {
  const { scheme } = useTheme();
  const width = Math.min(useWindowDimensions().width - 40, 400);
  const tile: InboxTile = { capture: 'on', count: 3, payments: payments ? SAMPLE : [] };
  const height = inboxTileHeight(tile, { width });
  // WidgetPreview draws again whenever this function changes.
  const draw = useCallback(() => inboxWidget({ capture: 'on', count: 3, payments: payments ? SAMPLE : [] }, { width })[scheme], [payments, scheme, width]);
  return <View pointerEvents="none" accessible accessibilityRole="image"
    accessibilityLabel={payments ? 'Widget with the number of payments and the latest two' : 'Widget with only the number of payments'}>
    <WidgetPreview renderWidget={draw} width={width} height={height} />
  </View>;
}
