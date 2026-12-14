// Screen data-loading code as it was on main before Step 2 (per-group DBService
// calls), transcribed line by line. Used as the oracle in scripts/screenLogic.test.mjs
// and as the "before" side of benchmarks. Do not "fix" this file: it must keep the
// old behaviour.
const { DBService } = await import('../../src/services/legacyDb.ts');

// Same colours as AnalyticsScreen
export const CATEGORY_COLORS = { food: '#F59E0B', online_grocery: '#6366F1', offline_grocery: '#06B6D4', shopping: '#EC4899', travel: '#10B981', entertainment: '#8B5CF6', bills: '#EF4444', health: '#14B8A6', home: '#3B82F6', other: '#64748B' };
export const HASHED_COLORS = ['#F43F5E', '#10B981', '#6366F1', '#D946EF', '#F59E0B', '#06B6D4', '#8B5CF6', '#84CC16', '#EC4899', '#3B82F6'];
export const getCategoryColor = (id, index) => CATEGORY_COLORS[id] || HASHED_COLORS[index % HASHED_COLORS.length];

// ------------------------------------------------------------------
// Legacy screen code, transcribed from main (per-group DBService calls)
// ------------------------------------------------------------------

/** AnalyticsScreen.loadAnalyticsData before Step 2 (with `today` injectable). */
export async function legacyAnalytics({ userId, filterType, customStart, customEnd, selectedGroupId, today }) {
  const cats = await DBService.getCategories();
  const groups = await DBService.getGroups(userId);
  let startDate, endDate;
  if (filterType === 'this_month') {
    startDate = new Date(today.getFullYear(), today.getMonth(), 1);
    endDate = new Date(today.getFullYear(), today.getMonth() + 1, 0, 23, 59, 59);
  } else if (filterType === 'last_month') {
    startDate = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    endDate = new Date(today.getFullYear(), today.getMonth(), 0, 23, 59, 59);
  } else {
    startDate = new Date(customStart.getFullYear(), customStart.getMonth(), customStart.getDate(), 0, 0, 0);
    endDate = new Date(customEnd.getFullYear(), customEnd.getMonth(), customEnd.getDate(), 23, 59, 59);
  }
  let allExpenses = [];
  for (const group of groups) {
    if (selectedGroupId === 'all' || selectedGroupId === group.id) {
      allExpenses.push(...(await DBService.getGroupExpenses(group.id)));
    }
  }
  const allSplits = await DBService.getExpenseSplits(allExpenses.map((e) => e.id));
  const filteredExpenses = allExpenses.filter((exp) => { const d = new Date(exp.date); return d >= startDate && d <= endDate; });
  const categorySum = {};
  let total = 0;
  filteredExpenses.forEach((exp) => {
    const group = groups.find((g) => g.id === exp.group_id);
    const isPersonal = group?.name.toLowerCase().includes('personal');
    if (isPersonal) {
      const amt = Number(exp.amount);
      categorySum[exp.category_id] = (categorySum[exp.category_id] || 0) + amt;
      total += amt;
    } else {
      const mySplit = allSplits.find((s) => s.expense_id === exp.id && s.user_id === userId);
      if (mySplit) {
        const amt = Number(mySplit.amount_owed);
        categorySum[exp.category_id] = (categorySum[exp.category_id] || 0) + amt;
        total += amt;
      }
    }
  });
  const chartData = Object.keys(categorySum).map((catId, index) => {
    const catInfo = cats.find((c) => c.id === catId);
    const amt = categorySum[catId];
    const percentage = total > 0 ? (amt / total) * 100 : 0;
    return { id: catId, name: catInfo?.name || 'Custom Category', icon: catInfo?.icon || '🏷️', amount: amt, percentage: Number(percentage.toFixed(1)), color: getCategoryColor(catId, index) };
  }).sort((a, b) => b.amount - a.amount);
  const highestCategory = chartData.length > 0 ? { name: chartData[0].name, amount: chartData[0].amount, icon: chartData[0].icon } : null;
  let prevStartDate = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  let prevEndDate = new Date(today.getFullYear(), today.getMonth(), 0, 23, 59, 59);
  if (filterType === 'last_month') {
    prevStartDate = new Date(today.getFullYear(), today.getMonth() - 2, 1);
    prevEndDate = new Date(today.getFullYear(), today.getMonth() - 1, 0, 23, 59, 59);
  }
  let prevTotal = 0;
  allExpenses.filter((exp) => { const d = new Date(exp.date); return d >= prevStartDate && d <= prevEndDate; }).forEach((exp) => {
    const group = groups.find((g) => g.id === exp.group_id);
    if (group?.name.toLowerCase().includes('personal')) prevTotal += Number(exp.amount);
    else {
      const mySplit = allSplits.find((s) => s.expense_id === exp.id && s.user_id === userId);
      if (mySplit) prevTotal += Number(mySplit.amount_owed);
    }
  });
  return { groups, summary: { totalSpend: total, prevMonthSpend: prevTotal, chartData, highestCategory } };
}

