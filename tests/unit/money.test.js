import { describe, expect, it } from 'vitest';
import {
  accountConverter,
  accountFromStored,
  analyticsFromStored,
  fromPaise,
  toPaise,
  transactionFromStored,
} from '../../src/lib/money.js';

describe('toPaise and fromPaise', () => {
  it('converts rupees with decimals to whole paise', () => {
    expect(toPaise(320.5)).toBe(32050);
    expect(toPaise(0.1 + 0.2)).toBe(30);
    expect(toPaise(1.005)).toBe(100); // 1.005 is 1.00499999... in floating point
  });

  it('treats empty and invalid input as zero', () => {
    expect(toPaise(undefined)).toBe(0);
    expect(toPaise('')).toBe(0);
    expect(toPaise('abc')).toBe(0);
  });

  it('accepts numeric strings from form inputs', () => {
    expect(toPaise('99.99')).toBe(9999);
  });

  it('converts back to rupees', () => {
    expect(fromPaise(32050)).toBe(320.5);
    expect(fromPaise(undefined)).toBe(0);
  });

  it('round-trips amounts the app shows', () => {
    for (const rupees of [0, 1, 99.99, 320.5, 1234567.89, -42.1]) {
      expect(fromPaise(toPaise(rupees))).toBe(rupees);
    }
  });
});

describe('reading stored documents', () => {
  it('gives transactions their rupee fields and drops the paise ones', () => {
    expect(
      transactionFromStored({
        amountPaise: 32050,
        splitAmountPaise: 0,
        splitwiseAmountPaise: -1500,
        sourceId: 'bank',
        myShare: 0.5,
      })
    ).toEqual({
      amount: 320.5,
      splitAmount: 0,
      splitwiseAmount: -15,
      sourceId: 'bank',
      myShare: 0.5,
    });
  });

  it('leaves fields a transaction does not have unset', () => {
    expect(transactionFromStored({ amountPaise: 100 })).toEqual({ amount: 1 });
  });

  it('gives accounts a rupee balance', () => {
    expect(accountFromStored({ name: 'HDFC', balancePaise: -123456 })).toEqual({
      name: 'HDFC',
      balance: -1234.56,
    });
  });

  it('converts analytics amounts, including category maps, but not counters', () => {
    expect(
      analyticsFromStored({
        totalExpense: 150050,
        numExpenseTransactions: 3,
        expenseCategoryTotals: { Food: 100000, Travel: 50050 },
        numTransferTransactions: 1,
      })
    ).toEqual({
      totalExpense: 1500.5,
      numExpenseTransactions: 3,
      expenseCategoryTotals: { Food: 1000, Travel: 500.5 },
      numTransferTransactions: 1,
    });
  });

  it('adds the document id when used as a Firestore converter', () => {
    const snapshot = {
      id: 'a1',
      data: () => ({ name: 'HDFC', balancePaise: 1000 }),
    };
    expect(accountConverter.fromFirestore(snapshot)).toEqual({
      id: 'a1',
      name: 'HDFC',
      balance: 10,
    });
  });

  it('refuses writes through the read converters', () => {
    expect(() => accountConverter.toFirestore({ balance: 1 })).toThrow(
      'transactionStore'
    );
  });
});
