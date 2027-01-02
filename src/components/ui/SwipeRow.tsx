import React, { useEffect, useMemo, useRef } from 'react';
import { PanResponder, View, type AccessibilityActionEvent } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import type { LucideIcon } from 'lucide-react-native';
import { Icon } from './Icon';
import { PressableScale } from './PressableScale';
import { Text } from './Text';
import { useTheme } from '../../theme/ThemeProvider';
import { motion } from '../../theme/tokens';
import { haptics } from '../../services/haptics';

export type SwipeAction = { label: string; icon: LucideIcon; tone: 'primary' | 'owe'; onPress(): void };

const ACTION_WIDTH = 76;
/** Horizontal movement before the row takes the gesture from the list's scroll. */
const SLOP = 10;

// One open row at a time across the app: opening another closes the last.
let closeOpen: (() => void) | null = null;

/**
 * A row that slides left to show `actions` behind it. The same actions are offered
 * to screen readers as accessibility actions, and a tap on an open row closes it.
 * With no actions it is the plain row. `disabled` only ignores the swipe: the views stay
 * the same, because a list that is briefly disabled while saving must not rebuild its rows.
 */
export function SwipeRow({ actions, disabled = false, background, radius = 0, children }: {
  actions: SwipeAction[]; disabled?: boolean; /** The row's own colour, so it covers the actions. */ background: string;
  radius?: number; children: React.ReactElement<{ accessibilityActions?: unknown; onAccessibilityAction?: unknown }>;
}) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const offset = useSharedValue(0);
  const width = actions.length * ACTION_WIDTH;
  const state = useRef({ open: false, start: 0, armed: false });
  const enabled = !disabled && actions.length > 0;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const settleRef = useRef<(open: boolean) => void>(() => undefined);
  // Stable for this row's lifetime, so the shared "open row" slot can be compared and cleared.
  const close = useRef(() => settleRef.current(false)).current;
  settleRef.current = (open: boolean) => {
    state.current.open = open;
    const to = open ? -width : 0;
    offset.value = reduced ? withTiming(to, { duration: motion.fade }) : withSpring(to, { damping: 20, stiffness: 220, mass: 0.8 });
    if (open) {
      if (closeOpen && closeOpen !== close) closeOpen();
      closeOpen = close;
    } else if (closeOpen === close) closeOpen = null;
  };
  useEffect(() => () => { if (closeOpen === close) closeOpen = null; }, [close]);
  useEffect(() => { if (!enabled && state.current.open) close(); }, [enabled, close]);

  const responder = useMemo(() => PanResponder.create({
    // A tap on an open row only closes it.
    onStartShouldSetPanResponderCapture: () => enabledRef.current && state.current.open,
    // Capture phase, so the pressable row inside hands over a horizontal drag;
    // vertical drags stay with the list.
    onMoveShouldSetPanResponderCapture: (_, g) => enabledRef.current && Math.abs(g.dx) > SLOP && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
    onPanResponderGrant: () => {
      state.current.start = state.current.open ? -width : 0;
      state.current.armed = state.current.open;
    },
    onPanResponderMove: (_, g) => {
      const next = Math.min(0, Math.max(-width - 24, state.current.start + g.dx));
      offset.value = next;
      const armed = next < -width / 2;
      if (armed !== state.current.armed) {
        state.current.armed = armed;
        if (armed) haptics.select();
      }
    },
    onPanResponderRelease: (_, g) => {
      if (Math.abs(g.dx) < 4 && Math.abs(g.dy) < 4) settleRef.current(false);
      else settleRef.current(state.current.armed || g.vx < -0.5);
    },
    onPanResponderTerminate: () => settleRef.current(state.current.open),
    onPanResponderTerminationRequest: () => false,
  }), [width, offset]);

  const row = useAnimatedStyle(() => ({ transform: [{ translateX: offset.value }] }));
  const tray = useAnimatedStyle(() => ({ opacity: offset.value < -4 ? 1 : 0 }));

  const child = React.cloneElement(children, enabled ? {
    accessibilityActions: actions.map(({ label }) => ({ name: label, label })),
    onAccessibilityAction: (event: AccessibilityActionEvent) => actions.find(({ label }) => label === event.nativeEvent.actionName)?.onPress(),
  } : {});
  if (!actions.length) return child;

  // The key stops React from turning a plain row's own view into this clipping one. On Android
  // (RN 0.86) a view that loses its border keeps a NaN border width, and clipping to rounded
  // corners with it paints nothing: the row is there, but invisible.
  return <View key="swipe" style={{ borderRadius: radius, overflow: 'hidden' }}>
    <Animated.View style={[{ position: 'absolute', top: 0, bottom: 0, right: 0, width, flexDirection: 'row' }, tray]}
      importantForAccessibility="no-hide-descendants">
      {actions.map((action) => <PressableScale key={action.label} accessible={false}
        onPress={() => { close(); action.onPress(); }}
        style={{ width: ACTION_WIDTH, alignItems: 'center', justifyContent: 'center', backgroundColor: action.tone === 'owe' ? colors.owe : colors.primary }}>
        <Icon icon={action.icon} size={20} color={action.tone === 'owe' ? 'canvas' : 'onPrimary'} strokeWidth={2} />
        <Text variant="caption" weight="bold" style={{ color: action.tone === 'owe' ? colors.canvas : colors.onPrimary }} className="mt-1">{action.label}</Text>
      </PressableScale>)}
    </Animated.View>
    <Animated.View {...responder.panHandlers} style={[{ backgroundColor: background }, row]}>{child}</Animated.View>
  </View>;
}