/** BudgetsScreen.loadBudgetsData before Step 2 (with `now` injectable). */
export async function legacyBudgets(userId, now) {
  const categories = await DBService.getCategories();
  const budgets = await DBService.getBudgets(userId);
  const userGroups = await DBService.getGroups(userId);
  const currentMonth = now.getMonth(), currentYear = now.getFullYear();
  const spendMap = {};
  for (const group of userGroups) {
    const expenses = await DBService.getGroupExpenses(group.id);
    const thisMonth = expenses.filter((exp) => { const d = new Date(exp.date); return d.getMonth() === currentMonth && d.getFullYear() === currentYear; });
    if (thisMonth.length > 0) {
      if (group.name.toLowerCase().includes('personal')) {
        thisMonth.forEach((exp) => { spendMap[exp.category_id] = (spendMap[exp.category_id] || 0) + Number(exp.amount); });
      } else {
        const splits = await DBService.getExpenseSplits(thisMonth.map((e) => e.id));
        thisMonth.forEach((exp) => {
          const mySplit = splits.find((s) => s.expense_id === exp.id && s.user_id === userId);
          if (mySplit) spendMap[exp.category_id] = (spendMap[exp.category_id] || 0) + Number(mySplit.amount_owed);
        });
      }
    }
  }
  return { budgets, categories, categorySpend: spendMap };
}

/** HistoryScreen.loadHistoryData before Step 2. */
export async function legacyHistory(userId) {
  const categories = await DBService.getCategories();
  const groups = await DBService.getGroups(userId);
  const allExpenses = [], allSettlements = [], memberIds = new Set();
  for (const gp of groups) {
    allExpenses.push(...(await DBService.getGroupExpenses(gp.id)));
    allSettlements.push(...(await DBService.getGroupSettlements(gp.id)));
    (await DBService.getGroupMembers(gp.id)).forEach((m) => memberIds.add(m.id));
  }
  const expenses = allExpenses.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  const savings = await DBService.getSavings(userId);
  const members = await DBService.getUsersByIds(Array.from(memberIds));
  return { expenses, settlements: allSettlements, savings, groups, categories, members };
}

/** HistoryScreen.applyFilters before Step 2. */
export function legacyApplyFilters(expenses, { searchQuery, selectedGroupId, selectedCategoryId, selectedPayerId, minAmount, maxAmount }) {
  let result = [...expenses];
  if (searchQuery.trim() !== '') {
    const q = searchQuery.toLowerCase();
    result = result.filter((e) => e.title.toLowerCase().includes(q) || (e.notes && e.notes.toLowerCase().includes(q)));
  }
  if (selectedGroupId !== 'all') result = result.filter((e) => e.group_id === selectedGroupId);
  if (selectedCategoryId !== 'all') result = result.filter((e) => e.category_id === selectedCategoryId);
  if (selectedPayerId !== 'all') result = result.filter((e) => e.paid_by === selectedPayerId);
  if (minAmount.trim() !== '') result = result.filter((e) => e.amount >= Number(minAmount));
  if (maxAmount.trim() !== '') result = result.filter((e) => e.amount <= Number(maxAmount));
  return result;
}

/** HistoryScreen.handleExportCSV content before Step 2. */
export function legacyCsv({ expenses, settlements, savings, groups, members, categories }) {
  let csvContent = '';
  csvContent += '--- EXPENSES ---\n';
  csvContent += 'ID,Group,Title,Amount,Paid By,Category,Date,Notes\n';
  expenses.forEach((e) => {
    const gpName = groups.find((g) => g.id === e.group_id)?.name || 'Unknown';
    const payerName = members.find((m) => m.id === e.paid_by)?.name || 'Unknown';
    const catName = categories.find((c) => c.id === e.category_id)?.name || 'Unknown';
    const formattedDate = new Date(e.date).toLocaleDateString('en-IN');
    const noteText = e.notes ? e.notes.replace(/"/g, '""') : '';
    csvContent += `"${e.id}","${gpName.replace(/"/g, '""')}","${e.title.replace(/"/g, '""')}",${e.amount},"${payerName.replace(/"/g, '""')}","${catName.replace(/"/g, '""')}","${formattedDate}","${noteText}"\n`;
  });
  csvContent += '\n';
  csvContent += '--- SETTLEMENTS ---\n';
  csvContent += 'ID,Group,Paid By,Paid To,Amount,Date\n';
  settlements.forEach((s) => {
    const gpName = groups.find((g) => g.id === s.group_id)?.name || 'Unknown';
    const fromName = members.find((m) => m.id === s.paid_by)?.name || 'Unknown';
    const toName = members.find((m) => m.id === s.paid_to)?.name || 'Unknown';
    const formattedDate = new Date(s.date).toLocaleDateString('en-IN');
    csvContent += `"${s.id}","${gpName.replace(/"/g, '""')}","${fromName.replace(/"/g, '""')}","${toName.replace(/"/g, '""')}",${s.amount},"${formattedDate}"\n`;
  });
  csvContent += '\n';
  csvContent += '--- SAVED INSTEAD (Impulse Savings) ---\n';
  csvContent += 'ID,Avoided Buying,Amount Saved,Category,Date,Note\n';
  savings.forEach((s) => {
    const catName = categories.find((c) => c.id === s.category)?.name || s.category;
    const formattedDate = new Date(s.date).toLocaleDateString('en-IN');
    const noteText = s.note ? s.note.replace(/"/g, '""') : '';
    csvContent += `"${s.id}","${s.title.replace(/"/g, '""')}",${s.amount_saved},"${catName.replace(/"/g, '""')}","${formattedDate}","${noteText}"\n`;
  });
  return csvContent;
}
