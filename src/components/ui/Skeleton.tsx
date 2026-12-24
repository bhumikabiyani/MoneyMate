import React, { useEffect } from 'react';
import { View, type DimensionValue } from 'react-native';
import Animated, {
  Easing, cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming,
} from 'react-native-reanimated';

/**
 * Placeholders in the shape of the screen that is loading, so the layout doesn't
 * jump when figures arrive. The whole placeholder breathes gently; with Reduce
 * Motion on it stays still. Screen readers hear "Loading".
 */
export type SkeletonKind = 'home' | 'list' | 'insights' | 'budgets';

function Bone({ w = '100%', h, r = 8, className = '' }: { w?: DimensionValue; h: number; r?: number; className?: string }) {
  return <View style={{ width: w, height: h, borderRadius: r }} className={`bg-raised ${className}`} />;
}

function Card({ children, className = '', hero = false }: { children: React.ReactNode; className?: string; hero?: boolean }) {
  return <View className={`rounded-card p-5 ${hero ? 'bg-hero' : 'bg-surface border border-line'} ${className}`}>{children}</View>;
}

/** A row like ActivityRow / ListRow: tile, two lines, an amount. */
function Row({ wide = false }: { wide?: boolean }) {
  return <View className="flex-row items-center py-2.5 min-h-[64px]">
    <Bone w={44} h={44} r={14} />
    <View className="flex-1 mx-3">
      <Bone w={wide ? '70%' : '55%'} h={14} />
      <Bone w={wide ? '45%' : '65%'} h={11} className="mt-2" />
    </View>
    <Bone w={64} h={14} />
  </View>;
}

const layouts: Record<SkeletonKind, () => React.ReactElement> = {
  home: () => <View className="px-5 pt-2">
    <Card hero className="mb-3">
      <Bone w="45%" h={12} className="opacity-40" />
      <Bone w="60%" h={34} r={10} className="mt-3 opacity-40" />
      <Bone h={8} r={4} className="mt-4 opacity-40" />
    </Card>
    <View className="flex-row gap-3 mb-3">
      <Card className="flex-1"><Bone w="70%" h={11} /><Bone w="55%" h={20} className="mt-2" /></Card>
      <Card className="flex-1"><Bone w="60%" h={11} /><Bone w="45%" h={20} className="mt-2" /></Card>
    </View>
    <View className="flex-row gap-3 mb-6">
      {[0, 1, 2].map((key) => <Card key={key} className="flex-1 items-center"><Bone w={24} h={24} r={12} /><Bone w="80%" h={11} className="mt-2" /></Card>)}
    </View>
    <Bone w="35%" h={16} className="mb-3" />
    <View className="rounded-card bg-surface border border-line px-4">{[0, 1, 2].map((key) => <Row key={key} />)}</View>
  </View>,
  list: () => <View className="px-5 pt-1">
    {[0, 1, 2].map((group) => <View key={group}>
      <Bone w={92} h={11} className="mt-4 mb-1" />
      {[0, 1].map((key) => <Row key={key} wide={(group + key) % 2 === 0} />)}
    </View>)}
  </View>,
  insights: () => <View className="px-5 pt-2">
    <Card hero className="mb-4">
      <Bone w="40%" h={12} className="opacity-40" />
      <Bone w="55%" h={34} r={10} className="mt-3 opacity-40" />
      <Bone w="65%" h={12} className="mt-3 opacity-40" />
    </Card>
    <Card className="mb-4"><Bone w="30%" h={11} /><Bone w="40%" h={18} className="mt-2" /><Bone h={110} r={12} className="mt-3" /></Card>
    <Bone w="30%" h={11} className="mb-2" />
    <View className="rounded-card bg-surface border border-line px-4 py-1">
      {[0, 1, 2, 3].map((key) => <View key={key} className="flex-row items-center py-3">
        <Bone w={40} h={40} r={13} />
        <View className="flex-1 ml-3"><Bone w="60%" h={13} /><Bone h={8} r={4} className="mt-2.5" /></View>
      </View>)}
    </View>
  </View>,
  budgets: () => <View className="px-5 pt-2">
    <Card className="flex-row items-center mb-4">
      <Bone w={76} h={76} r={38} />
      <View className="flex-1 ml-4"><Bone w="70%" h={12} /><Bone w="85%" h={18} className="mt-2" /><Bone w="50%" h={11} className="mt-2" /></View>
    </Card>
    <View className="rounded-card bg-surface border border-line px-4 py-1">
      {[0, 1, 2].map((key) => <View key={key} className="py-3"><Bone w="55%" h={13} /><Bone h={8} r={4} className="mt-2.5" /><Bone w="30%" h={10} className="mt-2" /></View>)}
    </View>
  </View>,
};

export function Skeleton({ kind = 'list' }: { kind?: SkeletonKind }) {
  const reduced = useReducedMotion();
  const pulse = useSharedValue(1);
  useEffect(() => {
    if (reduced) {
      pulse.value = 1;
      return;
    }
    pulse.value = withRepeat(withTiming(0.55, { duration: 850, easing: Easing.inOut(Easing.quad) }), -1, true);
    return () => cancelAnimation(pulse);
  }, [reduced, pulse]);
  const style = useAnimatedStyle(() => ({ opacity: pulse.value }));
  const Layout = layouts[kind];
  return <Animated.View style={style} accessible accessibilityLabel="Loading" accessibilityState={{ busy: true }}
    accessibilityRole="progressbar" pointerEvents="none" className="flex-1">
    <Layout />
  </Animated.View>;
}
