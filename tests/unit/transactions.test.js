import { describe, expect, it } from 'vitest';
import {
  PARTNER,
  buildAdjustmentTransaction,
  computeInvolvedAccounts,
  computeMyShare,
  computeSplitwiseAmount,
  computeTransactionEffects,
  describeTransactionExtras,
  netWorth,
  formatDayHeading,
  monthStats,
  parseSharePercent,
  dayRangeBounds,
  spendingAgainstAvailable,
  getAnalyticsIds,
  isJointAccount,
  myShareOfBalance,
  roundMoney,
  toJsDate,
} from '../../src/lib/transactions.js';
import { prepareTransaction } from '../../src/lib/transactionStore.js';

// Accounts as stored. Effects only use id, name, type and myShare.
const accounts = [
  { id: 'bank', name: 'HDFC', type: 'Bank', balancePaise: 100000 },
  { id: 'card', name: 'Amex', type: 'Credit Card', balancePaise: 0 },
  { id: 'sw', name: 'Splitwise', type: 'Splitwise', balancePaise: 0 },
  { id: 'joint', name: 'Joint', type: 'Bank', balancePaise: 0, myShare: 0.5 },
];

// 09:30 on 5 Jan 2026 in India (UTC+5:30).
const date = new Date('2026-01-05T04:00:00Z');

/** A stored transaction: paise and account ids, as prepareTransaction makes. */
const stored = (fields) => ({ date, category: 'Food', ...fields });

describe('toJsDate', () => {
  it('returns JS Dates unchanged', () => {
    expect(toJsDate(date)).toBe(date);
  });

  it('converts Firestore Timestamp-like values', () => {
    expect(toJsDate({ toDate: () => date })).toBe(date);
  });
});

describe('getAnalyticsIds', () => {
  it('zero-pads month and day', () => {
    expect(getAnalyticsIds(date)).toEqual({
      monthId: '2026-01',
      dayId: '2026-01-05',
    });
  });

  it('uses India time whatever the device zone: 23:59 IST stays on its day', () => {
    // 2026-12-31 23:59 IST is 18:29 UTC.
    expect(getAnalyticsIds(new Date('2026-12-31T18:29:00Z'))).toEqual({
      monthId: '2026-12',
      dayId: '2026-12-31',
    });
  });

  it('moves to the next day at midnight IST, even though UTC is still the day before', () => {
    // 2027-01-01 00:01 IST is 18:31 UTC on 31 Dec.
    expect(getAnalyticsIds(new Date('2026-12-31T18:31:00Z'))).toEqual({
      monthId: '2027-01',
      dayId: '2027-01-01',
    });
  });

  it('accepts Firestore Timestamps', () => {
    expect(getAnalyticsIds({ toDate: () => date }).dayId).toBe('2026-01-05');
  });
});

describe('computeInvolvedAccounts', () => {
  it('uses the source for an Expense', () => {
    expect(
      computeInvolvedAccounts({ type: 'Expense', source: 'HDFC' })
    ).toEqual(['HDFC']);
  });

  it('uses the destination for Income', () => {
    expect(
      computeInvolvedAccounts({ type: 'Income', destination: 'HDFC' })
    ).toEqual(['HDFC']);
  });

  it('uses both sides of a Transfer', () => {
    expect(
      computeInvolvedAccounts({
        type: 'Transfer',
        source: 'HDFC',
        destination: 'Amex',
      })
    ).toEqual(['HDFC', 'Amex']);
  });

  it('adds the Splitwise account when part of an expense is split', () => {
    expect(
      computeInvolvedAccounts({
        type: 'Expense',
        source: 'HDFC',
        splitAmountPaise: 4000,
      })
    ).toEqual(['HDFC', 'Splitwise']);
  });

  it("uses the Splitwise account's actual name", () => {
    expect(
      computeInvolvedAccounts(
        { type: 'Expense', source: 'HDFC', splitAmountPaise: 4000 },
        'SW Friends'
      )
    ).toEqual(['HDFC', 'SW Friends']);
  });

  it('adds Splitwise when a joint-account funding moves the Splitwise balance', () => {
    expect(
      computeInvolvedAccounts({
        type: 'Transfer',
        source: null,
        destination: 'Joint',
        splitwiseAmountPaise: -300000,
      })
    ).toEqual(['Joint', 'Splitwise']);
  });

  it('does not add Splitwise twice', () => {
    expect(
      computeInvolvedAccounts({
        type: 'Expense',
        source: 'Splitwise',
        splitAmountPaise: 4000,
      })
    ).toEqual(['Splitwise']);
  });

  it('ignores the side a type does not use', () => {
    expect(
      computeInvolvedAccounts({
        type: 'Expense',
        source: 'HDFC',
        destination: 'Amex',
      })
    ).toEqual(['HDFC']);
  });
});

