export type AnalyticsFilterType = 'this_month' | 'last_month' | 'custom';

export interface DateRange {
  start: Date;
  end: Date;
}

/** Inclusive calendar month in local time: first day 00:00:00.000 to last day 23:59:59.999. */
export function monthRange(year: number, month: number): DateRange {
  return {
    start: new Date(year, month, 1),
    end: new Date(new Date(year, month + 1, 1).getTime() - 1),
  };
}

/** Analytics uses inclusive local calendar days. Custom dates compare to the previous calendar month. */
export function getAnalyticsRanges(
  filterType: AnalyticsFilterType,
  customStart: Date,
  customEnd: Date,
  today: Date = new Date()
): { range: DateRange; prevRange: DateRange } {
  const year = today.getFullYear();
  const month = today.getMonth() - (filterType === 'last_month' ? 1 : 0);
  const range = filterType === 'custom' ? {
    start: new Date(customStart.getFullYear(), customStart.getMonth(), customStart.getDate()),
    end: new Date(new Date(customEnd.getFullYear(), customEnd.getMonth(), customEnd.getDate() + 1).getTime() - 1),
  } : monthRange(year, month);
  return { range, prevRange: monthRange(year, month - 1) };
}

/** Everything recorded in a space, including an expense dated ahead. Has no period before it. */
export const ALL_TIME: DateRange = { start: new Date(1970, 0, 2), end: new Date(new Date(2200, 0, 1).getTime() - 1) };

/** What Insights reads. All time is for one space: across all spaces it falls back to this month. */
export function insightsRanges(filter: AnalyticsFilterType | 'all_time', scope: string | null, customStart: Date, customEnd: Date, today: Date):
  { filter: AnalyticsFilterType | 'all_time'; range: DateRange; prevRange: DateRange | null } {
  if (filter === 'all_time' && scope !== null) return { filter, range: ALL_TIME, prevRange: null };
  const shown = filter === 'all_time' ? 'this_month' : filter;
  return { filter: shown, ...getAnalyticsRanges(shown, customStart, customEnd, today) };
}

export function toIsoRange(r: DateRange): { startIso: string; endIso: string } {
  return { startIso: r.start.toISOString(), endIso: r.end.toISOString() };
}
