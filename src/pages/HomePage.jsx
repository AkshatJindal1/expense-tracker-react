import React, { useState, useMemo, useEffect } from 'react';
import { TransactionCard } from '../components/TransactionCard';
import {
  collection,
  query,
  orderBy,
  limit,
  where,
  getDocs,
} from 'firebase/firestore';
import { db } from '../firebase.js';
import {
  APP_TIME_ZONE,
  getAnalyticsIds,
  isJointAccount,
  myShareOfBalance,
  netWorth,
  spendingAgainstAvailable,
} from '../lib/transactions.js';
import {
  DAILY_ANALYTICS,
  MONTHLY_ANALYTICS,
  analyticsConverter,
} from '../lib/money.js';
import { useAppData } from '../context/appData.js';
import { useIsWide } from '../hooks/useIsWide.js';

const formatINR = (value) =>
  value.toLocaleString('en-IN', { style: 'currency', currency: 'INR' });

// Whole rupees, for the summary card's headline figures.
const formatRupees = (value) =>
  value.toLocaleString('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  });

export const HomePage = ({ onNavigate, onEditTxn, onAdd }) => {
  // Wide screens: two columns, balances open, more recent transactions.
  const isWide = useIsWide();
  const {
    user,
    recentTransactions: transactions,
    accounts,
    allAccounts,
    categoriesById,
    pending,
    showError,
  } = useAppData();
  const [expandedBalances, setExpandedBalances] = useState({}); // e.g., { 'Bank': true }
  const [summaryData, setSummaryData] = useState({
    daily: { income: 0, expense: 0 },
    weekly: { income: 0, expense: 0 },
    monthly: { income: 0, expense: 0 },
  });

  const userName = user?.displayName || user?.email?.split('@')[0] || 'There';

  useEffect(() => {
    const fetchSummaries = async () => {
      if (!user) return;
      try {
        const now = new Date();
        // Same calendar (APP_TIME_ZONE) as the analytics documents.
        const { monthId, dayId: todayId } = getAnalyticsIds(now);

        // Fetch monthly summary
        const monthlyAnalyticsRef = collection(
          db,
          'analytics',
          user.uid,
          MONTHLY_ANALYTICS
        ).withConverter(analyticsConverter);
        const monthlyQuery = query(
          monthlyAnalyticsRef,
          where('__name__', '==', monthId)
        );
        const monthlySnap = await getDocs(monthlyQuery);
        const monthlyDoc = monthlySnap.docs[0]?.data() || {
          totalIncome: 0,
          totalExpense: 0,
        };

        // Fetch last 7 daily summaries for weekly calculation
        const dailyAnalyticsRef = collection(
          db,
          'analytics',
          user.uid,
          DAILY_ANALYTICS
        ).withConverter(analyticsConverter);
        const dailyQuery = query(
          dailyAnalyticsRef,
          orderBy('__name__', 'desc'),
          limit(7)
        );
        const dailySnap = await getDocs(dailyQuery);

        let weeklyIncome = 0;
        let weeklyExpense = 0;
        let dailyIncome = 0;
        let dailyExpense = 0;

        dailySnap.docs.forEach((doc) => {
          const data = doc.data();
          // Check if doc ID is within the last 7 days from today
          const docDate = new Date(doc.id);
          const diffTime = Math.abs(now - docDate);
          const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

          if (diffDays <= 7) {
            weeklyIncome += data.totalIncome || 0;
            weeklyExpense += data.totalExpense || 0;
          }

          if (doc.id === todayId) {
            dailyIncome = data.totalIncome || 0;
            dailyExpense = data.totalExpense || 0;
          }
        });

        setSummaryData({
          daily: { income: dailyIncome, expense: dailyExpense },
          weekly: { income: weeklyIncome, expense: weeklyExpense },
          monthly: {
            income: monthlyDoc.totalIncome || 0,
            expense: monthlyDoc.totalExpense || 0,
          },
        });
      } catch (error) {
        console.error('Error fetching summaries:', error);
        showError('Failed to load summaries. Please try refreshing the page.');
      }
    };

    fetchSummaries();
  }, [user, transactions, showError]);

  const accountBalances = useMemo(() => {
    if (!accounts || accounts.length === 0) return {};

    const grouped = {};
    accounts.forEach((acc) => {
      if (!grouped[acc.type]) {
        grouped[acc.type] = {
          total: 0,
          myTotal: 0,
          hasJoint: false,
          accounts: [],
        };
      }
      // Show real balances; for joint accounts also your share, in brackets.
      const balance = acc.balance || 0;
      const myBalance = myShareOfBalance(acc);
      const isJoint = isJointAccount(acc);
      const group = grouped[acc.type];
      group.total += balance;
      group.myTotal += myBalance;
      group.hasJoint ||= isJoint;
      group.accounts.push({ name: acc.name, balance, myBalance, isJoint });
    });

    return grouped;
  }, [accounts]);

  const recentTransactions = transactions
    .filter((tx) => !categoriesById[tx.categoryId]?.adjustment)
    .slice(0, isWide ? 8 : 5);

  const accountTypeIcons = {
    Bank: 'account_balance',
    'Credit Card': 'credit_card',
    Wallet: 'account_balance_wallet',
    Splitwise: 'receipt_long',
  };

  const myNetWorth = netWorth(accounts || []);
  const spentThisMonth = summaryData.monthly.expense;
  const budget = spendingAgainstAvailable(myNetWorth, spentThisMonth);
  // Over 100%: the available part fills, the overspend is hatched.
  const fillPercent = budget.over
    ? spentThisMonth > 0
      ? (Math.max(budget.available, 0) / spentThisMonth) * 100
      : 0
    : budget.ratio * 100;
  const today = new Date().toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: APP_TIME_ZONE,
  });

  return (
    <div className="page active px-4 pb-4 text-on-surface min-h-screen lg:px-10 lg:pt-4 lg:max-w-6xl lg:mx-auto">
      <header className="pt-6 pb-4 flex items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-label-lg text-on-surface-variant">{today}</p>
          <h1 className="text-headline-sm truncate">Hello, {userName}</h1>
        </div>
        <div className="hidden lg:flex gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('/adjustment')}
            className="h-10 px-5 rounded-full border border-outline text-label-lg text-primary hover:bg-primary/10 flex items-center gap-2"
          >
            <span className="material-symbols-outlined text-[18px]">tune</span>
            Adjust balance
          </button>
          <button
            type="button"
            onClick={onAdd}
            className="h-10 px-5 rounded-full bg-primary text-on-primary text-label-lg hover:shadow-m3-1 flex items-center gap-2"
          >
            <span className="material-symbols-outlined text-[18px]">add</span>
            Add transaction
          </button>
        </div>
      </header>
      {pending.length > 0 && (
        <button
          type="button"
          onClick={() => onNavigate('/inbox')}
          className="w-full mb-4 flex items-center gap-4 rounded-m3-lg bg-secondary-container text-on-secondary-container px-4 py-3 text-left"
        >
          <span className="material-symbols-outlined">inbox</span>
          <span className="flex-grow text-body-lg">
            {pending.length === 1
              ? '1 imported email to review'
              : `${pending.length} imported emails to review`}
          </span>
          <span className="material-symbols-outlined">chevron_right</span>
        </button>
      )}

      <div className="lg:grid lg:grid-cols-2 lg:gap-6 lg:items-start">
        <div>
          {/* Summary: net worth, recent spending, and the month against what's available */}
          <section className="rounded-m3-xl bg-secondary-container text-on-secondary-container p-5 mb-6">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-label-lg opacity-80">
                  Net worth (your share)
                </p>
                <p
                  className={`text-title-lg tabular-nums mt-1 ${myNetWorth < 0 ? 'text-error' : ''}`}
                >
                  {formatRupees(myNetWorth)}
                </p>
              </div>
              <span className="material-symbols-outlined opacity-70">
                account_balance_wallet
              </span>
            </div>

            <div className="mt-3 pt-3 border-t border-on-secondary-container/20 grid grid-cols-2 text-center">
              {[
                ['Spent today', summaryData.daily.expense],
                ['Spent this week', summaryData.weekly.expense],
              ].map(([label, value]) => (
                <div key={label}>
                  <p className="text-label-md opacity-70">{label}</p>
                  <p className="text-title-md tabular-nums">
                    {formatRupees(value)}
                  </p>
                </div>
              ))}
            </div>

            <div className="mt-3 pt-3 border-t border-on-secondary-container/20">
              <div className="flex justify-between items-baseline">
                <p className="text-title-sm">Spent this month</p>
                <p
                  className={`text-title-md tabular-nums ${budget.over ? 'text-error' : ''}`}
                >
                  {formatRupees(spentThisMonth)}
                </p>
              </div>
              <div
                role="progressbar"
                aria-label="Spent this month of money available"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.min(100, Math.round(budget.ratio * 100))}
                className="mt-2 h-2.5 rounded-full bg-on-secondary-container/15 overflow-hidden flex"
              >
                <div
                  className={`h-full ${budget.warn ? 'bg-error' : 'bg-primary'} ${budget.over ? '' : 'rounded-full'}`}
                  style={{ width: `${fillPercent}%` }}
                />
                {budget.over && (
                  <div
                    className="h-full flex-grow bg-error/40"
                    style={{
                      backgroundImage:
                        'repeating-linear-gradient(45deg, transparent 0 4px, rgb(var(--md-error)) 4px 6px)',
                    }}
                  />
                )}
              </div>
              <p
                className={`mt-1 text-body-sm ${budget.over ? 'text-error' : 'opacity-80'}`}
              >
                {budget.over
                  ? `${formatRupees(budget.overBy)} more than available (${formatRupees(Math.max(budget.available, 0))}) · paid on credit`
                  : `${Math.round(budget.ratio * 100)}% of ${formatRupees(budget.available)} available`}
              </p>
            </div>

            <div className="mt-3 pt-3 border-t border-on-secondary-container/20 flex justify-between items-baseline">
              <span className="text-body-md opacity-70 flex items-center gap-1">
                <span className="material-symbols-outlined text-[18px] text-green-700 dark:text-green-400">
                  south_west
                </span>
                Income this month
              </span>
              <span className="text-title-lg tabular-nums">
                {formatRupees(summaryData.monthly.income)}
              </span>
            </div>
          </section>

          {/* Balances, grouped by account type */}
          <section className="mb-6 lg:mb-0">
            <h2 className="text-title-md mb-2 px-1">Balances</h2>
            <div className="rounded-m3-lg bg-surface-container-low overflow-hidden divide-y divide-outline-variant/60">
              {Object.entries(accountBalances).map(([type, group]) => {
                const expanded = expandedBalances[type] ?? isWide;
                return (
                  <div key={type}>
                    <button
                      type="button"
                      aria-expanded={expanded}
                      className="w-full flex items-center gap-4 px-4 py-3 text-left active:bg-surface-container"
                      onClick={() =>
                        setExpandedBalances((prev) => ({
                          ...prev,
                          [type]: !(prev[type] ?? isWide),
                        }))
                      }
                    >
                      <span className="w-10 h-10 shrink-0 rounded-full bg-secondary-container text-on-secondary-container flex items-center justify-center">
                        <span className="material-symbols-outlined text-[20px]">
                          {accountTypeIcons[type] || 'credit_score'}
                        </span>
                      </span>
                      <span className="flex-grow min-w-0">
                        <span className="block text-body-lg">{type}</span>
                        <span className="block text-body-sm text-on-surface-variant">
                          {group.accounts.length}{' '}
                          {group.accounts.length === 1 ? 'account' : 'accounts'}
                        </span>
                      </span>
                      <span className="text-right shrink-0">
                        <span
                          className={`block text-title-md tabular-nums ${group.total < 0 ? 'text-error' : ''}`}
                        >
                          {formatINR(group.total)}
                        </span>
                        {group.hasJoint && (
                          <span className="block text-label-sm text-on-surface-variant">
                            {formatINR(group.myTotal)} yours
                          </span>
                        )}
                      </span>
                      <span
                        className={`material-symbols-outlined text-on-surface-variant transition-transform ${expanded ? 'rotate-180' : ''}`}
                      >
                        expand_more
                      </span>
                    </button>
                    {expanded && (
                      <div className="pb-2">
                        {group.accounts.map((acc) => (
                          <div
                            key={acc.name}
                            className="flex justify-between items-baseline gap-3 py-2 pl-[72px] pr-14"
                          >
                            <span className="text-body-md text-on-surface-variant truncate">
                              {acc.name}
                            </span>
                            <span className="text-right shrink-0">
                              <span
                                className={`block text-body-md tabular-nums ${acc.balance < 0 ? 'text-error' : ''}`}
                              >
                                {formatINR(acc.balance)}
                              </span>
                              {acc.isJoint && (
                                <span className="block text-label-sm text-on-surface-variant">
                                  {formatINR(acc.myBalance)} yours
                                </span>
                              )}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        {/* Recent transactions */}
        <section>
          <div className="flex justify-between items-center mb-2 px-1">
            <h2 className="text-title-md">Recent transactions</h2>
            <button
              onClick={() => onNavigate('transactions')}
              className="h-10 px-3 -mr-3 rounded-full text-label-lg text-primary hover:bg-primary/10"
            >
              See all
            </button>
          </div>
          <div className="space-y-2">
            {recentTransactions.length > 0 ? (
              recentTransactions.map((tx) => (
                <TransactionCard
                  key={tx.id}
                  transaction={tx}
                  onClick={onEditTxn}
                  accounts={allAccounts}
                />
              ))
            ) : (
              <div className="rounded-m3-lg bg-surface-container-low py-8 text-center text-on-surface-variant">
                <span className="material-symbols-outlined text-[32px]">
                  receipt_long
                </span>
                <p className="text-body-md mt-1">No transactions yet</p>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
