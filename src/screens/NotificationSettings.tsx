import React, { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, withTiming } from 'react-native-reanimated';
import { Button } from '../components/Button';
import { BrandMark } from '../components/ui/BrandMark';
import { PressableScale } from '../components/ui/PressableScale';
import { Text } from '../components/ui/Text';
import { pushDetails } from '../services/pushDetails';
import { motion } from '../theme/tokens';
import { Banner } from './auth/AuthLayout';
import { useFormController } from './auth/useFormState';
import { createPushDetailsController } from './pushDetailsController';

/** Account › Notifications. Mount with `key={accountId}`: the choice belongs to one account. */
export function NotificationSettings({ accountId }: { accountId: string }) {
  const [controller, { enabled, saving, error }] = useFormController<ReturnType<typeof createPushDetailsController>>((onChange) =>
    createPushDetailsController({
      load: () => pushDetails?.load(accountId) ?? Promise.resolve(null),
      save: (next) => pushDetails?.save(accountId, next) ?? Promise.reject(new Error('Unavailable')),
      onChange,
    }));
  useEffect(() => { void controller.load(); }, [controller]);

  if (enabled === null || (enabled === undefined && !error)) return null;
  return <View className="mb-6">
    <Text variant="overline" tone="muted" className="mb-2">Notifications</Text>
    {error && <Banner tone="error" message={error === 'load'
      ? 'Couldn’t load your notification setting.' : 'Couldn’t save that. Check your connection and try again.'} />}
    {enabled === undefined
      ? <Button title="Try again" variant="secondary" onPress={() => { void controller.load(); }} />
      : <>
        <PressableScale accessibilityRole="switch" accessibilityState={{ checked: enabled, busy: saving }}
          accessibilityLabel="Show details in notifications"
          accessibilityHint="Names, amounts and spaces. They can show on your lock screen."
          onPress={() => { void controller.toggle(); }} scaleTo={0.985}
          className="rounded-card bg-surface border border-line p-4 flex-row items-center">
          <View className="flex-1 mr-4">
            <Text variant="bodyStrong">Show details in notifications</Text>
            <Text variant="label" weight="medium" tone="muted" className="mt-0.5">Names, amounts and spaces. They can show on your lock screen.</Text>
          </View>
          <Toggle on={enabled} />
        </PressableScale>
        <Text variant="label" tone="muted" className="mt-4 mb-2">Preview</Text>
        <Preview details={enabled} />
      </>}
  </View>;
}

function Toggle({ on }: { on: boolean }) {
  const reduced = useReducedMotion();
  const knob = useAnimatedStyle(() => ({
    transform: [{ translateX: reduced ? (on ? 20 : 0) : withTiming(on ? 20 : 0, { duration: motion.select }) }],
  }), [on, reduced]);
  return <View style={{ width: 52, height: 32, borderRadius: 16, padding: 4 }} className={on ? 'bg-primary' : 'bg-muted'}>
    <Animated.View style={knob}>
      <View style={{ width: 24, height: 24, borderRadius: 12 }} className={on ? 'bg-on-primary' : 'bg-surface'} />
    </Animated.View>
  </View>;
}

/** Sample text in the wording of supabase/functions/_shared/pushText.ts. */
function Preview({ details }: { details: boolean }) {
  return <View accessible className="rounded-3xl bg-surface border border-line p-4 flex-row">
    <BrandMark size={40} notification />
    <View className="flex-1 ml-3.5">
      <View className="flex-row items-baseline">
        <Text variant="bodyStrong">{details ? 'Goa trip' : 'MoneyMate'}</Text>
        <Text variant="caption" tone="muted" className="ml-1.5">now</Text>
      </View>
      <Text tone="muted" numberOfLines={2}>{details ? 'Asha added Dinner · ₹1,200' : 'A new expense was added.'}</Text>
      {details && <Text variant="bodyStrong">Your share ₹300</Text>}
    </View>
  </View>;
}
