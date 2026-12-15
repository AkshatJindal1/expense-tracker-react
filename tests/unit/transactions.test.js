import { describe, expect, it } from 'vitest';
import {
  PARTNER,
  buildAdjustmentTransaction,
  computeInvolvedAccountIds,
  indexById,
  joinTransaction,
  computeMyShare,
  computeSplitwiseAmount,
  computeTransactionEffects,
  describeTransactionExtras,
  netWorth,
  formatDayHeading,
  monthStats,
  parseLast4,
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
const stored = (fields) => ({ date, categoryId: 'food', ...fields });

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

describe('computeInvolvedAccountIds', () => {
  it('uses the source for an Expense', () => {
    expect(
      computeInvolvedAccountIds({ type: 'Expense', sourceId: 'bank' })
    ).toEqual(['bank']);
  });

  it('uses the destination for Income', () => {
    expect(
      computeInvolvedAccountIds({ type: 'Income', destinationId: 'bank' })
    ).toEqual(['bank']);
  });

  it('uses both sides of a Transfer', () => {
    expect(
      computeInvolvedAccountIds({
        type: 'Transfer',
        sourceId: 'bank',
        destinationId: 'card',
      })
    ).toEqual(['bank', 'card']);
  });

  it('adds the Splitwise account when part of an expense is split', () => {
    expect(
      computeInvolvedAccountIds(
        { type: 'Expense', sourceId: 'bank', splitAmountPaise: 4000 },
        'sw'
      )
    ).toEqual(['bank', 'sw']);
  });

  it('adds Splitwise when a joint-account funding moves the Splitwise balance', () => {
    expect(
      computeInvolvedAccountIds(
        {
          type: 'Transfer',
          sourceId: null,
          destinationId: 'joint',
          splitwiseAmountPaise: -300000,
        },
        'sw'
      )
    ).toEqual(['joint', 'sw']);
  });

  it('does not add Splitwise twice, or when there is none', () => {
    expect(
      computeInvolvedAccountIds(
        { type: 'Expense', sourceId: 'sw', splitAmountPaise: 4000 },
        'sw'
      )
    ).toEqual(['sw']);
    expect(
      computeInvolvedAccountIds({
        type: 'Expense',
        sourceId: 'bank',
        splitAmountPaise: 4000,
      })
    ).toEqual(['bank']);
  });

  it('ignores the side a type does not use', () => {
    expect(
      computeInvolvedAccountIds({
        type: 'Expense',
        sourceId: 'bank',
        destinationId: 'card',
      })
    ).toEqual(['bank']);
  });
});

describe('joinTransaction', () => {
  const accountsById = indexById(accounts);
  const categoriesById = indexById([{ id: 'food', name: 'Food' }]);

  it('adds the names of the category and accounts', () => {
    expect(
      joinTransaction(
        {
          type: 'Transfer',
          categoryId: 'food',
          sourceId: 'bank',
          destinationId: 'joint',
        },
        accountsById,
        categoriesById
      )
    ).toMatchObject({ category: 'Food', source: 'HDFC', destination: 'Joint' });
  });

  it('leaves an unused side or the partner null, and names missing ones', () => {
    expect(
      joinTransaction(
        {
          type: 'Transfer',
          categoryId: 'gone',
          sourceId: null,
          destinationId: 'gone',
        },
        accountsById,
        categoriesById
      )
    ).toMatchObject({
      category: 'Unknown category',
      source: null,
      destination: 'Unknown account',
    });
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
        expenseCategoryTotals: { food: 10000 },
      },
      monthId: '2026-01',
      dayId: '2026-01-05',
    });
  });

  it('ignores an id whose account is gone', () => {
    const effects = computeTransactionEffects(
      stored({ type: 'Expense', amountPaise: 10000, sourceId: 'deleted' }),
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
    expect(effects.analytics.expenseCategoryTotals).toEqual({ food: 4000 });
  });

  it('credits the destination of Income', () => {
    const effects = computeTransactionEffects(
      stored({
        type: 'Income',
        amountPaise: 500000,
        categoryId: 'salary',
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
      incomeCategoryTotals: { salary: 500000 },
    });
  });

  it('moves money between accounts on a Transfer without touching income or expense totals', () => {
    const effects = computeTransactionEffects(
      stored({
        type: 'Transfer',
        amountPaise: 30000,
        categoryId: 'card-bill',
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
      transferCategoryTotals: { 'card-bill': 30000 },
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
        categoryId: 'groceries',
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
      expenseCategoryTotals: { groceries: 100000 },
    });
  });

  it('counts only your share of Income into a joint account', () => {
    const effects = computeTransactionEffects(
      stored({
        type: 'Income',
        amountPaise: 50000,
        categoryId: 'refund',
        destinationId: 'joint',
        myShare: 0.5,
      }),
      1,
      accounts
    );
    expect(effects.analytics.totalIncome).toBe(25000);
    expect(effects.analytics.incomeCategoryTotals).toEqual({ refund: 25000 });
  });

  it('moves Splitwise on a funding Transfer, without income or expense', () => {
    const effects = computeTransactionEffects(
      stored({
        type: 'Transfer',
        amountPaise: 1000000,
        categoryId: 'joint-funding',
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
    expect(
      computeMyShare({ type: 'Expense', sourceId: 'joint' }, accounts)
    ).toBe(0.5);
  });

  it('uses the destination account for Income', () => {
    expect(
      computeMyShare({ type: 'Income', destinationId: 'joint' }, accounts)
    ).toBe(0.5);
  });

  it('is undefined for personal accounts and for Transfers', () => {
    expect(
      computeMyShare({ type: 'Expense', sourceId: 'bank' }, accounts)
    ).toBeUndefined();
    expect(
      computeMyShare(
        { type: 'Transfer', sourceId: 'bank', destinationId: 'joint' },
        accounts
      )
    ).toBeUndefined();
  });
});

describe('computeSplitwiseAmount', () => {
  const transfer = (sourceId, destinationId, amount = 10000) => ({
    type: 'Transfer',
    amount,
    sourceId,
    destinationId,
  });

  it.each([
    ['you fund the joint account', 'bank', 'joint', 5000],
    ['your partner funds it', PARTNER, 'joint', -5000],
    ['your partner funds it (stored as null)', null, 'joint', -5000],
    ['you take money out', 'joint', 'bank', -5000],
    ['your partner takes money out', 'joint', PARTNER, 5000],
    ['money moves between personal accounts', 'bank', 'card', 0],
    ['money moves between joint accounts', 'joint', 'joint', 0],
    ['the partner side has no joint account', PARTNER, 'bank', 0],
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
    expect(computeSplitwiseAmount(transfer('bank', 'j2', 1000), custom)).toBe(
      750
    );
    expect(computeSplitwiseAmount(transfer(PARTNER, 'j2', 1000), custom)).toBe(
      -250
    );
  });

  it('is 0 for Expense and Income', () => {
    expect(
      computeSplitwiseAmount(
        { type: 'Expense', amount: 100, sourceId: 'joint' },
        accounts
      )
    ).toBe(0);
    expect(
      computeSplitwiseAmount(
        { type: 'Income', amount: 100, destinationId: 'joint' },
        accounts
      )
    ).toBe(0);
  });
});

describe('prepareTransaction', () => {
  it('stores paise, ids, the partner as null and the Splitwise amount', () => {
    expect(
      prepareTransaction(
        {
          type: 'Transfer',
          amount: 6000,
          categoryId: 'contribution',
          sourceId: PARTNER,
          destinationId: 'joint',
          date,
          notes: '',
          splitAmount: 0,
        },
        accounts
      )
    ).toEqual({
      type: 'Transfer',
      categoryId: 'contribution',
      sourceId: null,
      destinationId: 'joint',
      date,
      notes: '',
      amountPaise: 600000,
      splitAmountPaise: 0,
      splitwiseAmountPaise: -300000,
      involvedAccountIds: ['joint', 'sw'],
    });
  });

  it('converts rupees with decimals to whole paise', () => {
    const tx = prepareTransaction(
      {
        type: 'Expense',
        amount: 320.5,
        splitAmount: 0.1 + 0.2,
        categoryId: 'food',
        sourceId: 'bank',
        date,
      },
      accounts
    );
    expect(tx.amountPaise).toBe(32050);
    expect(tx.splitAmountPaise).toBe(30);
    expect(tx.involvedAccountIds).toEqual(['bank', 'sw']);
  });

  it('copies myShare onto joint-account expenses', () => {
    const tx = prepareTransaction(
      {
        type: 'Expense',
        amount: 2000,
        categoryId: 'food',
        sourceId: 'joint',
        date,
      },
      accounts
    );
    expect(tx.myShare).toBe(0.5);
    expect(tx).not.toHaveProperty('splitwiseAmountPaise');
  });

  it('keeps only ids and known fields, dropping joined names and stale fields', () => {
    const tx = prepareTransaction(
      {
        type: 'Expense',
        amount: 2000,
        categoryId: 'food',
        category: 'Food',
        sourceId: 'bank',
        source: 'HDFC',
        destinationId: 'card', // not used by an Expense
        myShare: 0.5,
        splitwiseAmount: 100,
        involvedAccountIds: ['stale'],
        amountPaise: 1,
        date,
      },
      accounts
    );
    expect(Object.keys(tx).sort()).toEqual(
      [
        'amountPaise',
        'categoryId',
        'date',
        'destinationId',
        'involvedAccountIds',
        'notes',
        'sourceId',
        'splitAmountPaise',
        'type',
      ].sort()
    );
    expect(tx.destinationId).toBeNull();
    expect(tx.amountPaise).toBe(200000);
    expect(tx.involvedAccountIds).toEqual(['bank']);
  });
});

describe('buildAdjustmentTransaction', () => {
  const now = new Date(2026, 5, 1);
  const bank = { id: 'bank', name: 'HDFC' };
  const categories = [
    { id: 'inc-adj', transactionType: 'Income', adjustment: true },
    { id: 'exp-adj', transactionType: 'Expense', adjustment: true },
    { id: 'food', transactionType: 'Expense' },
  ];

  it('records a positive difference as Income into the account', () => {
    expect(buildAdjustmentTransaction(bank, 250, categories, now)).toEqual({
      type: 'Income',
      amount: 250,
      categoryId: 'inc-adj',
      sourceId: null,
      destinationId: 'bank',
      notes: 'Balance adjustment for HDFC.',
      splitAmount: 0,
      date: now,
    });
  });

  it('records a negative difference as an Expense from the account', () => {
    expect(
      buildAdjustmentTransaction(bank, -80, categories, now)
    ).toMatchObject({
      type: 'Expense',
      amount: 80,
      categoryId: 'exp-adj',
      sourceId: 'bank',
      destinationId: null,
    });
  });

  it('gets the joint share on save, like any Income in the account', () => {
    const tx = buildAdjustmentTransaction(
      { id: 'joint', name: 'Joint', myShare: 0.5 },
      200,
      categories,
      now
    );
    expect(prepareTransaction(tx, accounts).myShare).toBe(0.5);
  });

  it('needs the adjustment category', () => {
    expect(() => buildAdjustmentTransaction(bank, 5, [], now)).toThrow(
      'adjustment'
    );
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
  const categoriesById = indexById([
    { id: 'food', name: 'Food' },
    { id: 'rent', name: 'Rent' },
    { id: 'exp-adj', name: 'Expense Adjustment', adjustment: true },
  ]);
  const summary = (id, extra = {}) => ({
    id,
    totalExpense: 6000,
    totalIncome: 95000,
    numExpenseTransactions: 4,
    expenseCategoryTotals: {
      food: 1000,
      rent: 4500,
      'exp-adj': 500,
      old: 0,
    },
    ...extra,
  });

  it('averages a past month over all its days', () => {
    const stats = monthStats(summary('2026-11'), categoriesById, now);
    expect(stats.days).toBe(30);
    expect(stats.avgPerDay).toBe(200);
    expect(stats.avgPerTransaction).toBe(1500);
  });

  it('averages the current month over the days so far (India time)', () => {
    expect(monthStats(summary('2026-12'), categoriesById, now).days).toBe(10);
    expect(monthStats(summary('2026-12'), categoriesById, now).avgPerDay).toBe(
      600
    );
    // 31 Dec 20:00 UTC is already 1 Jan in India.
    const newYear = new Date('2026-12-31T20:00:00Z');
    expect(monthStats(summary('2026-12'), categoriesById, newYear).days).toBe(
      31
    );
  });

  it('ranks real categories and keeps adjustments apart', () => {
    const stats = monthStats(summary('2026-11'), categoriesById, now);
    expect(stats.categories).toEqual([
      { id: 'rent', name: 'Rent', amount: 4500 },
      { id: 'food', name: 'Food', amount: 1000 },
    ]);
    expect(stats.adjustments).toBe(500);
  });

  it('handles an empty month', () => {
    const stats = monthStats({ id: '2026-02' }, categoriesById, now);
    expect(stats).toMatchObject({
      spent: 0,
      days: 28,
      avgPerDay: 0,
      avgPerTransaction: 0,
      categories: [],
    });
  });
});

describe('parseLast4', () => {
  it('reads one or more 4-digit groups, without repeats', () => {
    expect(parseLast4('1234')).toEqual({ last4: ['1234'] });
    expect(parseLast4(' 1234, 5678 ')).toEqual({ last4: ['1234', '5678'] });
    expect(parseLast4('1234 5678,1234')).toEqual({ last4: ['1234', '5678'] });
  });

  it('treats empty input as none', () => {
    expect(parseLast4('')).toEqual({ last4: [] });
    expect(parseLast4(undefined)).toEqual({ last4: [] });
  });

  it('rejects anything that is not 4 digits', () => {
    for (const bad of ['123', '12345', 'abcd', '1234, 12', 'XX1234']) {
      expect(parseLast4(bad)).toHaveProperty('error');
    }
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