describe('computeTransactionEffects', () => {
  it('debits the source of an Expense and records it in analytics', () => {
    const effects = computeTransactionEffects(
      stored({ type: 'Expense', amountPaise: 10000, sourceId: 'bank' }),
      1,
      accounts
    );
    expect(effects).toEqual({
      balanceDeltas: [{ accountId: 'bank', delta: -10000 }],
      analytics: {
        totalExpense: 10000,
        numExpenseTransactions: 1,
        expenseCategoryTotals: { Food: 10000 },
      },
      monthId: '2026-01',
      dayId: '2026-01-05',
    });
  });

  it('finds accounts by id, not by the name saved on the transaction', () => {
    const effects = computeTransactionEffects(
      stored({
        type: 'Expense',
        amountPaise: 10000,
        source: 'Old name',
        sourceId: 'bank',
      }),
      1,
      accounts
    );
    expect(effects.balanceDeltas).toEqual([
      { accountId: 'bank', delta: -10000 },
    ]);
  });

  it('falls back to the name for documents saved before ids existed', () => {
    const effects = computeTransactionEffects(
      stored({ type: 'Expense', amountPaise: 10000, source: 'HDFC' }),
      1,
      accounts
    );
    expect(effects.balanceDeltas).toEqual([
      { accountId: 'bank', delta: -10000 },
    ]);
  });

  it('does not fall back to the name when the id is set but the account is gone', () => {
    const effects = computeTransactionEffects(
      stored({
        type: 'Expense',
        amountPaise: 10000,
        source: 'HDFC',
        sourceId: 'deleted',
      }),
      1,
      accounts
    );
    expect(effects.balanceDeltas).toEqual([]);
  });

  it('credits Splitwise with the split and counts only your share as spending', () => {
    const effects = computeTransactionEffects(
      stored({
        type: 'Expense',
        amountPaise: 10000,
        splitAmountPaise: 6000,
        sourceId: 'bank',
      }),
      1,
      accounts
    );
    expect(effects.balanceDeltas).toEqual([
      { accountId: 'bank', delta: -10000 },
      { accountId: 'sw', delta: 6000 },
    ]);
    expect(effects.analytics.totalExpense).toBe(4000);
    expect(effects.analytics.expenseCategoryTotals).toEqual({ Food: 4000 });
  });

  it('credits the destination of Income', () => {
    const effects = computeTransactionEffects(
      stored({
        type: 'Income',
        amountPaise: 500000,
        category: 'Salary',
        destinationId: 'bank',
      }),
      1,
      accounts
    );
    expect(effects.balanceDeltas).toEqual([
      { accountId: 'bank', delta: 500000 },
    ]);
    expect(effects.analytics).toEqual({
      totalIncome: 500000,
      numIncomeTransactions: 1,
      incomeCategoryTotals: { Salary: 500000 },
    });
  });

  it('moves money between accounts on a Transfer without touching income or expense totals', () => {
    const effects = computeTransactionEffects(
      stored({
        type: 'Transfer',
        amountPaise: 30000,
        category: 'Card bill',
        sourceId: 'bank',
        destinationId: 'card',
      }),
      1,
      accounts
    );
    expect(effects.balanceDeltas).toEqual([
      { accountId: 'bank', delta: -30000 },
      { accountId: 'card', delta: 30000 },
    ]);
    expect(effects.analytics).toEqual({
      numTransferTransactions: 1,
      transferCategoryTotals: { 'Card bill': 30000 },
    });
  });

  it.each([
    {
      type: 'Expense',
      amountPaise: 10000,
      splitAmountPaise: 3000,
      sourceId: 'bank',
    },
    { type: 'Income', amountPaise: 5000, destinationId: 'joint', myShare: 0.5 },
    {
      type: 'Transfer',
      amountPaise: 7000,
      sourceId: 'bank',
      destinationId: 'joint',
      splitwiseAmountPaise: 3500,
    },
  ])('reverting a $type negates every effect of applying it', (tx) => {
    const applied = computeTransactionEffects(stored(tx), 1, accounts);
    const reverted = computeTransactionEffects(stored(tx), -1, accounts);
    const negate = (value) =>
      typeof value === 'number'
        ? -value
        : Object.fromEntries(
            Object.entries(value).map(([k, v]) => [k, negate(v)])
          );
    expect(reverted.balanceDeltas).toEqual(
      applied.balanceDeltas.map((d) => ({ ...d, delta: -d.delta }))
    );
    expect(reverted.analytics).toEqual(negate(applied.analytics));
  });

  it('skips the Splitwise credit when there is no Splitwise account', () => {
    const effects = computeTransactionEffects(
      stored({
        type: 'Expense',
        amountPaise: 10000,
        splitAmountPaise: 5000,
        sourceId: 'bank',
      }),
      1,
      accounts.filter((a) => a.type !== 'Splitwise')
    );
    expect(effects.balanceDeltas).toEqual([
      { accountId: 'bank', delta: -10000 },
    ]);
    expect(effects.analytics.totalExpense).toBe(5000);
  });

  it('treats missing amounts as zero', () => {
    const effects = computeTransactionEffects(
      stored({ type: 'Income', destinationId: 'bank' }),
      1,
      accounts
    );
    expect(effects.balanceDeltas).toEqual([{ accountId: 'bank', delta: 0 }]);
  });

  it('returns no analytics for an unknown type', () => {
    const effects = computeTransactionEffects(
      stored({ type: 'Other', amountPaise: 1000 }),
      1,
      accounts
    );
    expect(effects.analytics).toBeNull();
    expect(effects.balanceDeltas).toEqual([]);
  });

  it('keeps analytics in whole paise when a share splits an odd amount', () => {
    const effects = computeTransactionEffects(
      stored({
        type: 'Expense',
        amountPaise: 10001,
        sourceId: 'joint',
        myShare: 0.5,
      }),
      1,
      accounts
    );
    expect(Number.isInteger(effects.analytics.totalExpense)).toBe(true);
  });
});

