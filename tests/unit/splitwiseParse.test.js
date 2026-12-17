import { describe, expect, it } from 'vitest';
import {
  guessCategory,
  pairWithAlerts,
  splitwiseAmounts,
  splitwiseRole,
  suggestFromSplitwise,
} from '../../src/lib/splitwiseParse.js';

const date = new Date('2026-12-14T14:30:00Z');

/** A queued Splitwise item as syncSplitwise stores it (rupees). */
const item = (fields = {}) => ({
  id: 'splitwise_1',
  source: 'splitwise',
  expenseId: '1',
  description: 'Dinner at City Cafe',
  cost: 1200,
  currency: 'INR',
  date,
  payment: false,
  category: 'Dining out',
  myPaid: 0,
  myOwed: 400,
  others: ['Test Friend'],
  deleted: false,
  ...fields,
});

const accounts = [
  { id: 'bank', name: 'Bank', type: 'Bank' },
  { id: 'sw', name: 'Splitwise', type: 'Splitwise' },
];
const categories = [
  { id: 'food', name: 'Food & Dining', transactionType: 'Expense' },
  { id: 'groceries', name: 'Groceries', transactionType: 'Expense' },
  { id: 'travel', name: 'Travel', transactionType: 'Expense' },
  { id: 'rent', name: 'Rent', transactionType: 'Expense' },
  { id: 'old', name: 'Dining out', transactionType: 'Expense', hidden: true },
  { id: 'settle', name: 'Splitwise settle up', transactionType: 'Transfer' },
  { id: 'salary', name: 'Salary', transactionType: 'Income' },
];
const context = { accounts, categories, merchantCategories: {} };

describe('splitwiseRole and splitwiseAmounts', () => {
  it('others paid: your share, from Splitwise', () => {
    expect(splitwiseRole(item())).toBe('othersPaid');
    expect(splitwiseAmounts(item())).toEqual({ amount: 400, splitAmount: 0 });
  });

  it('you paid: what you paid, others part as the split', () => {
    const paid = item({ myPaid: 1200, myOwed: 400 });
    expect(splitwiseRole(paid)).toBe('youPaid');
    expect(splitwiseAmounts(paid)).toEqual({ amount: 1200, splitAmount: 800 });
  });

  it('you paid for others only: all of it is split', () => {
    expect(splitwiseAmounts(item({ myPaid: 500, myOwed: 0 }))).toEqual({
      amount: 500,
      splitAmount: 500,
    });
  });

  it('paid less than your share: the rest of your share from Splitwise', () => {
    const partly = item({ myPaid: 100, myOwed: 400 });
    expect(splitwiseRole(partly)).toBe('othersPaid');
    expect(splitwiseAmounts(partly)).toEqual({ amount: 300, splitAmount: 0 });
  });

  it('settle up: the payment', () => {
    const payment = item({ payment: true, cost: 750, myPaid: 750, myOwed: 0 });
    expect(splitwiseRole(payment)).toBe('payment');
    expect(splitwiseAmounts(payment)).toEqual({ amount: 750, splitAmount: 0 });
  });
});

describe('guessCategory', () => {
  it('uses a category with the same name as on Splitwise', () => {
    expect(guessCategory({ category: 'groceries' }, categories)).toBe(
      'groceries'
    );
  });

  it('skips hidden categories, then goes by words', () => {
    // "Dining out" is hidden; the words point to Food & Dining.
    expect(guessCategory({ category: 'Dining out' }, categories)).toBe('food');
  });

  it('reads the description when the Splitwise category says nothing', () => {
    expect(
      guessCategory(
        { category: 'General', description: 'Goa trip hotel' },
        categories
      )
    ).toBe('travel');
    expect(
      guessCategory(
        { category: 'General', description: 'Flat rent Dec' },
        categories
      )
    ).toBe('rent');
  });

  it('gives null when nothing fits', () => {
    expect(
      guessCategory({ category: 'General', description: 'Misc' }, categories)
    ).toBeNull();
  });
});

