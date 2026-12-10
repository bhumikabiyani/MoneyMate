import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Share
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRoute, useNavigation, RouteProp } from '@react-navigation/native';
import { RootStackParamList } from '../navigation/types';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { DBService } from '../services/db';
import { useUser } from '../hooks/useUser';
import { Group, User, Expense, Settlement, Category, BalanceDetail, Debt, ExpenseSplit } from '../types';
import { notifyGroupMembersAsync } from '../services/notification';
import { createExpenseFromInbox } from '../services/inboxExpense';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Input } from '../components/Input';
import { Modal } from '../components/Modal';
import { Avatar } from '../components/Avatar';
import { AmountInput } from '../components/AmountInput';
import { DatePicker } from '../components/DatePicker';
import { CategorySelector } from '../components/CategorySelector';
import { LoadErrorCard, StaleDataBanner } from '../components/LoadError';
import { RequestGate } from '../utils/latestLoad';
import { loadGroupScreenData, resolveGroupParamAction } from '../services/screenData';
type GroupScreenRouteProp = RouteProp<RootStackParamList, 'GroupDetails'>;
type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

/**
 * checking:    membership/group not confirmed yet (nothing is shown or editable)
 * granted:     the user is a member and the group exists
 * unavailable: not a member, or the group does not exist (one state for both,
 *              so the screen does not reveal whether someone else's group exists)
 * error:       the check or the load failed (retryable; NOT shown as an empty group)
 */
type GroupAccess = 'checking' | 'granted' | 'unavailable' | 'error';

