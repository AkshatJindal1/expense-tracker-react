import { describe, expect, it } from 'vitest';
import {
  PARTNER,
  buildAdjustmentTransaction,
  computeInvolvedAccounts,
  computeMyShare,
  computeSplitwiseAmount,
  computeTransactionEffects,
  getAnalyticsIds,
  isJointAccount,
  myShareOfBalance,
  roundMoney,
  toJsDate,
} from '../../src/lib/transactions.js';
import { prepareTransaction } from '../../src/lib/transactionStore.js';

const accounts = [
  { id: 'bank', name: 'HDFC', type: 'Bank', balance: 1000 },
  { id: 'card', name: 'Amex', type: 'Credit Card', balance: -200 },
  { id: 'sw', name: 'Splitwise', type: 'Splitwise', balance: 0 },
  { id: 'joint', name: 'Joint', type: 'Bank', balance: 1000, myShare: 0.5 },
];

// Local-time constructor, so analytics ids don't depend on the machine's zone.
const date = new Date(2026, 0, 5, 9, 30);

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

  it('uses local time, so late-evening transactions stay on their day', () => {
    expect(getAnalyticsIds(new Date(2026, 11, 31, 23, 59))).toEqual({
      monthId: '2026-12',
      dayId: '2026-12-31',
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

  it('adds Splitwise when part of an expense is split', () => {
    expect(
      computeInvolvedAccounts({
        type: 'Expense',
        source: 'HDFC',
        splitAmount: 40,
      })
    ).toEqual(['HDFC', 'Splitwise']);
  });

  it('does not add Splitwise twice', () => {
    expect(
      computeInvolvedAccounts({
        type: 'Expense',
        source: 'Splitwise',
        splitAmount: 40,
      })
    ).toEqual(['Splitwise']);
  });

  it('adds Splitwise when a joint-account funding moves the Splitwise balance', () => {
    expect(
      computeInvolvedAccounts({
        type: 'Transfer',
        source: null,
        destination: 'Joint',
        splitwiseAmount: -3000,
      })
    ).toEqual(['Joint', 'Splitwise']);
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
      { type: 'Expense', amount: 100, category: 'Food', source: 'HDFC', date },
      1,
      accounts
    );
    expect(effects).toEqual({
      balanceDeltas: [{ accountId: 'bank', delta: -100 }],
      analytics: {
        totalExpense: 100,
        numExpenseTransactions: 1,
        expenseCategoryTotals: { Food: 100 },
      },
      monthId: '2026-01',
      dayId: '2026-01-05',
    });
  });

  it('credits Splitwise with the split and counts only your share as spending', () => {
    const effects = computeTransactionEffects(
      {
        type: 'Expense',
        amount: 100,
        splitAmount: 60,
        category: 'Food',
        source: 'HDFC',
        date,
      },
      1,
      accounts
    );
    expect(effects.balanceDeltas).toEqual([
      { accountId: 'bank', delta: -100 },
      { accountId: 'sw', delta: 60 },
    ]);
    expect(effects.analytics.totalExpense).toBe(40);
    expect(effects.analytics.expenseCategoryTotals).toEqual({ Food: 40 });
  });

  it('credits the destination of Income', () => {
    const effects = computeTransactionEffects(
      {
        type: 'Income',
        amount: 5000,
        category: 'Salary',
        destination: 'HDFC',
        date,
      },
      1,
      accounts
    );
    expect(effects.balanceDeltas).toEqual([{ accountId: 'bank', delta: 5000 }]);
    expect(effects.analytics).toEqual({
      totalIncome: 5000,
      numIncomeTransactions: 1,
      incomeCategoryTotals: { Salary: 5000 },
    });
  });

  it('moves money between accounts on a Transfer without touching income or expense totals', () => {
    const effects = computeTransactionEffects(
      {
        type: 'Transfer',
        amount: 300,
        category: 'Card bill',
        source: 'HDFC',
        destination: 'Amex',
        date,
      },
      1,
      accounts
    );
    expect(effects.balanceDeltas).toEqual([
      { accountId: 'bank', delta: -300 },
      { accountId: 'card', delta: 300 },
    ]);
    expect(effects.analytics).toEqual({
      numTransferTransactions: 1,
      transferCategoryTotals: { 'Card bill': 300 },
    });
  });

  it.each([
    {
      type: 'Expense',
      amount: 100,
      splitAmount: 30,
      category: 'Food',
      source: 'HDFC',
    },
    { type: 'Income', amount: 50, category: 'Gift', destination: 'HDFC' },
    {
      type: 'Transfer',
      amount: 70,
      category: 'Move',
      source: 'HDFC',
      destination: 'Amex',
    },
  ])('reverting a $type negates every effect of applying it', (tx) => {
    const applied = computeTransactionEffects({ ...tx, date }, 1, accounts);
    const reverted = computeTransactionEffects({ ...tx, date }, -1, accounts);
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

  it('skips balance changes for accounts that no longer exist', () => {
    const effects = computeTransactionEffects(
      {
        type: 'Transfer',
        amount: 10,
        category: 'Move',
        source: 'Deleted',
        destination: 'HDFC',
        date,
      },
      1,
      accounts
    );
    expect(effects.balanceDeltas).toEqual([{ accountId: 'bank', delta: 10 }]);
  });

  it('skips the Splitwise credit when there is no Splitwise account', () => {
    const effects = computeTransactionEffects(
      {
        type: 'Expense',
        amount: 100,
        splitAmount: 50,
        category: 'Food',
        source: 'HDFC',
        date,
      },
      1,
      accounts.filter((a) => a.type !== 'Splitwise')
    );
    expect(effects.balanceDeltas).toEqual([{ accountId: 'bank', delta: -100 }]);
    expect(effects.analytics.totalExpense).toBe(50);
  });

  it('treats missing amounts as zero', () => {
    const effects = computeTransactionEffects(
      { type: 'Income', category: 'Gift', destination: 'HDFC', date },
      1,
      accounts
    );
    expect(effects.balanceDeltas).toEqual([{ accountId: 'bank', delta: 0 }]);
  });

  it('returns no analytics for an unknown type', () => {
    const effects = computeTransactionEffects(
      { type: 'Other', amount: 10, date },
      1,
      accounts
    );
    expect(effects.analytics).toBeNull();
    expect(effects.balanceDeltas).toEqual([]);
  });
});

describe('computeTransactionEffects for joint accounts', () => {
  it('moves the joint balance by the full Expense but counts only your share', () => {
    const effects = computeTransactionEffects(
      {
        type: 'Expense',
        amount: 2000,
        category: 'Groceries',
        source: 'Joint',
        myShare: 0.5,
        date,
      },
      1,
      accounts
    );
    expect(effects.balanceDeltas).toEqual([
      { accountId: 'joint', delta: -2000 },
    ]);
    expect(effects.analytics).toEqual({
      totalExpense: 1000,
      numExpenseTransactions: 1,
      expenseCategoryTotals: { Groceries: 1000 },
    });
  });

  it('counts only your share of Income into a joint account', () => {
    const effects = computeTransactionEffects(
      {
        type: 'Income',
        amount: 500,
        category: 'Refund',
        destination: 'Joint',
        myShare: 0.5,
        date,
      },
      1,
      accounts
    );
    expect(effects.balanceDeltas).toEqual([{ accountId: 'joint', delta: 500 }]);
    expect(effects.analytics.totalIncome).toBe(250);
    expect(effects.analytics.incomeCategoryTotals).toEqual({ Refund: 250 });
  });

  it('moves Splitwise by splitwiseAmount on a funding Transfer, without income or expense', () => {
    const effects = computeTransactionEffects(
      {
        type: 'Transfer',
        amount: 10000,
        category: 'Joint funding',
        source: 'HDFC',
        destination: 'Joint',
        splitwiseAmount: 5000,
        date,
      },
      1,
      accounts
    );
    expect(effects.balanceDeltas).toEqual([
      { accountId: 'bank', delta: -10000 },
      { accountId: 'joint', delta: 10000 },
      { accountId: 'sw', delta: 5000 },
    ]);
    expect(effects.analytics).toEqual({
      numTransferTransactions: 1,
      transferCategoryTotals: { 'Joint funding': 10000 },
    });
  });

  it('credits only the joint account for a partner contribution', () => {
    const effects = computeTransactionEffects(
      {
        type: 'Transfer',
        amount: 6000,
        category: 'Partner contribution',
        source: null,
        destination: 'Joint',
        splitwiseAmount: -3000,
        date,
      },
      1,
      accounts
    );
    expect(effects.balanceDeltas).toEqual([
      { accountId: 'joint', delta: 6000 },
      { accountId: 'sw', delta: -3000 },
    ]);
    expect(effects.analytics).not.toHaveProperty('totalIncome');
  });

  it('reverting a funding Transfer negates the Splitwise change too', () => {
    const tx = {
      type: 'Transfer',
      amount: 6000,
      category: 'Partner contribution',
      source: null,
      destination: 'Joint',
      splitwiseAmount: -3000,
      date,
    };
    expect(computeTransactionEffects(tx, -1, accounts).balanceDeltas).toEqual([
      { accountId: 'joint', delta: -6000 },
      { accountId: 'sw', delta: 3000 },
    ]);
  });

  it('treats transactions without myShare as fully yours', () => {
    const effects = computeTransactionEffects(
      { type: 'Expense', amount: 2000, category: 'Old', source: 'Joint', date },
      1,
      accounts
    );
    expect(effects.analytics.totalExpense).toBe(2000);
  });

  it('applies myShare after the Splitwise split', () => {
    const effects = computeTransactionEffects(
      {
        type: 'Expense',
        amount: 1000,
        splitAmount: 200,
        category: 'Food',
        source: 'Joint',
        myShare: 0.5,
        date,
      },
      1,
      accounts
    );
    expect(effects.analytics.totalExpense).toBe(400);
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
  it('stores the partner as null and records the Splitwise amount', () => {
    expect(
      prepareTransaction(
        {
          type: 'Transfer',
          amount: 6000,
          category: 'Partner contribution',
          source: PARTNER,
          destination: 'Joint',
          date,
        },
        accounts
      )
    ).toEqual({
      type: 'Transfer',
      amount: 6000,
      category: 'Partner contribution',
      source: null,
      destination: 'Joint',
      date,
      splitwiseAmount: -3000,
      involvedAccounts: ['Joint', 'Splitwise'],
    });
  });

  it('copies myShare onto joint-account expenses', () => {
    const tx = prepareTransaction(
      { type: 'Expense', amount: 2000, source: 'Joint', date },
      accounts
    );
    expect(tx.myShare).toBe(0.5);
    expect(tx).not.toHaveProperty('splitwiseAmount');
  });

  it('drops stale joint fields when the transaction moves to a personal account', () => {
    const tx = prepareTransaction(
      {
        type: 'Expense',
        amount: 2000,
        source: 'HDFC',
        myShare: 0.5,
        splitwiseAmount: 100,
        date,
      },
      accounts
    );
    expect(tx).not.toHaveProperty('myShare');
    expect(tx).not.toHaveProperty('splitwiseAmount');
  });
});

describe('buildAdjustmentTransaction', () => {
  const now = new Date(2026, 5, 1);
  const bank = accounts.find((a) => a.name === 'HDFC');
  const joint = accounts.find((a) => a.name === 'Joint');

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
