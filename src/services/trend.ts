/**
 * The Insights trend line: running totals for the chosen period and the one
 * before it, lined up by day number (day 1 with day 1). Amounts are summed in
 * paise so a running total never drifts from the hero's total.
 */
import { paise, rupees } from './money';
import { localDayIndex } from './spaceCalculations';

export type Trend = {
  /** Running total for each day shown so far (stops at today in a running period). */
  current: number[];
  /** Running total for every day of the previous period. */
  previous: number[];
  /** Days on the x axis: the longer of the two periods. */
  days: number;
  /** The highest running total of either line (0 when nothing was spent). */
  max: number;
  /** Spent so far in this period. */
  soFar: number;
  /** The previous period's running total on the same day number, or null without one. */
  previousBySameDay: number | null;
};

export function runningTotals(daily: readonly number[]): number[] {
  let total = 0n;
  return daily.map((amount) => rupees(total += paise(amount)));
}

/**
 * `start` is the first day of the chosen period and `today` the current date: a
 * period still running is drawn only up to today, a finished one in full.
 */
export function buildTrend(daily: readonly number[], prevDaily: readonly number[], start: Date, today: Date): Trend | null {
  if (!daily.length) return null;
  const elapsed = Math.min(daily.length, Math.max(1, localDayIndex(start, today) + 1));
  const current = runningTotals(daily.slice(0, elapsed));
  const previous = runningTotals(prevDaily);
  const soFar = current[current.length - 1] ?? 0;
  const previousBySameDay = previous.length ? previous[Math.min(elapsed, previous.length) - 1] : null;
  return {
    current, previous,
    days: Math.max(daily.length, previous.length),
    max: Math.max(0, ...current, ...previous),
    soFar, previousBySameDay,
  };
}

/** The point the person is touching: the nearest day to `x` along a chart `width` wide. */
export function dayAt(x: number, width: number, days: number): number {
  if (days <= 1 || width <= 0) return 0;
  return Math.min(days - 1, Math.max(0, Math.round((x / width) * (days - 1))));
}

/**
 * Shade for each day of the spending calendar: 0 for a day with nothing spent,
 * then 1–4 by quartile among the days that had spending, so one big day doesn't
 * wash out the rest of the month.
 */
export function heatLevels(daily: readonly number[]): number[] {
  const spent = daily.filter((amount) => amount > 0).sort((a, b) => a - b);
  if (!spent.length) return daily.map(() => 0);
  const at = (q: number) => spent[Math.min(spent.length - 1, Math.floor(q * (spent.length - 1)))];
  const [t1, t2, t3] = [at(0.25), at(0.5), at(0.75)];
  return daily.map((amount) => (amount <= 0 ? 0 : amount <= t1 ? 1 : amount <= t2 ? 2 : amount <= t3 ? 3 : 4));
}

/** Empty cells before the 1st in a Monday-first week grid. */
export const leadingBlanks = (first: Date) => (first.getDay() + 6) % 7;
