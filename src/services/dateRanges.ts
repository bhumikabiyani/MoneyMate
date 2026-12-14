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

export function toIsoRange(r: DateRange): { startIso: string; endIso: string } {
  return { startIso: r.start.toISOString(), endIso: r.end.toISOString() };
}
