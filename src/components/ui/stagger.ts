import { useRef } from 'react';
import { FadeInDown } from 'react-native-reanimated';
import { motion } from '../../theme/tokens';
import { staggerAllowed } from './staggerRule';

/**
 * The list entrance from the motion spec: each row fades in and rises 8 px, the
 * first eight 24 ms apart. Reanimated skips layout animations under Reduce Motion.
 */
export function staggerEntering(position: number) {
  return FadeInDown.duration(motion.fade).delay(Math.min(position, motion.staggerMax) * motion.stagger)
    .withInitialValues({ opacity: 0, transform: [{ translateY: 8 }] });
}

/**
 * For virtualised lists: rows animate in only when the list first shows (or `key`
 * changes, e.g. another space or filter), and only the first eight. Rows mounted
 * later, by scrolling, the next page or a refresh, appear at once, so nothing
 * moves under the person's thumb. Pass null while there is nothing to show yet.
 */
export function useStaggerIn(key: string | null) {
  const shown = useRef<{ key: string | null; at: number }>({ key: null, at: 0 });
  if (key !== shown.current.key) shown.current = { key, at: key === null ? 0 : Date.now() };
  return (position: number) => staggerAllowed(position, key, shown.current.at, Date.now()) ? staggerEntering(position) : undefined;
}