describe('computeTransactionEffects for joint accounts', () => {
  it('moves the joint balance by the full Expense but counts only your share', () => {
    const effects = computeTransactionEffects(
      stored({
        type: 'Expense',
        amountPaise: 200000,
        category: 'Groceries',
        sourceId: 'joint',
        myShare: 0.5,
      }),
      1,
      accounts
    );
    expect(effects.balanceDeltas).toEqual([
      { accountId: 'joint', delta: -200000 },
    ]);
    expect(effects.analytics).toEqual({
      totalExpense: 100000,
      numExpenseTransactions: 1,
      expenseCategoryTotals: { Groceries: 100000 },
    });
  });

  it('counts only your share of Income into a joint account', () => {
    const effects = computeTransactionEffects(
      stored({
        type: 'Income',
        amountPaise: 50000,
        category: 'Refund',
        destinationId: 'joint',
        myShare: 0.5,
      }),
      1,
      accounts
    );
    expect(effects.analytics.totalIncome).toBe(25000);
    expect(effects.analytics.incomeCategoryTotals).toEqual({ Refund: 25000 });
  });

  it('moves Splitwise on a funding Transfer, without income or expense', () => {
    const effects = computeTransactionEffects(
      stored({
        type: 'Transfer',
        amountPaise: 1000000,
        category: 'Joint funding',
        sourceId: 'bank',
        destinationId: 'joint',
        splitwiseAmountPaise: 500000,
      }),
      1,
      accounts
    );
    expect(effects.balanceDeltas).toEqual([
      { accountId: 'bank', delta: -1000000 },
      { accountId: 'joint', delta: 1000000 },
      { accountId: 'sw', delta: 500000 },
    ]);
    expect(effects.analytics).not.toHaveProperty('totalIncome');
    expect(effects.analytics).not.toHaveProperty('totalExpense');
  });

  it('credits only the joint account for a partner contribution', () => {
    const effects = computeTransactionEffects(
      stored({
        type: 'Transfer',
        amountPaise: 600000,
        sourceId: null,
        destinationId: 'joint',
        splitwiseAmountPaise: -300000,
      }),
      1,
      accounts
    );
    expect(effects.balanceDeltas).toEqual([
      { accountId: 'joint', delta: 600000 },
      { accountId: 'sw', delta: -300000 },
    ]);
  });

  it('applies myShare after the Splitwise split', () => {
    const effects = computeTransactionEffects(
      stored({
        type: 'Expense',
        amountPaise: 100000,
        splitAmountPaise: 20000,
        sourceId: 'joint',
        myShare: 0.5,
      }),
      1,
      accounts
    );
    expect(effects.analytics.totalExpense).toBe(40000);
  });
});