describe('suggestFromSplitwise', () => {
  it('others paid: Expense of your share from Splitwise, category guessed', () => {
    expect(suggestFromSplitwise(item(), context)).toMatchObject({
      role: 'othersPaid',
      type: 'Expense',
      amount: 400,
      splitAmount: 0,
      sourceId: 'sw',
      destinationId: null,
      categoryId: 'food',
      categoryGuessed: true,
      date,
      notes: 'Dinner at City Cafe',
    });
  });

  it('prefers the category last chosen for the description', () => {
    const s = suggestFromSplitwise(item(), {
      ...context,
      merchantCategories: { 'Expense|DINNER AT CITY CAFE': 'groceries' },
    });
    expect(s).toMatchObject({
      categoryId: 'groceries',
      categoryRemembered: true,
    });
    expect(s).not.toHaveProperty('categoryGuessed');
  });

  it('you paid: Expense with split, account to pick', () => {
    expect(
      suggestFromSplitwise(item({ myPaid: 1200, myOwed: 400 }), context)
    ).toMatchObject({
      role: 'youPaid',
      amount: 1200,
      splitAmount: 800,
      sourceId: null,
    });
  });

  it('settle up you paid: Transfer to Splitwise from an account to pick', () => {
    expect(
      suggestFromSplitwise(
        item({ payment: true, cost: 750, myPaid: 750, myOwed: 0 }),
        context
      )
    ).toMatchObject({
      type: 'Transfer',
      amount: 750,
      sourceId: null,
      destinationId: 'sw',
      categoryId: 'settle',
    });
  });

  it('settle up you received: Transfer from Splitwise', () => {
    expect(
      suggestFromSplitwise(
        item({ payment: true, cost: 750, myPaid: 0, myOwed: 750 }),
        context
      )
    ).toMatchObject({ type: 'Transfer', sourceId: 'sw', destinationId: null });
  });

  it('other currencies: no rupee amount, the foreign one shown', () => {
    expect(
      suggestFromSplitwise(item({ currency: 'USD', myOwed: 20 }), context)
    ).toMatchObject({ amount: null, foreign: { currency: 'USD', amount: 20 } });
  });
});

describe('pairWithAlerts', () => {
  const email = (id, amount, when = date) => ({
    id,
    source: 'gmail',
    suggestion: { type: 'Expense', amount, date: when },
  });
  const paid = (id, amount, when = date) => ({
    id,
    source: 'splitwise',
    suggestion: { role: 'youPaid', type: 'Expense', amount, date: when },
  });
  const hours = (n) => new Date(date.getTime() + n * 3600_000);

  it('pairs a you-paid item with the alert for the same amount', () => {
    const pairs = pairWithAlerts([email('g1', 1200), paid('s1', 1200)]);
    expect([...pairs]).toEqual([['s1', 'g1']]);
  });

  it('needs the same amount within two days', () => {
    expect(pairWithAlerts([email('g1', 1200), paid('s1', 1100)]).size).toBe(0);
    expect(
      pairWithAlerts([email('g1', 1200, hours(60)), paid('s1', 1200)]).size
    ).toBe(0);
  });

  it('uses each alert once, closest first', () => {
    const pairs = pairWithAlerts([
      email('far', 500, hours(30)),
      email('near', 500, hours(1)),
      paid('s1', 500),
      paid('s2', 500, hours(29)),
    ]);
    expect(pairs.get('s1')).toBe('near');
    expect(pairs.get('s2')).toBe('far');
  });

  it('leaves others-paid items alone', () => {
    const othersPaid = {
      ...paid('s1', 1200),
      suggestion: { role: 'othersPaid', type: 'Expense', amount: 1200, date },
    };
    expect(pairWithAlerts([email('g1', 1200), othersPaid]).size).toBe(0);
  });
});