export const GroupScreen: React.FC = () => {
  const route = useRoute<GroupScreenRouteProp>();
  const navigation = useNavigation<NavigationProp>();
  const { user } = useUser();
  const { groupId } = route.params;

  // Group Details States
  const [group, setGroup] = useState<Group | null>(null);
  const [members, setMembers] = useState<User[]>([]);
  const [transactions, setTransactions] = useState<(Expense | Settlement)[]>([]);
  const [balances, setBalances] = useState<BalanceDetail[]>([]);
  const [debts, setDebts] = useState<Debt[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [access, setAccess] = useState<GroupAccess>('checking');
  const [loadError, setLoadError] = useState<unknown>(null);
  // A post-change refresh failed: balances on screen are the last loaded ones
  const [refreshError, setRefreshError] = useState<unknown>(null);
  const loading = access === 'checking';

  // Separate gates: the initial load and post-change refreshes must each drop
  // responses that arrive after a newer request (or after a groupId change).
  const detailsGate = useRef(new RequestGate());
  const txGate = useRef(new RequestGate());
  const userId = user?.id;

  // Add Expense States
  const [expenseModalVisible, setExpenseModalVisible] = useState(false);
  const [amount, setAmount] = useState('');
  const [title, setTitle] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState('food');
  const [paidById, setPaidById] = useState('');
  const [expenseDate, setExpenseDate] = useState(new Date());
  const [notes, setNotes] = useState('');
  
  // Custom Custom-Category creation inside selector
  const [customCatModalVisible, setCustomCatModalVisible] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatEmoji, setNewCatEmoji] = useState('🏷️');

  // Split States
  const [splitType, setSplitType] = useState<'equal' | 'custom'>('equal');
  const [customSplits, setCustomSplits] = useState<Record<string, string>>({});
  const [selectedSplitMembers, setSelectedSplitMembers] = useState<string[]>([]);
  const [expenseError, setExpenseError] = useState('');
  // Double-submit guards: the ref blocks re-entry immediately, the state drives the button
  const savingExpenseRef = useRef(false);
  const [savingExpense, setSavingExpense] = useState(false);
  const savingSettlementRef = useRef(false);
  const [savingSettlement, setSavingSettlement] = useState(false);

  // Add Settlement States
  const [settleModalVisible, setSettleModalVisible] = useState(false);
  const [settleAmount, setSettleAmount] = useState('');
  const [settlePaidBy, setSettlePaidBy] = useState('');
  const [settlePaidTo, setSettlePaidTo] = useState('');
  const [settleDate, setSettleDate] = useState(new Date());
  const [settleError, setSettleError] = useState('');

  const loadGroupDetails = useCallback(async () => {
    const ticket = detailsGate.current.begin(`details:${groupId}`);
    txGate.current.invalidate();
    const isCurrent = () => detailsGate.current.isCurrent(ticket);

    // Never show the previous group's data under a new groupId
    setAccess('checking');
    setLoadError(null);
    setRefreshError(null);
    setGroup(null);
    setMembers([]);
    setTransactions([]);
    setBalances([]);
    setDebts([]);

    try {
      const result = await loadGroupScreenData(groupId, userId);
      if (!isCurrent()) return;
      setCategories(result.categories);
      if (result.status === 'unavailable') {
        setAccess('unavailable');
        return;
      }

      const { group: currentGroup, ...details } = result;
      setGroup(currentGroup);
      setMembers(details.members);
      if (userId) setPaidById(userId); // default payer
      // Initialize split members (all members checked by default)
      setSelectedSplitMembers(details.members.map((m) => m.id));
      setTransactions(details.transactions);
      setBalances(details.balances);
      setDebts(details.debts);
      setAccess('granted');
    } catch (e) {
      if (!isCurrent()) return;
      console.error('Failed to load group:', e);
      setLoadError(e);
      setAccess('error');
    }
  }, [groupId, userId]);

  useEffect(() => {
    loadGroupDetails();
    const details = detailsGate.current;
    const tx = txGate.current;
    return () => {
      // Unmount or groupId change: drop any response still in flight
      details.invalidate();
      tx.invalidate();
    };
  }, [loadGroupDetails]);

  // Deep-link / inbox params act only once access is confirmed, and never on an
  // archived (read-only) group. For an unavailable group they are discarded.
  const paramAction = resolveGroupParamAction(access, group);
  const canAddToGroup = paramAction === 'apply';
  const paramsResolved = paramAction !== 'wait';

  // Handle deep linked Quick Add Expense action
  const openExpenseModalParam = (route.params as any)?.openExpenseModal;
  useEffect(() => {
    if (!openExpenseModalParam || !paramsResolved) return;
    if (canAddToGroup) setExpenseModalVisible(true);
    navigation.setParams({ openExpenseModal: undefined } as any);
  }, [openExpenseModalParam, paramsResolved, canAddToGroup]);

  // Expense Inbox auto-import: prefill the add-expense modal
  const prefillAmount = (route.params as any)?.prefillAmount;
  useEffect(() => {
    if (prefillAmount === undefined || prefillAmount === null || !paramsResolved) return;
    if (canAddToGroup) {
      setAmount(String(prefillAmount));
      const p = route.params as any;
      if (p?.prefillTitle) setTitle(String(p.prefillTitle));
      if (p?.prefillDateMs) setExpenseDate(new Date(Number(p.prefillDateMs)));
    }
    navigation.setParams({ prefillAmount: undefined, prefillTitle: undefined, prefillDateMs: undefined } as any);
  }, [prefillAmount, paramsResolved, canAddToGroup]);

  /** Re-reads transactions and balances after a change. Returns false if the refresh failed. */
  const loadTransactions = useCallback(async (): Promise<boolean> => {
    const ticket = txGate.current.begin(`tx:${groupId}`);
    try {
      const details = await DBService.getGroupTransactionsAndBalances(groupId);
      if (!txGate.current.isCurrent(ticket)) return true;
      setMembers(details.members);
      setTransactions(details.transactions);
      setBalances(details.balances);
      setDebts(details.debts);
      setRefreshError(null);
      return true;
    } catch (e) {
      if (!txGate.current.isCurrent(ticket)) return true;
      console.error('Failed to refresh group:', e);
      // Keep the last loaded figures and say so; never replace them with zeros
      setRefreshError(e);
      return false;
    }
  }, [groupId]);

  // Handle Add Custom Category from selector grid
  const handleAddCustomCategory = async () => {
    if (!newCatName.trim()) return;
    try {
      const newCat = await DBService.addCustomCategory(newCatName.trim(), newCatEmoji);
      setCategories((prev) => [...prev, newCat]);
      setSelectedCategoryId(newCat.id);
      setCustomCatModalVisible(false);
      setNewCatName('');
    } catch (e) {
      Alert.alert('Error', 'Failed to add category');
    }
  };

  // Add Expense Save Action
  const handleAddExpense = async () => {
    if (savingExpenseRef.current) return;
    if (!amount || Number(amount) <= 0) {
      setExpenseError('Please enter a valid amount.');
      return;
    }
    if (!title.trim()) {
      setExpenseError('Please enter a title.');
      return;
    }
    if (selectedSplitMembers.length === 0) {
      setExpenseError('Please select at least one person to split with.');
      return;
    }

    setExpenseError('');
    const totalAmount = Number(amount);
    const splitRecords: Omit<ExpenseSplit, 'id' | 'expense_id'>[] = [];

    if (splitType === 'equal') {
      const share = Number((totalAmount / selectedSplitMembers.length).toFixed(2));
      let runningSum = 0;
      selectedSplitMembers.forEach((memberId, index) => {
        const isLast = index === selectedSplitMembers.length - 1;
        const amount_owed = isLast ? Number((totalAmount - runningSum).toFixed(2)) : share;
        runningSum += amount_owed;
        splitRecords.push({
          user_id: memberId,
          amount_owed,
          is_paid: memberId === paidById,
        });
      });
    } else {
      // Custom splits validation
      let customSum = 0;
      selectedSplitMembers.forEach((memberId) => {
        const amt = Number(customSplits[memberId] || 0);
        customSum += amt;
        splitRecords.push({
          user_id: memberId,
          amount_owed: amt,
          is_paid: memberId === paidById,
        });
      });

      if (Math.abs(customSum - totalAmount) > 0.001) {
        setExpenseError(`Sum of splits (₹${customSum.toFixed(2)}) must equal total (₹${totalAmount.toFixed(2)})`);
        return;
      }
    }

    savingExpenseRef.current = true;
    setSavingExpense(true);
    try {
      // If this expense comes from the Expense Inbox, the item is reserved first,
      // marked added only after the expense exists, and released if creation fails.
      const inboxItemId = (route.params as any)?.inboxItemId as string | undefined;
      const result = await createExpenseFromInbox(inboxItemId, () =>
        DBService.addExpense(
          {
            group_id: groupId,
            title: title.trim(),
            amount: totalAmount,
            paid_by: paidById,
            category_id: selectedCategoryId,
            date: expenseDate.toISOString(),
            notes: notes.trim() || undefined,
          },
          splitRecords
        )
      );

      if (result.status === 'duplicate') {
        Alert.alert(
          'Already added',
          result.reason === 'in-progress'
            ? 'This inbox payment is already being added.'
            : 'This inbox payment has already been added as an expense.'
        );
        setExpenseModalVisible(false);
        navigation.setParams({ inboxItemId: undefined } as any);
        return;
      }
      if (result.status === 'failed') {
        Alert.alert('Error', 'Failed to add expense');
        return;
      }
      if (inboxItemId) navigation.setParams({ inboxItemId: undefined } as any);

      // Clean up fields
      setExpenseModalVisible(false);
      setAmount('');
      setTitle('');
      setNotes('');
      setExpenseDate(new Date());
      setSplitType('equal');
      setCustomSplits({});

      // Reload (a failed refresh shows the stale-figures banner; the expense is saved)
      await loadTransactions();
      Alert.alert(
        'Success',
        result.inboxMarked
          ? 'Expense added successfully!'
          : 'Expense added. It may still show in your Inbox; ignore it there so it is not added twice.'
      );

      if (user) {
        const payer = members.find((m) => m.id === paidById);
        const payerName = payer?.name || user.name;
        notifyGroupMembersAsync(
          groupId,
          user.id,
          `New Expense in ${group?.name || 'Group'}`,
          `${payerName} added "${title.trim()}" of ₹${totalAmount}`,
          { groupId }
        );
      }
    } finally {
      savingExpenseRef.current = false;
      setSavingExpense(false);
    }
  };

  // Add Settlement Save Action
  const handleAddSettlement = async () => {
    if (savingSettlementRef.current) return;
    if (!settleAmount || Number(settleAmount) <= 0) {
      setSettleError('Please enter a valid amount.');
      return;
    }
    if (!settlePaidBy || !settlePaidTo) {
      setSettleError('Please select both members.');
      return;
    }
    if (settlePaidBy === settlePaidTo) {
      setSettleError('Sender and recipient must be different.');
      return;
    }

    setSettleError('');
    savingSettlementRef.current = true;
    setSavingSettlement(true);
    try {
      await DBService.addSettlement({
        group_id: groupId,
        paid_by: settlePaidBy,
        paid_to: settlePaidTo,
        amount: Number(settleAmount),
        date: settleDate.toISOString(),
      });

      // Clean up fields
      setSettleModalVisible(false);
      setSettleAmount('');
      setSettlePaidBy('');
      setSettlePaidTo('');
      setSettleDate(new Date());

      // Reload
      await loadTransactions();
      Alert.alert('Success', 'Settlement recorded!');

      if (user) {
        const payer = members.find((m) => m.id === settlePaidBy);
        const recipient = members.find((m) => m.id === settlePaidTo);
        const payerName = payer?.name || 'Someone';
        const recipientName = recipient?.name || 'someone';
        notifyGroupMembersAsync(
          groupId,
          user.id,
          `Debt Settled in ${group?.name || 'Group'} 🤝`,
          `${payerName} paid ₹${Number(settleAmount)} to ${recipientName}`,
          { groupId }
        );
      }
    } catch (e) {
      Alert.alert('Error', 'Failed to record settlement');
    } finally {
      savingSettlementRef.current = false;
      setSavingSettlement(false);
    }
  };

  const handleTransactionPress = (tx: Expense | Settlement) => {
    Alert.alert(
      isExpense(tx) ? 'Delete Expense' : 'Delete Settlement',
      `Are you sure you want to delete "${isExpense(tx) ? tx.title : 'this settlement'}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              if (isExpense(tx)) {
                await DBService.deleteExpense(tx.id);
              } else {
                await DBService.deleteSettlement(tx.id);
              }
              await loadTransactions();
              Alert.alert('Deleted', 'Transaction has been deleted.');
            } catch (e) {
              Alert.alert('Error', 'Failed to delete transaction.');
            }
          }
        }
      ]
    );
  };

  const memberNameById = useMemo(() => new Map(members.map((m) => [m.id, m.name])), [members]);
  const categoryIconById = useMemo(() => new Map(categories.map((c) => [c.id, c.icon])), [categories]);

  const getMemberName = (id: string) => {
    return memberNameById.get(id) || 'Unknown';
  };

  const getCategoryIcon = (catId: string) => {
    return categoryIconById.get(catId) || '🏷️';
  };

  const isExpense = (tx: Expense | Settlement): tx is Expense => {
    return (tx as Expense).title !== undefined;
  };

  const isPersonalGroup = group?.name.toLowerCase().includes('personal');
  const { totalSpent, memberPaidAmounts } = useMemo(() => {
    const expenseTxs = transactions.filter(isExpense);
    const total = expenseTxs.reduce((sum, tx) => sum + Number(tx.amount), 0);
    // How much each member has paid in this group
    const paid: Record<string, number> = {};
    members.forEach((m) => {
      paid[m.id] = 0;
    });
    expenseTxs.forEach((tx) => {
      if (paid[tx.paid_by] !== undefined) {
        paid[tx.paid_by] += Number(tx.amount);
      }
    });
    return { totalSpent: total, memberPaidAmounts: paid };
  }, [transactions, members]);

  const handleArchiveToggle = () => {
    if (!group) return;
    const willArchive = !group.is_archived;

    Alert.alert(
      willArchive ? 'Archive Group' : 'Unarchive Group',
      willArchive
        ? `Are you sure you want to archive "${group.name}"? It will be moved to Archived Groups on your dashboard and set to read-only.`
        : `Restore "${group.name}" to your active groups?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: willArchive ? 'Archive' : 'Unarchive',
          style: willArchive ? 'destructive' : 'default',
          onPress: async () => {
            try {
              await DBService.archiveGroup(group.id, willArchive);
              setGroup((prev) =>
                prev
                  ? {
                      ...prev,
                      is_archived: willArchive,
                      archived_at: willArchive ? new Date().toISOString() : null,
                    }
                  : null
              );
              Alert.alert(
                'Success',
                willArchive ? 'Group has been archived.' : 'Group has been restored to active.'
              );
            } catch (e) {
              Alert.alert('Error', willArchive ? 'Failed to archive group.' : 'Failed to unarchive group.');
            }
          },
        },
      ]
    );
  };

  return (
    <SafeAreaView className="flex-1 bg-slate-50">
      {/* Header */}
      <View className="px-6 pt-4 pb-3 flex-row justify-between items-center bg-white border-b border-slate-100">
        <TouchableOpacity onPress={() => navigation.goBack()} className="w-10 h-10 items-center justify-center rounded-full bg-slate-50">
          <Text className="text-slate-700 text-lg font-black">←</Text>
        </TouchableOpacity>
        <View className="items-center">
          <View className="flex-row items-center justify-center">
            <Text className="text-slate-800 text-base font-extrabold text-center">
              {group?.name || (access === 'unavailable' ? 'Group unavailable' : access === 'error' ? 'Group' : 'Loading...')}
            </Text>
            {group?.is_archived && (
              <View className="bg-slate-200 rounded-full px-2 py-0.5 ml-2">
                <Text className="text-[9px] text-slate-700 font-bold uppercase">Archived</Text>
              </View>
            )}
          </View>
          {group && (
            <Text className="text-[10px] text-slate-400 font-bold text-center mt-0.5 uppercase tracking-wider">
              {group.name.toLowerCase().includes('personal') ? 'Personal Group' : 'Shared Group'}
            </Text>
          )}
        </View>
        <TouchableOpacity
          onPress={handleArchiveToggle}
          disabled={!group}
          className={`w-10 h-10 items-center justify-center rounded-full ${group?.is_archived ? 'bg-amber-100' : 'bg-slate-50'} ${group ? '' : 'opacity-0'}`}
          activeOpacity={0.7}
        >
          <Text className="text-base">{group?.is_archived ? '📂' : '📁'}</Text>
        </TouchableOpacity>
      </View>

      {/* Archived Banner */}
      {group?.is_archived && (
        <View className="bg-amber-50 border-b border-amber-200/60 px-5 py-3 flex-row items-center justify-between">
          <View className="flex-row items-center flex-1 mr-3">
            <Text className="text-lg mr-2">📦</Text>
            <View className="flex-1">
              <Text className="text-amber-900 text-xs font-bold">This group is archived</Text>
              <Text className="text-amber-700 text-[11px] mt-0.5 font-medium">Expenses and settlements are in read-only mode.</Text>
            </View>
          </View>
          <TouchableOpacity
            onPress={handleArchiveToggle}
            className="bg-amber-600 px-3 py-1.5 rounded-lg active:bg-amber-700"
          >
            <Text className="text-white text-xs font-bold">Unarchive</Text>
          </TouchableOpacity>
        </View>
      )}

      {loading ? (
        <View className="flex-1 justify-center items-center">
          <ActivityIndicator size="large" color="#22c55e" />
        </View>
      ) : access === 'error' ? (
        <View className="flex-1 px-5 pt-4">
          <LoadErrorCard title="Couldn't load this group" error={loadError} onRetry={loadGroupDetails} />
        </View>
      ) : access === 'unavailable' || !group ? (
        <View className="flex-1 px-5 pt-4">
          <Card variant="outline" className="items-center justify-center py-10 bg-white border-slate-200">
            <Text className="text-3xl mb-2">🔒</Text>
            <Text className="text-slate-700 font-bold text-sm text-center">This group isn't available</Text>
            <Text className="text-slate-400 text-xs text-center mt-1 px-6 mb-4">
              It may have been deleted, or you're not a member of it.
            </Text>
            <Button title="Go Back" variant="outline" size="sm" onPress={() => navigation.goBack()} />
          </Card>
        </View>
      ) : (
        <View className="flex-1">
          <ScrollView showsVerticalScrollIndicator={false} className="flex-grow px-5 pt-4">
            {refreshError != null && <StaleDataBanner onRetry={loadTransactions} />}
            {/* Balance simplification card or Personal Spending summary */}
            <Card variant="flat" className="bg-white border border-slate-200/50 rounded-3xl p-5 mb-5">
              <Text className="text-slate-500 text-xs font-bold uppercase tracking-wider mb-3">
                {isPersonalGroup ? 'Personal Spending' : 'Balances summary'}
              </Text>
              
              {isPersonalGroup ? (
                <View className="items-center py-2 flex-row justify-center">
                  <Text className="text-3xl mr-3">💰</Text>
                  <View>
                    <Text className="text-slate-400 text-[10px] font-bold uppercase tracking-wider">Total money spent</Text>
                    <Text className="text-slate-800 font-black text-2xl mt-0.5">₹{totalSpent.toLocaleString('en-IN')}</Text>
                  </View>
                </View>
              ) : (
                <View>
                  {/* Total spent and individual paid breakdown */}
                  <View className="flex-row justify-between items-center pb-3 mb-3 border-b border-slate-100">
                    <View>
                      <Text className="text-slate-400 text-[9px] font-bold uppercase tracking-wider">Total Spend</Text>
                      <Text className="text-slate-800 font-black text-lg mt-0.5">₹{totalSpent.toLocaleString('en-IN')}</Text>
                    </View>
                    <View className="flex-row">
                      {members.map((m) => {
                        const paid = memberPaidAmounts[m.id] || 0;
                        return (
                          <View key={m.id} className="items-end ml-4">
                            <Text className="text-slate-400 text-[9px] font-bold uppercase tracking-wider">
                              {m.id === user?.id ? 'You Paid' : `${m.name} Paid`}
                            </Text>
                            <Text className="text-slate-700 font-extrabold text-sm mt-0.5">
                              ₹{paid.toLocaleString('en-IN')}
                            </Text>
                          </View>
                        );
                      })}
                    </View>
                  </View>

                  {/* Debts settling list */}
                  {debts.length === 0 ? (
                    <View className="items-center py-2 flex-row justify-center">
                      <Text className="text-2xl mr-2">🎉</Text>
                      <Text className="text-slate-800 font-bold text-sm">All settled up!</Text>
                    </View>
                  ) : (
                    debts.map((debt, index) => {
                      const isMeDebtor = debt.from === user?.id;
                      const isMeCreditor = debt.to === user?.id;

                      return (
                        <TouchableOpacity
                          key={`debt-${index}`}
                          onPress={() => {
                            setSettlePaidBy(debt.from);
                            setSettlePaidTo(debt.to);
                            setSettleAmount(debt.amount.toString());
                            setSettleModalVisible(true);
                          }}
                          activeOpacity={0.7}
                          className="flex-row justify-between items-center py-2 border-b border-slate-50 last:border-0"
                        >
                          <View className="flex-row items-center flex-1 mr-3">
                            <Text className="text-slate-700 text-sm font-semibold">
                              <Text className={isMeDebtor ? 'text-brand-rose font-black' : 'font-semibold'}>
                                {isMeDebtor ? 'You' : debt.from_name}
                              </Text>
                              {' owes '}
                              <Text className={isMeCreditor ? 'text-brand-emerald font-black' : 'font-semibold'}>
                                {isMeCreditor ? 'You' : debt.to_name}
                              </Text>
                            </Text>
                          </View>
                          <View className="flex-row items-center">
                            <Text className="text-slate-800 text-sm font-black mr-2">₹{debt.amount.toLocaleString('en-IN')}</Text>
                            <View className="bg-primary-50 rounded-full px-2 py-0.5">
                              <Text className="text-[10px] text-primary-600 font-bold uppercase">Settle</Text>
                            </View>
                          </View>
                        </TouchableOpacity>
                      );
                    })
                  )}
                </View>
              )}
            </Card>

            {/* Member list indicator */}
            <View className="flex-row justify-between items-center mb-3">
              <Text className="text-slate-500 text-xs font-bold uppercase tracking-wider">Group Members</Text>
              <Text className="text-slate-400 text-xs font-bold">{members.length} members</Text>
            </View>
            <View className="flex-row mb-6">
              {members.map((m) => (
                <View key={m.id} className="items-center mr-4">
                  <Avatar emoji={m.avatar} size="sm" />
                  <Text className="text-[10px] text-slate-600 font-semibold mt-1" numberOfLines={1}>
                    {m.id === user?.id ? 'You' : m.name.split(' ')[0]}
                  </Text>
                </View>
              ))}
            </View>

            {/* Transactions Header */}
            <Text className="text-slate-500 text-xs font-bold uppercase tracking-wider mb-3">Transactions</Text>

            {transactions.length === 0 ? (
              <Card variant="outline" className="items-center justify-center py-10 bg-white border-dashed border-slate-200">
                <Text className="text-3xl mb-2">💸</Text>
                <Text className="text-slate-700 font-bold text-sm">No expenses yet</Text>
                <Text className="text-slate-400 text-[11px] text-center mt-0.5">
                  Tap "Add Expense" below to post the first transaction.
                </Text>
              </Card>
            ) : (
              transactions.map((tx) => {
                const dateString = new Date(tx.date).toLocaleDateString('en-IN', {
                  day: 'numeric',
                  month: 'short',
                });

                if (isExpense(tx)) {
                  const isPayer = tx.paid_by === user?.id;
                  return (
                    <Card key={tx.id} variant="outline" onPress={() => handleTransactionPress(tx)} className="bg-white border-slate-200/50 mb-2.5 p-4">
                      <View className="flex-row items-center">
                        <View className="w-10 h-10 rounded-full bg-slate-100 items-center justify-center mr-3.5">
                          <Text className="text-lg">{getCategoryIcon(tx.category_id)}</Text>
                        </View>
                        <View className="flex-1 mr-2">
                          <Text className="text-slate-800 text-sm font-bold">{tx.title}</Text>
                          <Text className="text-slate-400 text-[11px] mt-0.5 font-medium">
                            Paid by {isPayer ? 'You' : getMemberName(tx.paid_by)} • {dateString}
                          </Text>
                          {tx.notes && (
                            <Text 
                              className="text-slate-500 text-[10px] mt-1 font-normal italic bg-slate-50 px-1.5 py-0.5 rounded border border-slate-100 self-start"
                              numberOfLines={1}
                            >
                              {tx.notes.length > 50 ? `${tx.notes.substring(0, 50)}...` : tx.notes}
                            </Text>
                          )}
                        </View>
                        <View className="items-end">
                          <Text className="text-slate-800 text-sm font-black">₹{tx.amount.toLocaleString('en-IN')}</Text>
                        </View>
                      </View>
                    </Card>
                  );
                } else {
                  // Settlement Row
                  const isPayer = tx.paid_by === user?.id;
                  const isRecipient = tx.paid_to === user?.id;
                  
                  return (
                    <Card key={tx.id} variant="outline" onPress={() => handleTransactionPress(tx)} className="bg-white border-slate-200/30 mb-2.5 p-3 px-4 border bg-emerald-50/20">
                      <View className="flex-row items-center justify-between">
                        <View className="flex-row items-center flex-1 mr-3">
                          <Text className="text-emerald-500 text-base mr-3">✔</Text>
                          <View>
                            <Text className="text-slate-700 text-xs font-semibold">
                              {isPayer ? 'You' : getMemberName(tx.paid_by)}
                              {' paid '}
                              {isRecipient ? 'You' : getMemberName(tx.paid_to)}
                            </Text>
                            <Text className="text-slate-400 text-[10px] font-medium mt-0.5">{dateString}</Text>
                          </View>
                        </View>
                        <Text className="text-slate-700 text-xs font-black">₹{tx.amount.toLocaleString('en-IN')}</Text>
                      </View>
                    </Card>
                  );
                }
              })
            )}
            <View className="h-24" />
          </ScrollView>

          {/* Bottom Floating Action Buttons */}
          <View className="absolute bottom-6 left-5 right-5 flex-row justify-between">
            {group?.is_archived ? (
              <Button
                title="Unarchive Group to Add Expenses"
                onPress={handleArchiveToggle}
                variant="primary"
                className="w-full shadow-md shadow-primary-500/25"
              />
            ) : (
              <>
                {!isPersonalGroup && (
                  <Button
                    title="Settle Balance"
                    onPress={() => {
                      setSettlePaidBy(members[0]?.id || '');
                      setSettlePaidTo(members[1]?.id || '');
                      setSettleAmount('');
                      setSettleError('');
                      setSettleModalVisible(true);
                    }}
                    variant="secondary"
                    className="w-[48%] shadow-sm"
                  />
                )}
                <Button
                  title="Add Expense"
                  onPress={() => {
                    setExpenseError('');
                    setAmount('');
                    setTitle('');
                    setNotes('');
                    setExpenseModalVisible(true);
                  }}
                  variant="primary"
                  className={isPersonalGroup ? "w-full shadow-md shadow-primary-500/25" : "w-[48%] shadow-md shadow-primary-500/25"}
                />
              </>
            )}
          </View>
        </View>
      )}

      {/* ADD EXPENSE MODAL */}
      <Modal
        visible={expenseModalVisible}
        onClose={() => setExpenseModalVisible(false)}
        title="Add Expense"
      >
        <AmountInput
          value={amount}
          onChangeText={setAmount}
          label="Amount"
          error={expenseError && !amount ? expenseError : undefined}
        />

        <Input
          label="For what description?"
          value={title}
          onChangeText={setTitle}
          placeholder="e.g. Dinner, Rent, Grocery"
          className="bg-slate-50 border border-slate-200"
        />

        {/* Categories selector */}
        <CategorySelector
          label="Category"
          categories={categories}
          selectedId={selectedCategoryId}
          onSelect={setSelectedCategoryId}
          onAddCustomPress={() => setCustomCatModalVisible(true)}
        />

        {/* Paid By member selector */}
        <Text className="text-slate-600 text-xs font-semibold mb-2 uppercase tracking-wider">Paid By</Text>
        <View className="flex-row flex-wrap mb-4">
          {members.map((m) => {
            const isSelected = m.id === paidById;
            return (
              <TouchableOpacity
                key={m.id}
                onPress={() => setPaidById(m.id)}
                className={`flex-row items-center rounded-2xl px-4 py-2.5 mr-2 mb-2 ${
                  isSelected ? 'bg-primary-100 border border-primary-500' : 'bg-slate-100 border border-transparent'
                }`}
              >
                <Text className="text-xs font-bold text-slate-700">{m.id === user?.id ? 'You' : m.name}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Date picker */}
        <DatePicker
          label="Date"
          value={expenseDate}
          onChange={setExpenseDate}
        />

        {/* Splits Selector */}
        {!group?.name.toLowerCase().includes('personal') && (
          <View className="mb-4">
            <Text className="text-slate-600 text-xs font-semibold mb-2.5 uppercase tracking-wider">Split Options</Text>
            
            <View className="flex-row mb-4">
              <TouchableOpacity
                onPress={() => {
                  setSplitType('equal');
                  setExpenseError('');
                }}
                className={`flex-1 items-center py-2.5 rounded-l-2xl border ${
                  splitType === 'equal' ? 'bg-primary-50 border-primary-500 z-10' : 'bg-white border-slate-200'
                }`}
              >
                <Text className={`text-xs font-bold ${splitType === 'equal' ? 'text-primary-600' : 'text-slate-500'}`}>Equal</Text>
              </TouchableOpacity>
              
              <TouchableOpacity
                onPress={() => {
                  setSplitType('custom');
                  // Initialize custom splits with equal distributions if empty
                  const initialSplits: Record<string, string> = {};
                  const count = selectedSplitMembers.length || 1;
                  const amtPerUser = (Number(amount) || 0) / count;
                  selectedSplitMembers.forEach((id) => {
                    initialSplits[id] = amtPerUser.toFixed(2);
                  });
                  setCustomSplits(initialSplits);
                  setExpenseError('');
                }}
                className={`flex-1 items-center py-2.5 rounded-r-2xl border-y border-r ${
                  splitType === 'custom' ? 'bg-primary-50 border-primary-500 z-10' : 'bg-white border-slate-200'
                }`}
              >
                <Text className={`text-xs font-bold ${splitType === 'custom' ? 'text-primary-600' : 'text-slate-500'}`}>Custom</Text>
              </TouchableOpacity>
            </View>

            {/* Split participants checklist */}
            <Text className="text-slate-400 text-[10px] font-bold uppercase tracking-wider mb-2">Split amongst members:</Text>
            {members.map((m) => {
              const isChecked = selectedSplitMembers.includes(m.id);
              return (
                <View key={m.id} className="flex-row justify-between items-center py-2 border-b border-slate-100 last:border-0">
                  <TouchableOpacity
                    onPress={() => {
                      if (isChecked) {
                        setSelectedSplitMembers(prev => prev.filter(id => id !== m.id));
                      } else {
                        setSelectedSplitMembers(prev => [...prev, m.id]);
                      }
                    }}
                    activeOpacity={0.7}
                    className="flex-row items-center flex-grow"
                  >
                    <View className={`w-4 h-4 rounded border items-center justify-center mr-3 ${isChecked ? 'bg-primary-500 border-primary-500' : 'border-slate-300'}`}>
                      {isChecked && <Text className="text-white text-[8px]">✓</Text>}
                    </View>
                    <Text className="text-slate-700 text-xs font-semibold">{m.id === user?.id ? 'You' : m.name}</Text>
                  </TouchableOpacity>

                  {splitType === 'custom' && isChecked && (
                    <View className="flex-row items-center">
                      <Text className="text-slate-400 text-xs font-bold mr-1.5">₹</Text>
                      <Input
                        value={customSplits[m.id] || ''}
                        onChangeText={(text) => {
                          setCustomSplits(prev => ({ ...prev, [m.id]: text }));
                          if (expenseError) setExpenseError('');
                        }}
                        keyboardType="decimal-pad"
                        placeholder="0"
                        containerClassName="w-20 mb-0"
                        className="py-1 px-2.5 text-center text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 font-bold"
                      />
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        )}

        <Input
          label="Notes (Optional)"
          value={notes}
          onChangeText={setNotes}
          placeholder="Add extra information"
          className="bg-slate-50 border border-slate-200"
        />

        {expenseError !== '' && (
          <Text className="text-brand-rose text-xs mb-4 font-bold text-center">
            {expenseError}
          </Text>
        )}

        <Button
          title={savingExpense ? 'Saving…' : 'Save Expense'}
          onPress={handleAddExpense}
          disabled={savingExpense}
          variant="primary"
        />
      </Modal>

      {/* CUSTOM CATEGORY ADD MODAL */}
      <Modal
        visible={customCatModalVisible}
        onClose={() => setCustomCatModalVisible(false)}
        title="Custom Category"
      >
        <Input
          label="Category Name"
          value={newCatName}
          onChangeText={setNewCatName}
          placeholder="e.g. Subscriptions, Pet"
          className="bg-slate-50 border border-slate-200"
        />
        <Input
          label="Emoji Icon"
          value={newCatEmoji}
          onChangeText={setNewCatEmoji}
          placeholder="e.g. 🐶, 🎮"
          maxLength={2}
          className="bg-slate-50 border border-slate-200 text-center text-2xl"
        />
        <Button
          title="Add Category"
          onPress={handleAddCustomCategory}
          disabled={!newCatName.trim()}
          variant="primary"
        />
      </Modal>

      {/* SETTLE MODAL */}
      <Modal
        visible={settleModalVisible}
        onClose={() => setSettleModalVisible(false)}
        title="Record Settlement"
      >
        {settleError !== '' && (
          <Text className="text-brand-rose text-xs mb-3 font-bold text-center">
            {settleError}
          </Text>
        )}

        <AmountInput
          value={settleAmount}
          onChangeText={setSettleAmount}
          label="Settled Amount"
          error={settleError && !settleAmount ? settleError : undefined}
        />

        {/* Sender select */}
        <Text className="text-slate-600 text-xs font-semibold mb-2 uppercase tracking-wider">Paid By (Who sent money)</Text>
        <View className="flex-row flex-wrap mb-4">
          {members.map((m) => {
            const isSelected = m.id === settlePaidBy;
            return (
              <TouchableOpacity
                key={`sender-${m.id}`}
                onPress={() => setSettlePaidBy(m.id)}
                className={`flex-row items-center rounded-2xl px-4 py-2.5 mr-2 mb-2 ${
                  isSelected ? 'bg-rose-100 border border-brand-rose' : 'bg-slate-100 border border-transparent'
                }`}
              >
                <Text className="text-xs font-bold text-slate-700">{m.id === user?.id ? 'You' : m.name}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Recipient select */}
        <Text className="text-slate-600 text-xs font-semibold mb-2 uppercase tracking-wider">Paid To (Who received money)</Text>
        <View className="flex-row flex-wrap mb-4">
          {members.map((m) => {
            const isSelected = m.id === settlePaidTo;
            return (
              <TouchableOpacity
                key={`recipient-${m.id}`}
                onPress={() => setSettlePaidTo(m.id)}
                className={`flex-row items-center rounded-2xl px-4 py-2.5 mr-2 mb-2 ${
                  isSelected ? 'bg-emerald-100 border border-brand-emerald' : 'bg-slate-100 border border-transparent'
                }`}
              >
                <Text className="text-xs font-bold text-slate-700">{m.id === user?.id ? 'You' : m.name}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <DatePicker
          label="Date"
          value={settleDate}
          onChange={setSettleDate}
        />

        <Button
          title={savingSettlement ? 'Saving…' : 'Save Settlement'}
          onPress={handleAddSettlement}
          disabled={savingSettlement}
          variant="primary"
        />
      </Modal>
    </SafeAreaView>
  );
};