describe('isJointAccount and myShareOfBalance', () => {
  it('treats only accounts with myShare below 1 as joint', () => {
    expect(isJointAccount({ myShare: 0.5 })).toBe(true);
    expect(isJointAccount({ myShare: 1 })).toBe(false);
    expect(isJointAccount({})).toBe(false);
    expect(isJointAccount(undefined)).toBe(false);
  });

  it('gives your part of a joint balance and the full personal balance', () => {
    expect(myShareOfBalance({ balance: 14000, myShare: 0.5 })).toBe(7000);
    expect(myShareOfBalance({ balance: 900 })).toBe(900);
    expect(myShareOfBalance({ name: 'New' })).toBe(0);
  });

  it('rounds shares to paise', () => {
    expect(myShareOfBalance({ balance: 100, myShare: 1 / 3 })).toBe(33.33);
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
  });
});

describe('computeMyShare', () => {
  it('uses the source account for an Expense', () => {
    expect(computeMyShare({ type: 'Expense', source: 'Joint' }, accounts)).toBe(
      0.5
    );
  });

  it('uses the destination account for Income', () => {
    expect(
      computeMyShare({ type: 'Income', destination: 'Joint' }, accounts)
    ).toBe(0.5);
  });

  it('is undefined for personal accounts and for Transfers', () => {
    expect(
      computeMyShare({ type: 'Expense', source: 'HDFC' }, accounts)
    ).toBeUndefined();
    expect(
      computeMyShare(
        { type: 'Transfer', source: 'HDFC', destination: 'Joint' },
        accounts
      )
    ).toBeUndefined();
  });
});

