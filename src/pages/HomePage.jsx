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
} from '../lib/transactions.js';
import {
  DAILY_ANALYTICS,
  MONTHLY_ANALYTICS,
  analyticsConverter,
} from '../lib/money.js';
import { useAppData } from '../context/appData.js';

const formatINR = (value) =>
  value.toLocaleString('en-IN', { style: 'currency', currency: 'INR' });

export const HomePage = ({ onNavigate, onEditTxn }) => {
  const {
    user,
    recentTransactions: transactions,
    accounts,
    showError,
  } = useAppData();
  const [period, setPeriod] = useState('monthly'); // 'daily' | 'weekly' | 'monthly'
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
    .filter((tx) => !tx.category.includes('Adjustment'))
    .slice(0, 5);

  const accountTypeIcons = {
    Bank: 'account_balance',
    'Credit Card': 'credit_card',
    Wallet: 'account_balance_wallet',
    Splitwise: 'receipt_long',
  };

  const periods = [
    ['daily', 'Today'],
    ['weekly', 'This week'],
    ['monthly', 'This month'],
  ];
  const { income, expense } = summaryData[period];
  const myNetWorth = netWorth(accounts || []);
  const today = new Date().toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: APP_TIME_ZONE,
  });

  return (
    <div className="page active px-4 pb-4 text-on-surface min-h-screen">
      <header className="pt-6 pb-4">
        <p className="text-label-lg text-on-surface-variant">{today}</p>
        <h1 className="text-headline-sm truncate">Hello, {userName}</h1>
      </header>

      {/* Hero: your money, then income and spending for the chosen period */}
      <section className="rounded-m3-xl bg-primary-container text-on-primary-container p-5 mb-6">
        <p className="text-label-lg opacity-80">Net worth (your share)</p>
        <p
          className={`text-display-sm tabular-nums mt-1 ${myNetWorth < 0 ? 'text-error' : ''}`}
        >
          {formatINR(myNetWorth)}
        </p>

        <div
          role="tablist"
          aria-label="Summary period"
          className="flex gap-2 mt-5 mb-3"
        >
          {periods.map(([key, label]) => (
            <button
              key={key}
              role="tab"
              aria-selected={period === key}
              onClick={() => setPeriod(key)}
              className={`h-8 px-3 rounded-m3-sm text-label-lg border transition-colors ${
                period === key
                  ? 'bg-on-primary-container text-primary-container border-transparent'
                  : 'border-on-primary-container/40 hover:bg-on-primary-container/10'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-3">
          {[
            ['Income', income, 'south_west'],
            ['Spending', expense, 'north_east'],
          ].map(([label, value, icon]) => (
            <div
              key={label}
              className="rounded-m3-lg bg-surface-container-lowest text-on-surface p-3"
            >
              <div className="flex items-center gap-1 text-label-md text-on-surface-variant">
                <span
                  className={`material-symbols-outlined text-[18px] ${
                    label === 'Income'
                      ? 'text-green-700 dark:text-green-400'
                      : 'text-error'
                  }`}
                >
                  {icon}
                </span>
                {label}
              </div>
              <p className="text-title-lg tabular-nums mt-1 truncate">
                {formatINR(value)}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Balances, grouped by account type */}
      <section className="mb-6">
        <h2 className="text-title-md mb-2 px-1">Balances</h2>
        <div className="rounded-m3-lg bg-surface-container-low overflow-hidden divide-y divide-outline-variant/60">
          {Object.entries(accountBalances).map(([type, group]) => {
            const expanded = !!expandedBalances[type];
            return (
              <div key={type}>
                <button
                  type="button"
                  aria-expanded={expanded}
                  className="w-full flex items-center gap-4 px-4 py-3 text-left active:bg-surface-container"
                  onClick={() =>
                    setExpandedBalances((prev) => ({
                      ...prev,
                      [type]: !prev[type],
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
                accounts={accounts}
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
  );
};
