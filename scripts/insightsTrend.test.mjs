// Insights trend line: daily spend (src/services/spaceCalculations.ts) and running totals (src/services/trend.ts).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const calc = await import('../src/services/screenCalculations.ts');
const { createSpaceFixture } = await import('../src/services/spaceFixtures.ts');
const { analyticsSummary, indexSpaceData, localDayIndex, recentExpenses, spaceHistory, spendByDay, MAX_TREND_DAYS } = await import('../src/services/spaceCalculations.ts');
const { buildTrend, dayAt, heatLevels, leadingBlanks, runningTotals } = await import('../src/services/trend.ts');

const TODAY = new Date(2026, 5, 15, 12, 0, 0); // 15 Jun 2026, local time
const account = 'trend-test-account';
const range = calc.monthRange(TODAY.getFullYear(), TODAY.getMonth());
const previous = calc.monthRange(TODAY.getFullYear(), TODAY.getMonth() - 1);
const total = (values) => Math.round(values.reduce((sum, value) => sum + value, 0) * 100) / 100;

describe('spending by day', () => {
  test('one bucket per local day of the range, adding up to the same total as the categories', async () => {
    const index = indexSpaceData(await createSpaceFixture(account, TODAY).load(account));
    for (const scope of [null, 'sample-personal', 'sample-household']) {
      const summary = analyticsSummary(index, scope, range, previous, () => '');
      assert.equal(summary.daily.length, 30, 'June has 30 days');
      assert.equal(summary.prevDaily.length, 31, 'May has 31 days');
      assert.equal(total(summary.daily), summary.totalSpend, `${scope}: days add up to the total`);
      assert.equal(total(summary.prevDaily), summary.prevMonthSpend, `${scope}: previous days add up too`);
    }
  });

  test('an expense lands on its own local day', async () => {
    const index = indexSpaceData(await createSpaceFixture(account, TODAY).load(account));
    const daily = spendByDay(index, null, range);
    for (const expense of index.data.expenses) {
      const when = new Date(expense.date);
      if (when < range.start || when > range.end || !index.mySplits.has(expense.id)) continue;
      assert.ok(daily[when.getDate() - 1] > 0, `${expense.id} on day ${when.getDate()}`);
    }
  });

  test('a custom range longer than a year keeps its totals but draws no daily line', async () => {
    const index = indexSpaceData(await createSpaceFixture(account, TODAY).load(account));
    const long = { start: new Date(2024, 0, 1), end: new Date(2026, 5, 30, 23, 59, 59) };
    assert.ok(localDayIndex(long.start, long.end) + 1 > MAX_TREND_DAYS);
    assert.deepEqual(spendByDay(index, null, long), []);
  });

  test('local day numbers ignore the time of day', () => {
    assert.equal(localDayIndex(new Date(2026, 5, 1, 0, 0), new Date(2026, 5, 1, 23, 59)), 0);
    assert.equal(localDayIndex(new Date(2026, 5, 1, 23, 59), new Date(2026, 5, 2, 0, 1)), 1);
    assert.equal(localDayIndex(new Date(2026, 1, 28), new Date(2026, 2, 1)), 1);
  });
});

