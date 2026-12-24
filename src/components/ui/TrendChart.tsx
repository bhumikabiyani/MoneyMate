import React, { useMemo, useRef, useState } from 'react';
import { PanResponder, View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { Text } from './Text';
import { MoneyText, formatInr } from './MoneyText';
import { useTheme } from '../../theme/ThemeProvider';
import { motion } from '../../theme/tokens';
import { dayAt, type Trend } from '../../services/trend';
import { haptics } from '../../services/haptics';

const HEIGHT = 128;
const PAD_TOP = 10;
const dayLabel = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' });

const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

/**
 * Spending so far, day by day: a solid running total for the chosen period and a
 * dashed one for the period before, lined up by day number. Drag sideways to read
 * any day; the chart's figures are also in its accessibility label.
 */
export function TrendChart({ trend, start, end, previousStart, previousName }: {
  trend: Trend; start: Date; end: Date; previousStart: Date; /** e.g. "November", "the previous period" */ previousName: string;
}) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const [touched, setTouched] = useState<number | null>(null);
  const chart = useRef<View>(null);
  const left = useRef(0);
  const { current, previous, days, max } = trend;

  const x = (day: number) => (days <= 1 ? width / 2 : (day / (days - 1)) * width);
  const y = (amount: number) => PAD_TOP + (HEIGHT - PAD_TOP) * (1 - (max > 0 ? amount / max : 0));
  const paths = useMemo(() => {
    if (!width) return null;
    const line = (values: number[]) => values.map((value, day) => `${day ? 'L' : 'M'}${x(day).toFixed(1)} ${y(value).toFixed(1)}`).join(' ');
    const now = line(current);
    const lastX = x(current.length - 1).toFixed(1);
    return { now, area: `${now} L${lastX} ${HEIGHT} L0 ${HEIGHT} Z`, before: previous.length ? line(previous) : '' };
    // x and y depend only on width, days and max, which the inputs below cover.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, current, previous, days, max]);

  const last = current.length - 1;
  const shown = touched ?? last;
  const shownCurrent = shown <= last ? current[shown] : null;
  const shownPrevious = shown < previous.length ? previous[shown] : null;
  const trackRef = useRef<(pageX: number) => void>(() => undefined);
  trackRef.current = (pageX: number) => {
    const day = dayAt(pageX - left.current, width, days);
    if (day !== touched) {
      if (touched !== null) haptics.select();
      setTouched(day);
    }
  };
  // Only a sideways drag reads the chart; an up-or-down drag still scrolls the page.
  const responder = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) => Math.abs(g.dx) > 6 && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderGrant: (_, g) => trackRef.current(g.x0),
    onPanResponderMove: (_, g) => trackRef.current(g.moveX),
    onPanResponderRelease: () => setTouched(null),
    onPanResponderTerminate: () => setTouched(null),
    onPanResponderTerminationRequest: () => false,
  }), []);

  const summary = `Spending by day. ${formatInr(trend.soFar)} so far by ${dayLabel.format(addDays(start, last))}` +
    (trend.previousBySameDay === null ? '.' : `; ${previousName} was ${formatInr(trend.previousBySameDay)} by the same day.`);

  return <View accessible accessibilityRole="image" accessibilityLabel={summary}>
    <View className="flex-row items-end justify-between mb-2" importantForAccessibility="no-hide-descendants">
      <View className="flex-1">
        <Text variant="caption" tone="muted">{touched === null ? 'So far' : dayLabel.format(addDays(start, shown))}</Text>
        {shownCurrent === null ? <Text variant="heading" weight="extrabold">—</Text>
          : <MoneyText amount={shownCurrent} variant="heading" weight="extrabold" tone="ink" animate={touched === null} />}
      </View>
      {shownPrevious !== null && <View className="items-end">
        <Text variant="caption" tone="muted">{touched === null ? `${previousName}, same day` : dayLabel.format(addDays(previousStart, shown))}</Text>
        <Text variant="bodyStrong" tone="muted" numeric>{formatInr(shownPrevious)}</Text>
      </View>}
    </View>
    <View ref={chart} style={{ height: HEIGHT }} importantForAccessibility="no-hide-descendants" {...responder.panHandlers}
      onLayout={(event) => {
        setWidth(event.nativeEvent.layout.width);
        chart.current?.measureInWindow((x) => { left.current = x; });
      }}>
      {paths && <Animated.View entering={reduced ? undefined : FadeIn.duration(motion.progress)} pointerEvents="none">
        <Svg width={width} height={HEIGHT}>
          <Defs>
            <LinearGradient id="trendFill" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={colors.primary} stopOpacity={0.28} />
              <Stop offset="1" stopColor={colors.primary} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Line x1={0} x2={width} y1={HEIGHT - 0.5} y2={HEIGHT - 0.5} stroke={colors.line} strokeWidth={1} />
          {paths.before !== '' && <Path d={paths.before} stroke={colors.faint} strokeWidth={2} strokeDasharray="4 5" fill="none" strokeLinecap="round" />}
          <Path d={paths.area} fill="url(#trendFill)" />
          <Path d={paths.now} stroke={colors.primary} strokeWidth={2.75} fill="none" strokeLinejoin="round" strokeLinecap="round" />
          {touched !== null && <Line x1={x(shown)} x2={x(shown)} y1={0} y2={HEIGHT} stroke={colors.muted} strokeWidth={1} />}
          {shownPrevious !== null && touched !== null && <Circle cx={x(shown)} cy={y(shownPrevious)} r={4} fill={colors.faint} />}
          {shownCurrent !== null && <Circle cx={x(shown)} cy={y(shownCurrent)} r={5} fill={colors.primary} stroke={colors.surface} strokeWidth={2} />}
        </Svg>
      </Animated.View>}
    </View>
    <View className="flex-row justify-between mt-1.5" importantForAccessibility="no-hide-descendants">
      <Text variant="caption" tone="muted">{dayLabel.format(start)}</Text>
      <Text variant="caption" tone="muted">{dayLabel.format(end)}</Text>
    </View>
  </View>;
}