describe('computeSplitwiseAmount', () => {
  const transfer = (source, destination, amount = 10000) => ({
    type: 'Transfer',
    amount,
    source,
    destination,
  });

  it.each([
    ['you fund the joint account', 'HDFC', 'Joint', 5000],
    ['your partner funds it', PARTNER, 'Joint', -5000],
    ['your partner funds it (stored as null)', null, 'Joint', -5000],
    ['you take money out', 'Joint', 'HDFC', -5000],
    ['your partner takes money out', 'Joint', PARTNER, 5000],
    ['money moves between personal accounts', 'HDFC', 'Amex', 0],
    ['money moves between joint accounts', 'Joint', 'Joint', 0],
    ['the partner side has no joint account', PARTNER, 'HDFC', 0],
  ])('when %s: %d', (_, source, destination, expected) => {
    expect(
      computeSplitwiseAmount(transfer(source, destination), accounts)
    ).toBe(expected);
  });

  it('uses the joint account share, not a fixed half', () => {
    const custom = [
      ...accounts,
      { id: 'j2', name: 'Trip', type: 'Bank', myShare: 0.25 },
    ];
    expect(computeSplitwiseAmount(transfer('HDFC', 'Trip', 1000), custom)).toBe(
      750
    );
    expect(
      computeSplitwiseAmount(transfer(PARTNER, 'Trip', 1000), custom)
    ).toBe(-250);
  });

  it('is 0 for Expense and Income', () => {
    expect(
      computeSplitwiseAmount(
        { type: 'Expense', amount: 100, source: 'Joint' },
        accounts
      )
    ).toBe(0);
    expect(
      computeSplitwiseAmount(
        { type: 'Income', amount: 100, destination: 'Joint' },
        accounts
      )
    ).toBe(0);
  });
});

describe('prepareTransaction', () => {
  it('stores paise, account ids, the partner as null and the Splitwise amount', () => {
    expect(
      prepareTransaction(
        {
          type: 'Transfer',
          amount: 6000,
          category: 'Partner contribution',
          source: PARTNER,
          destination: 'Joint',
          date,
          notes: '',
          splitAmount: 0,
        },
        accounts
      )
    ).toEqual({
      type: 'Transfer',
      category: 'Partner contribution',
      source: null,
      destination: 'Joint',
      sourceId: null,
      destinationId: 'joint',
      date,
      notes: '',
      amountPaise: 600000,
      splitAmountPaise: 0,
      splitwiseAmountPaise: -300000,
      involvedAccounts: ['Joint', 'Splitwise'],
    });
  });

  it('converts rupees with decimals to whole paise', () => {
    const tx = prepareTransaction(
      {
        type: 'Expense',
        amount: 320.5,
        splitAmount: 0.1 + 0.2,
        source: 'HDFC',
        date,
      },
      accounts
    );
    expect(tx.amountPaise).toBe(32050);
    expect(tx.splitAmountPaise).toBe(30);
  });

  it('copies myShare onto joint-account expenses', () => {
    const tx = prepareTransaction(
      { type: 'Expense', amount: 2000, source: 'Joint', date },
      accounts
    );
    expect(tx.myShare).toBe(0.5);
    expect(tx).not.toHaveProperty('splitwiseAmountPaise');
  });

  it('keeps only known fields, dropping stale ones from the form or an old document', () => {
    const tx = prepareTransaction(
      {
        type: 'Expense',
        amount: 2000,
        source: 'HDFC',
        myShare: 0.5,
        splitwiseAmount: 100,
        involvedAccounts: ['Stale'],
        amountPaise: 1,
        date,
      },
      accounts
    );
    expect(tx).not.toHaveProperty('myShare');
    expect(tx).not.toHaveProperty('splitwiseAmountPaise');
    expect(tx).not.toHaveProperty('splitwiseAmount');
    expect(tx.amountPaise).toBe(200000);
    expect(tx.involvedAccounts).toEqual(['HDFC']);
  });

  it('stores a null id for a name that matches no account', () => {
    const tx = prepareTransaction(
      { type: 'Expense', amount: 10, source: 'Gone', date },
      accounts
    );
    expect(tx.sourceId).toBeNull();
  });
});