describe('trend line', () => {
  test('running totals add in paise, without float drift', () => {
    assert.deepEqual(runningTotals([0.1, 0.2, 0.3]), [0.1, 0.3, 0.6]);
    assert.deepEqual(runningTotals([]), []);
  });

  test('a running month stops at today and compares with the same day last month', () => {
    const daily = Array.from({ length: 30 }, (_, day) => (day < 15 ? 100 : 0));
    const prevDaily = Array.from({ length: 31 }, () => 50);
    const trend = buildTrend(daily, prevDaily, new Date(2026, 5, 1), TODAY);
    assert.equal(trend.current.length, 15, '1–15 June');
    assert.equal(trend.soFar, 1500);
    assert.equal(trend.previousBySameDay, 750, '15 days of May');
    assert.equal(trend.days, 31);
    assert.equal(trend.max, 1550);
  });

  test('a finished period is drawn in full', () => {
    const trend = buildTrend([10, 20, 30], [5], new Date(2026, 3, 1), TODAY);
    assert.deepEqual(trend.current, [10, 30, 60]);
    assert.equal(trend.previousBySameDay, 5, 'a shorter previous period uses its last day');
  });

  test('no previous data, nothing spent, or no daily line', () => {
    const quiet = buildTrend([0, 0], [], new Date(2026, 5, 14), TODAY);
    assert.equal(quiet.previousBySameDay, null);
    assert.equal(quiet.max, 0);
    assert.equal(buildTrend([], [], new Date(2026, 5, 1), TODAY), null);
  });

  test('touch maps to the nearest day and stays on the chart', () => {
    assert.equal(dayAt(0, 300, 31), 0);
    assert.equal(dayAt(300, 300, 31), 30);
    assert.equal(dayAt(151, 300, 31), 15);
    assert.equal(dayAt(-20, 300, 31), 0);
    assert.equal(dayAt(999, 300, 31), 30);
    assert.equal(dayAt(50, 300, 1), 0);
  });
});

describe('spending calendar', () => {
  test('nothing spent is level 0; spending days split into four shades by quartile', () => {
    const levels = heatLevels([0, 100, 200, 300, 400, 5000, 0]);
    assert.deepEqual(levels, [0, 1, 1, 2, 3, 4, 0]);
  });

  test('one huge day does not wash out the rest', () => {
    const levels = heatLevels([50, 60, 70, 80, 100000]);
    assert.ok(levels.slice(0, 4).every((level) => level >= 1));
    assert.equal(levels[4], 4);
    assert.ok(new Set(levels.slice(0, 4)).size >= 3, 'ordinary days still differ');
  });

  test('an empty month is all level 0', () => {
    assert.deepEqual(heatLevels([0, 0, 0]), [0, 0, 0]);
  });

  test('weeks start on Monday', () => {
    assert.equal(leadingBlanks(new Date(2026, 11, 1)), 1, '1 Dec 2026 is a Tuesday');
    assert.equal(leadingBlanks(new Date(2026, 5, 1)), 0, '1 Jun 2026 is a Monday');
    assert.equal(leadingBlanks(new Date(2026, 10, 1)), 6, '1 Nov 2026 is a Sunday');
  });
});

describe('Home Recent', () => {
  const expense = (id, date) => ({ id, date, title: id, amount: 10, category_id: 'food', space_id: 's1', paid_by: account, notes: null });

  test('newest first, and on the same day in the order Activity shows (id ascending)', () => {
    const rows = [expense('b', '2026-06-14'), expense('c', '2026-06-15'), expense('a', '2026-06-15'), expense('d', '2026-06-10')];
    assert.deepEqual(recentExpenses(rows).map((row) => row.id), ['a', 'c', 'b']);
    assert.deepEqual(recentExpenses(rows, 10).map((row) => row.id), ['a', 'c', 'b', 'd']);
  });

  test('matches the top of Activity for the same expenses', async () => {
    const data = await createSpaceFixture(account, TODAY).load(account);
    // Activity keeps the server's load order (date desc, id asc) within a day.
    const loaded = [...data.expenses].sort((a, b) => Date.parse(b.date) - Date.parse(a.date) || (a.id < b.id ? -1 : 1));
    const activityFromLoaded = spaceHistory(indexSpaceData({ ...data, expenses: loaded }), null, { search: '', categoryId: '', payerId: '', min: '', max: '' })
      .filter((item) => item.kind === 'expense').map((item) => item.row.id);
    assert.ok(activityFromLoaded.length >= 3);
    assert.deepEqual(recentExpenses(loaded).map((row) => row.id), activityFromLoaded.slice(0, 3));
  });
});
