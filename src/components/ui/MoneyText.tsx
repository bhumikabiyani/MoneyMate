import React, { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'react-native-reanimated';
import { Text, type TextTone } from './Text';
import { motion, type TextVariant } from '../../theme/tokens';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const inrWhole = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

export const formatInr = (amount: number, whole = false) => (whole ? inrWhole : inr).format(amount);

/** Money direction: owed (comes back to you), owe (you pay), or plain. */
export type MoneyDirection = 'owed' | 'owe' | 'none';

/**
 * An amount that counts up the first time it shows and glides to new values
 * after a change. Screen readers always get the final value; Reduce Motion
 * shows it at once. Direction adds a sign as well as colour, never colour alone.
 */
export function MoneyText({ amount, direction = 'none', variant = 'amountSm', tone, whole, animate = true, className, accessibilityLabel, numberOfLines }: {
  amount: number; direction?: MoneyDirection; variant?: TextVariant; tone?: TextTone; whole?: boolean; animate?: boolean;
  className?: string; accessibilityLabel?: string; numberOfLines?: number;
}) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(animate && !reduced ? 0 : amount);
  const from = useRef(shown);

  useEffect(() => {
    if (!animate || reduced) {
      setShown(amount);
      from.current = amount;
      return;
    }
    const start = from.current;
    const began = Date.now();
    let frame = 0;
    const step = () => {
      const t = Math.min(1, (Date.now() - began) / motion.countUp);
      const eased = 1 - Math.pow(1 - t, 3);
      const value = start + (amount - start) * eased;
      setShown(t === 1 ? amount : value);
      from.current = value;
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [amount, animate, reduced]);

  const sign = direction === 'owed' ? '+ ' : direction === 'owe' ? '− ' : '';
  const text = `${sign}${formatInr(Math.abs(shown), whole)}`;
  const final = `${direction === 'owed' ? 'plus ' : direction === 'owe' ? 'minus ' : ''}${formatInr(Math.abs(amount), whole)}`;
  return <Text variant={variant} numeric tone={tone ?? (direction === 'none' ? 'ink' : direction)} className={className} numberOfLines={numberOfLines}
    accessibilityLabel={accessibilityLabel ?? final}>{text}</Text>;
}
