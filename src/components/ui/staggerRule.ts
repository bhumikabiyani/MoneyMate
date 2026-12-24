import { motion } from '../../theme/tokens';

/** How long after a list appears its first rows may still animate in. */
export const STAGGER_WINDOW_MS = 900;

/**
 * The rule behind useStaggerIn (stagger.ts), kept free of Reanimated so it can be
 * tested: a row animates only if it is one of the first eight, just after the list
 * appeared (or its key changed).
 */
export function staggerAllowed(position: number, key: string | null, shownAt: number, now: number): boolean {
  return key !== null && position < motion.staggerMax && now - shownAt < STAGGER_WINDOW_MS;
}