describe('buildAdjustmentTransaction', () => {
  const now = new Date(2026, 5, 1);
  const bank = { name: 'HDFC' };
  const joint = { name: 'Joint', myShare: 0.5 };

  it('records a positive difference as Income into the account', () => {
    expect(buildAdjustmentTransaction(bank, 250, now)).toEqual({
      type: 'Income',
      amount: 250,
      category: 'Income Adjustment',
      source: null,
      destination: 'HDFC',
      notes: 'Balance adjustment for HDFC.',
      splitAmount: 0,
      date: now,
      involvedAccounts: ['HDFC'],
    });
  });

  it('records a negative difference as an Expense from the account', () => {
    expect(buildAdjustmentTransaction(bank, -80, now)).toMatchObject({
      type: 'Expense',
      amount: 80,
      category: 'Expense Adjustment',
      source: 'HDFC',
      destination: null,
    });
  });

  it('records the full difference for a joint account, with your share', () => {
    expect(buildAdjustmentTransaction(joint, 200, now)).toMatchObject({
      type: 'Income',
      amount: 200,
      myShare: 0.5,
    });
  });
});

describe('describeTransactionExtras', () => {
  it('shows the Splitwise split, as before', () => {
    expect(
      describeTransactionExtras({
        type: 'Expense',
        amount: 100,
        splitAmount: 60,
      })
    ).toEqual([{ label: 'Split', amount: 60 }]);
  });

  it('shows your share of a joint-account expense or income', () => {
    expect(
      describeTransactionExtras({ type: 'Expense', amount: 2000, myShare: 0.5 })
    ).toEqual([{ label: 'Your share', amount: 1000 }]);
    expect(
      describeTransactionExtras({ type: 'Income', amount: 333, myShare: 1 / 3 })
    ).toEqual([{ label: 'Your share', amount: 111 }]);
  });

  it('shows what a funding transfer recorded on Splitwise', () => {
    expect(
      describeTransactionExtras({
        type: 'Transfer',
        amount: 6000,
        splitwiseAmount: -3000,
      })
    ).toEqual([{ label: 'You owe partner', amount: 3000 }]);
    expect(
      describeTransactionExtras({
        type: 'Transfer',
        amount: 10000,
        splitwiseAmount: 5000,
      })
    ).toEqual([{ label: 'Partner owes you', amount: 5000 }]);
  });

  it('shows nothing extra for a plain personal transaction', () => {
    expect(describeTransactionExtras({ type: 'Expense', amount: 100 })).toEqual(
      []
    );
    expect(
      describeTransactionExtras({ type: 'Transfer', amount: 100, myShare: 0.5 })
    ).toEqual([]);
  });
});

describe('netWorth', () => {
  it('sums balances, counting joint accounts at your share', () => {
    expect(
      netWorth([
        { name: 'HDFC', type: 'Bank', balance: 1000.1 },
        { name: 'Card', type: 'Credit Card', balance: -300.05 },
        { name: 'Joint', type: 'Bank', balance: 2000, myShare: 0.5 },
        { name: 'Splitwise', type: 'Splitwise', balance: 250 },
      ])
    ).toBe(1950.05);
  });

  it('is zero with no accounts', () => {
    expect(netWorth([])).toBe(0);
  });
});

describe('spendingAgainstAvailable', () => {
  it('measures spending against start-of-month balance plus income', () => {
    // Started with 2,00,000, earned 50,000, spent 41,800 => now 2,08,200.
    expect(spendingAgainstAvailable(208200, 41800)).toEqual({
      available: 250000,
      ratio: 41800 / 250000,
      over: false,
      overBy: 0,
      warn: false,
    });
  });

  it('warns past 75% of what is available', () => {
    expect(spendingAgainstAvailable(18000, 96000).warn).toBe(true);
    expect(spendingAgainstAvailable(40000, 96000).warn).toBe(false);
  });

  it('reports spending beyond what was available (negative net worth)', () => {
    const result = spendingAgainstAvailable(-14500, 134500);
    expect(result).toMatchObject({
      available: 120000,
      over: true,
      overBy: 14500,
      warn: true,
    });
  });

  it('handles nothing available', () => {
    expect(spendingAgainstAvailable(0, 0)).toMatchObject({
      ratio: 0,
      over: false,
      warn: false,
    });
    expect(spendingAgainstAvailable(-500, 200)).toMatchObject({
      available: -300,
      ratio: Infinity,
      over: true,
      overBy: 500,
    });
  });
});

