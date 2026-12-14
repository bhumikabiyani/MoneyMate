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

/**
 * Selected range and comparison range for the Analytics screen, exactly as the
 * screen computed them (local time, end of range at hh:mm:ss = 23:59:59.000).
 * The comparison range is the previous calendar month, or the month before
 * last when "last month" is selected (also for custom ranges, as before).
 */
export function getAnalyticsRanges(
  filterType: AnalyticsFilterType,
  customStart: Date,
  customEnd: Date,
  today: Date = new Date()
): { range: DateRange; prevRange: DateRange } {
  let start: Date;
  let end: Date;
  if (filterType === 'this_month') {
    start = new Date(today.getFullYear(), today.getMonth(), 1);
    end = new Date(today.getFullYear(), today.getMonth() + 1, 0, 23, 59, 59);
  } else if (filterType === 'last_month') {
    start = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    end = new Date(today.getFullYear(), today.getMonth(), 0, 23, 59, 59);
  } else {
    start = new Date(customStart.getFullYear(), customStart.getMonth(), customStart.getDate(), 0, 0, 0);
    end = new Date(customEnd.getFullYear(), customEnd.getMonth(), customEnd.getDate(), 23, 59, 59);
  }

  let prevStart = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  let prevEnd = new Date(today.getFullYear(), today.getMonth(), 0, 23, 59, 59);
  if (filterType === 'last_month') {
    prevStart = new Date(today.getFullYear(), today.getMonth() - 2, 1);
    prevEnd = new Date(today.getFullYear(), today.getMonth() - 1, 0, 23, 59, 59);
  }

  return { range: { start, end }, prevRange: { start: prevStart, end: prevEnd } };
}

export function toIsoRange(r: DateRange): { startIso: string; endIso: string } {
  return { startIso: r.start.toISOString(), endIso: r.end.toISOString() };
}