describe('formatDayHeading', () => {
  // 10 Dec 2026, 00:30 in India (still 9 Dec in UTC).
  const now = new Date('2026-12-09T19:00:00Z');

  it('uses India calendar days for Today and Yesterday', () => {
    expect(formatDayHeading('2026-12-10', now)).toBe('Today');
    expect(formatDayHeading('2026-12-09', now)).toBe('Yesterday');
  });

  it('spells out older dates', () => {
    expect(formatDayHeading('2026-12-08', now)).toBe(
      'Tuesday, 8 December 2026'
    );
  });
});

describe('monthStats', () => {
  const now = new Date('2026-12-10T06:00:00Z'); // 10 Dec in India
  const summary = (id, extra = {}) => ({
    id,
    totalExpense: 6000,
    totalIncome: 95000,
    numExpenseTransactions: 4,
    expenseCategoryTotals: {
      Food: 1000,
      Rent: 4500,
      'Expense Adjustment': 500,
      Old: 0,
    },
    ...extra,
  });

  it('averages a past month over all its days', () => {
    const stats = monthStats(summary('2026-11'), now);
    expect(stats.days).toBe(30);
    expect(stats.avgPerDay).toBe(200);
    expect(stats.avgPerTransaction).toBe(1500);
  });

  it('averages the current month over the days so far (India time)', () => {
    expect(monthStats(summary('2026-12'), now).days).toBe(10);
    expect(monthStats(summary('2026-12'), now).avgPerDay).toBe(600);
    // 31 Dec 20:00 UTC is already 1 Jan in India.
    const newYear = new Date('2026-12-31T20:00:00Z');
    expect(monthStats(summary('2026-12'), newYear).days).toBe(31);
  });

  it('ranks real categories and keeps adjustments apart', () => {
    const stats = monthStats(summary('2026-11'), now);
    expect(stats.categories).toEqual([
      { name: 'Rent', amount: 4500 },
      { name: 'Food', amount: 1000 },
    ]);
    expect(stats.adjustments).toBe(500);
  });

  it('handles an empty month', () => {
    const stats = monthStats({ id: '2026-02' }, now);
    expect(stats).toMatchObject({
      spent: 0,
      days: 28,
      avgPerDay: 0,
      avgPerTransaction: 0,
      categories: [],
    });
  });
});

describe('parseSharePercent', () => {
  it('turns a percentage into the stored share', () => {
    expect(parseSharePercent('50')).toEqual({ myShare: 0.5 });
    expect(parseSharePercent('33.33')).toEqual({ myShare: 0.3333 });
    expect(parseSharePercent(60)).toEqual({ myShare: 0.6 });
  });

  it('rejects empty, non-numeric and out-of-range values', () => {
    for (const bad of ['', ' ', 'abc', '0', '100', '-5', '120']) {
      expect(parseSharePercent(bad)).toHaveProperty('error');
    }
  });
});

describe('dayRangeBounds', () => {
  it('covers whole India calendar days', () => {
    const { from, before } = dayRangeBounds('2026-12-01', '2026-12-10');
    // 1 Dec 00:00 IST and 11 Dec 00:00 IST.
    expect(from.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(before.toISOString()).toBe('2026-12-10T18:30:00.000Z');
    // A 1 Dec 02:00 IST transaction is inside.
    expect(new Date('2026-12-01T02:00:00+05:30') >= from).toBe(true);
  });

  it('leaves an empty end open', () => {
    expect(dayRangeBounds('', '')).toEqual({ from: null, before: null });
    expect(dayRangeBounds('2026-12-01', '').before).toBeNull();
  });
});
