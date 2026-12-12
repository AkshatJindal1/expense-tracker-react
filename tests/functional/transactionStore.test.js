// Runs the real Firestore writes against the local emulator.
// Start it with `npm run test:functional`, which wraps these tests in
// `firebase emulators:exec`.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  updateDoc,
} from 'firebase/firestore';
import { OWNER, createTestEnv } from './emulator.js';
import {
  ARCHIVED_READ_ONLY,
  applyArchivePlan,
  deleteTransactions,
  loadArchivePlan,
  loadInactiveAccounts,
  saveAccount,
  saveTransaction,
  setAccountClosed,
} from '../../src/lib/transactionStore.js';
import {
  DAILY_ANALYTICS,
  MONTHLY_ANALYTICS,
  accountFromStored,
  analyticsFromStored,
} from '../../src/lib/money.js';
import {
  PARTNER,
  buildAdjustmentTransaction,
} from '../../src/lib/transactions.js';

let testEnv;
let db;
const uid = OWNER;
let ids; // account name -> id

beforeAll(async () => {
  testEnv = await createTestEnv();
  // Signed in as an allowed user, so firestore.rules are exercised too.
  db = testEnv.authenticatedContext(uid).firestore();
});

afterAll(async () => {
  await testEnv.cleanup();
});

// Every test starts from an empty database.
beforeEach(async () => {
  await testEnv.clearFirestore();
  ids = {};
  const seed = [
    { name: 'HDFC', type: 'Bank', balance: 1000 },
    { name: 'Amex', type: 'Credit Card', balance: 0 },
    { name: 'Splitwise', type: 'Splitwise', balance: 0 },
    // Joint accounts hold their real balance; myShare is the user's part.
    { name: 'Joint', type: 'Bank', balance: 0, myShare: 0.5 },
  ];
  for (const account of seed) {
    ids[account.name] = await saveAccount(db, uid, account);
  }
});

// Reads convert stored paise back to rupees, as the app's screens do.
const balanceOf = async (name) =>
  accountFromStored(
    (await getDoc(doc(db, 'users', uid, 'accounts', ids[name]))).data()
  ).balance;

const storedTx = async (id) =>
  (await getDoc(doc(db, 'users', uid, 'transactions', id))).data();

const monthly = async (monthId) =>
  analyticsFromStored(
    (await getDoc(doc(db, 'analytics', uid, MONTHLY_ANALYTICS, monthId))).data()
  );

const daily = async (dayId) =>
  analyticsFromStored(
    (await getDoc(doc(db, 'analytics', uid, DAILY_ANALYTICS, dayId))).data()
  );

const transactionCount = async () =>
  (await getDocs(collection(db, 'users', uid, 'transactions'))).size;

const jan5 = new Date(2026, 0, 5, 10, 0);
const feb10 = new Date(2026, 1, 10, 10, 0);

const expense = (overrides = {}) => ({
  type: 'Expense',
  amount: 100,
  category: 'Food',
  source: 'HDFC',
  destination: null,
  notes: '',
  splitAmount: 0,
  date: jan5,
  ...overrides,
});

describe('creating transactions', () => {
  it('stores an Expense, debits the account and updates monthly and daily analytics', async () => {
    const id = await saveTransaction(db, uid, expense());

    const stored = await storedTx(id);
    expect(stored).toMatchObject({
      type: 'Expense',
      amountPaise: 10000,
      source: 'HDFC',
      sourceId: ids.HDFC,
      involvedAccounts: ['HDFC'],
    });
    expect(stored).not.toHaveProperty('amount');
    expect(stored.date.toDate()).toEqual(jan5);
    expect(await balanceOf('HDFC')).toBe(900);

    const expected = {
      totalExpense: 100,
      numExpenseTransactions: 1,
      expenseCategoryTotals: { Food: 100 },
    };
    expect(await monthly('2026-01')).toEqual(expected);
    expect(await daily('2026-01-05')).toEqual(expected);
  });

  it('credits Splitwise with the split part of an Expense', async () => {
    await saveTransaction(db, uid, expense({ splitAmount: 60 }));

    expect(await balanceOf('HDFC')).toBe(900);
    expect(await balanceOf('Splitwise')).toBe(60);
    expect((await monthly('2026-01')).totalExpense).toBe(40);
  });

  it('adds up several transactions in the same month', async () => {
    await saveTransaction(db, uid, expense({ amount: 100 }));
    await saveTransaction(db, uid, expense({ amount: 50, category: 'Travel' }));
    await saveTransaction(db, uid, {
      type: 'Income',
      amount: 2000,
      category: 'Salary',
      source: null,
      destination: 'HDFC',
      date: jan5,
    });

    expect(await balanceOf('HDFC')).toBe(2850);
    expect(await monthly('2026-01')).toEqual({
      totalExpense: 150,
      numExpenseTransactions: 2,
      expenseCategoryTotals: { Food: 100, Travel: 50 },
      totalIncome: 2000,
      numIncomeTransactions: 1,
      incomeCategoryTotals: { Salary: 2000 },
    });
  });

  it('moves money between both accounts on a Transfer', async () => {
    await saveTransaction(db, uid, {
      type: 'Transfer',
      amount: 300,
      category: 'Card bill',
      source: 'HDFC',
      destination: 'Amex',
      date: jan5,
    });

    expect(await balanceOf('HDFC')).toBe(700);
    expect(await balanceOf('Amex')).toBe(300);
    expect(await monthly('2026-01')).toEqual({
      numTransferTransactions: 1,
      transferCategoryTotals: { 'Card bill': 300 },
    });
  });

  it('brings an account to its real balance with an adjustment', async () => {
    await saveTransaction(
      db,
      uid,
      buildAdjustmentTransaction({ name: 'HDFC' }, -75)
    );
    expect(await balanceOf('HDFC')).toBe(925);
  });
});

describe('editing transactions', () => {
  it('moves the effect to the new amount, account and category', async () => {
    const id = await saveTransaction(db, uid, expense());
    await saveTransaction(
      db,
      uid,
      expense({ id, amount: 40, source: 'Amex', category: 'Travel' })
    );

    expect(await balanceOf('HDFC')).toBe(1000);
    expect(await balanceOf('Amex')).toBe(-40);
    expect(await monthly('2026-01')).toEqual({
      totalExpense: 40,
      numExpenseTransactions: 1,
      expenseCategoryTotals: { Food: 0, Travel: 40 },
    });
    expect(await transactionCount()).toBe(1);
  });

  it('moves analytics to the new month and day when the date changes', async () => {
    const id = await saveTransaction(db, uid, expense());
    await saveTransaction(db, uid, expense({ id, date: feb10 }));

    expect((await monthly('2026-01')).totalExpense).toBe(0);
    expect((await daily('2026-01-05')).totalExpense).toBe(0);
    expect((await monthly('2026-02')).totalExpense).toBe(100);
    expect((await daily('2026-02-10')).totalExpense).toBe(100);
  });

  it('uses the new category and amount when editing a Transfer', async () => {
    const transfer = {
      type: 'Transfer',
      amount: 300,
      category: 'Card bill',
      source: 'HDFC',
      destination: 'Amex',
      date: jan5,
    };
    const id = await saveTransaction(db, uid, transfer);
    await saveTransaction(db, uid, {
      ...transfer,
      id,
      amount: 500,
      category: 'Savings',
    });

    expect(await balanceOf('HDFC')).toBe(500);
    expect(await balanceOf('Amex')).toBe(500);
    expect(await monthly('2026-01')).toEqual({
      numTransferTransactions: 1,
      transferCategoryTotals: { 'Card bill': 0, Savings: 500 },
    });
  });

  it('moves the count to the new type when the type changes', async () => {
    const id = await saveTransaction(db, uid, expense());
    await saveTransaction(db, uid, {
      id,
      type: 'Income',
      amount: 100,
      category: 'Refund',
      source: null,
      destination: 'HDFC',
      date: jan5,
    });

    expect(await balanceOf('HDFC')).toBe(1100);
    expect(await monthly('2026-01')).toMatchObject({
      totalExpense: 0,
      numExpenseTransactions: 0,
      totalIncome: 100,
      numIncomeTransactions: 1,
    });
  });

  it('removes the Splitwise credit when the split is removed', async () => {
    const id = await saveTransaction(db, uid, expense({ splitAmount: 60 }));
    await saveTransaction(db, uid, expense({ id, splitAmount: 0 }));

    expect(await balanceOf('Splitwise')).toBe(0);
    expect((await monthly('2026-01')).totalExpense).toBe(100);
  });

  it('fails without changing anything when the transaction no longer exists', async () => {
    await expect(
      saveTransaction(db, uid, expense({ id: 'missing' }))
    ).rejects.toThrow('Transaction does not exist!');
    expect(await balanceOf('HDFC')).toBe(1000);
  });
});

describe('deleting transactions', () => {
  it('reverts balances and analytics', async () => {
    const id = await saveTransaction(db, uid, expense({ splitAmount: 30 }));
    await deleteTransactions(db, uid, [id]);

    expect(await transactionCount()).toBe(0);
    expect(await balanceOf('HDFC')).toBe(1000);
    expect(await balanceOf('Splitwise')).toBe(0);
    expect(await monthly('2026-01')).toEqual({
      totalExpense: 0,
      numExpenseTransactions: 0,
      expenseCategoryTotals: { Food: 0 },
    });
  });

  it('deletes several transactions of different types at once', async () => {
    const a = await saveTransaction(db, uid, expense());
    const b = await saveTransaction(db, uid, {
      type: 'Transfer',
      amount: 200,
      category: 'Move',
      source: 'HDFC',
      destination: 'Amex',
      date: feb10,
    });
    const keep = await saveTransaction(db, uid, expense({ amount: 10 }));
    await deleteTransactions(db, uid, [a, b]);

    expect(await transactionCount()).toBe(1);
    expect(
      (await getDoc(doc(db, 'users', uid, 'transactions', keep))).exists()
    ).toBe(true);
    expect(await balanceOf('HDFC')).toBe(990);
    expect(await balanceOf('Amex')).toBe(0);
  });

  it('skips ids that are already gone', async () => {
    const id = await saveTransaction(db, uid, expense());
    await deleteTransactions(db, uid, [id]);
    await deleteTransactions(db, uid, [id, 'never-existed']);

    expect(await balanceOf('HDFC')).toBe(1000);
  });

  it('reverts only once when the same transaction is deleted twice at the same time', async () => {
    const id = await saveTransaction(db, uid, expense());
    await Promise.all([
      deleteTransactions(db, uid, [id]),
      deleteTransactions(db, uid, [id]),
    ]);

    expect(await balanceOf('HDFC')).toBe(1000);
    expect((await monthly('2026-01')).numExpenseTransactions).toBe(0);
  });
});

describe('joint accounts', () => {
  const fund = (source, amount, overrides = {}) => ({
    type: 'Transfer',
    amount,
    category: source === PARTNER ? 'Partner contribution' : 'Joint funding',
    source,
    destination: 'Joint',
    date: jan5,
    ...overrides,
  });
  const household = (amount, overrides = {}) =>
    expense({ amount, source: 'Joint', category: 'Groceries', ...overrides });

  it('runs the agreed example end to end without double counting', async () => {
    await saveTransaction(db, uid, fund('HDFC', 10000));
    await saveTransaction(db, uid, fund(PARTNER, 6000));
    await saveTransaction(db, uid, household(2000));

    expect(await balanceOf('HDFC')).toBe(-9000);
    expect(await balanceOf('Joint')).toBe(14000);
    expect(await balanceOf('Splitwise')).toBe(2000);
    expect(await monthly('2026-01')).toEqual({
      numTransferTransactions: 2,
      transferCategoryTotals: {
        'Joint funding': 10000,
        'Partner contribution': 6000,
      },
      totalExpense: 1000,
      numExpenseTransactions: 1,
      expenseCategoryTotals: { Groceries: 1000 },
    });
  });

  it('stores the partner contribution with a null source and the Splitwise amount', async () => {
    const id = await saveTransaction(db, uid, fund(PARTNER, 6000));
    const stored = await storedTx(id);
    expect(stored).toMatchObject({
      source: null,
      sourceId: null,
      destination: 'Joint',
      destinationId: ids.Joint,
      splitwiseAmountPaise: -300000,
      involvedAccounts: ['Joint', 'Splitwise'],
    });
  });

  it('records half as owed when money is taken out of the joint account', async () => {
    await saveTransaction(db, uid, fund(PARTNER, 6000));
    await saveTransaction(db, uid, {
      type: 'Transfer',
      amount: 4000,
      category: 'Withdrawal',
      source: 'Joint',
      destination: 'HDFC',
      date: jan5,
    });

    expect(await balanceOf('Joint')).toBe(2000);
    expect(await balanceOf('HDFC')).toBe(5000);
    expect(await balanceOf('Splitwise')).toBe(-5000);
  });

  it('records it as owed to you when your partner takes money out', async () => {
    await saveTransaction(db, uid, fund('HDFC', 10000));
    await saveTransaction(db, uid, {
      type: 'Transfer',
      amount: 4000,
      category: 'Withdrawal',
      source: 'Joint',
      destination: PARTNER,
      date: jan5,
    });

    expect(await balanceOf('Joint')).toBe(6000);
    expect(await balanceOf('Splitwise')).toBe(7000);
  });

  it('counts half of a refund into the joint account as income, without Splitwise', async () => {
    await saveTransaction(db, uid, {
      type: 'Income',
      amount: 500,
      category: 'Refund',
      source: null,
      destination: 'Joint',
      date: jan5,
    });

    expect(await balanceOf('Joint')).toBe(500);
    expect(await balanceOf('Splitwise')).toBe(0);
    expect((await monthly('2026-01')).totalIncome).toBe(250);
  });

  it('adjusts a joint account by the full difference and counts your share', async () => {
    await saveTransaction(db, uid, fund(PARTNER, 1000));
    const joint = { name: 'Joint', myShare: 0.5 };
    await saveTransaction(
      db,
      uid,
      buildAdjustmentTransaction(joint, 200, jan5)
    );
    await saveTransaction(
      db,
      uid,
      buildAdjustmentTransaction(joint, -50, jan5)
    );

    expect(await balanceOf('Joint')).toBe(1150);
    expect(await monthly('2026-01')).toMatchObject({
      totalIncome: 100,
      totalExpense: 25,
    });
  });

  it('reverts the Splitwise amount when a contribution is deleted', async () => {
    const id = await saveTransaction(db, uid, fund(PARTNER, 6000));
    await deleteTransactions(db, uid, [id]);

    expect(await balanceOf('Joint')).toBe(0);
    expect(await balanceOf('Splitwise')).toBe(0);
  });

  it('recomputes the Splitwise amount when a contribution is edited', async () => {
    const id = await saveTransaction(db, uid, fund(PARTNER, 6000));
    await saveTransaction(db, uid, fund('HDFC', 8000, { id }));

    expect(await balanceOf('Joint')).toBe(8000);
    expect(await balanceOf('HDFC')).toBe(-7000);
    expect(await balanceOf('Splitwise')).toBe(4000);
  });

  it('drops myShare when a household expense is moved to a personal account', async () => {
    const id = await saveTransaction(db, uid, household(2000));
    await saveTransaction(db, uid, expense({ id, amount: 2000 }));

    const stored = await storedTx(id);
    expect(stored).not.toHaveProperty('myShare');
    expect(await balanceOf('Joint')).toBe(0);
    expect(await balanceOf('HDFC')).toBe(-1000);
    expect((await monthly('2026-01')).totalExpense).toBe(2000);
  });

  it('reverts with the share stored on the transaction, even if the account share changed', async () => {
    const id = await saveTransaction(db, uid, household(2000));
    await updateDoc(doc(db, 'users', uid, 'accounts', ids.Joint), {
      myShare: 0.25,
    });
    await deleteTransactions(db, uid, [id]);

    expect((await monthly('2026-01')).totalExpense).toBe(0);
  });
});

describe('money in whole paise', () => {
  it('keeps running totals exact where rupee decimals would drift', async () => {
    // 0.1 + 0.2 !== 0.3 in floating point; in paise it is 10 + 20 = 30.
    await saveTransaction(db, uid, expense({ amount: 0.1 }));
    await saveTransaction(db, uid, expense({ amount: 0.2 }));

    expect(await balanceOf('HDFC')).toBe(999.7);
    expect((await monthly('2026-01')).totalExpense).toBe(0.3);
  });

  it('stores every money field as an integer', async () => {
    const id = await saveTransaction(
      db,
      uid,
      expense({ amount: 320.55, splitAmount: 100.25 })
    );
    const stored = await storedTx(id);
    expect(stored.amountPaise).toBe(32055);
    expect(stored.splitAmountPaise).toBe(10025);
  });
});

describe('accounts by id', () => {
  it('keeps balances right after an account is renamed', async () => {
    const id = await saveTransaction(db, uid, expense());
    await saveAccount(db, uid, {
      id: ids.HDFC,
      name: 'HDFC Savings',
      type: 'Bank',
    });
    await deleteTransactions(db, uid, [id]);

    expect(await balanceOf('HDFC')).toBe(1000);
  });

  it('copies a rename onto existing transactions, including the account filter', async () => {
    const a = await saveTransaction(db, uid, expense({ splitAmount: 20 }));
    const b = await saveTransaction(db, uid, {
      type: 'Transfer',
      amount: 50,
      category: 'Move',
      source: 'Amex',
      destination: 'HDFC',
      date: jan5,
    });
    const untouched = await saveTransaction(
      db,
      uid,
      expense({ source: 'Amex' })
    );
    await saveAccount(db, uid, {
      id: ids.HDFC,
      name: 'HDFC Savings',
      type: 'Bank',
    });

    expect(await storedTx(a)).toMatchObject({
      source: 'HDFC Savings',
      involvedAccounts: ['HDFC Savings', 'Splitwise'],
    });
    expect(await storedTx(b)).toMatchObject({
      source: 'Amex',
      destination: 'HDFC Savings',
      involvedAccounts: ['Amex', 'HDFC Savings'],
    });
    expect((await storedTx(untouched)).involvedAccounts).toEqual(['Amex']);
  });

  it('renames the Splitwise account on transactions that only split into it', async () => {
    const id = await saveTransaction(db, uid, expense({ splitAmount: 20 }));
    await saveAccount(db, uid, {
      id: ids.Splitwise,
      name: 'SW',
      type: 'Splitwise',
    });

    expect((await storedTx(id)).involvedAccounts).toEqual(['HDFC', 'SW']);
  });

  it('creates accounts with a paise balance and, for joint accounts, myShare', async () => {
    const id = await saveAccount(db, uid, {
      name: 'Trip',
      type: 'Wallet',
      balance: 1234.5,
      myShare: 0.5,
    });
    const stored = (await getDoc(doc(db, 'users', uid, 'accounts', id))).data();
    expect(stored).toEqual({
      name: 'Trip',
      type: 'Wallet',
      balancePaise: 123450,
      myShare: 0.5,
    });
  });
});

describe('analytics dates', () => {
  it('files a late-night transaction under its India date', async () => {
    // 23:30 IST on 31 Jan is 18:00 UTC.
    await saveTransaction(
      db,
      uid,
      expense({ date: new Date('2026-01-31T18:00:00Z') })
    );
    expect((await daily('2026-01-31')).totalExpense).toBe(100);
    expect((await monthly('2026-01')).totalExpense).toBe(100);
  });
});

describe('archiving old transactions', () => {
  // "Today" is 12 Dec 2026, so everything before 1 June 2026 is archived.
  const now = new Date('2026-12-12T10:00:00+05:30');
  const april = (day) => new Date(`2026-04-${day}T10:00:00+05:30`);

  const allTransactions = async () =>
    (await getDocs(collection(db, 'users', uid, 'transactions'))).docs.map(
      (d) => ({ id: d.id, ...d.data() })
    );

  it('replaces old transactions with summaries and keeps balances and analytics', async () => {
    await saveTransaction(db, uid, expense({ amount: 100, date: april('03') }));
    await saveTransaction(
      db,
      uid,
      expense({ amount: 50, splitAmount: 20, date: april('09') })
    );
    await saveTransaction(db, uid, expense({ amount: 30, date: april('15') }));
    await saveTransaction(
      db,
      uid,
      expense({ amount: 10, category: 'Travel', date: april('20') })
    );
    const recentId = await saveTransaction(
      db,
      uid,
      expense({ amount: 5, date: new Date('2026-06-02T10:00:00+05:30') })
    );
    const before = {
      hdfc: await balanceOf('HDFC'),
      splitwise: await balanceOf('Splitwise'),
      month: await monthly('2026-04'),
      day: await daily('2026-04-03'),
    };

    const { plan, docs, monthId } = await loadArchivePlan(db, uid, now);
    expect(monthId).toBe('2026-06');
    expect(docs).toHaveLength(4);
    expect(plan).toMatchObject({ before: 4, after: 2 });

    expect(await applyArchivePlan(db, uid, plan)).toEqual({
      archived: 2,
      skipped: 0,
    });

    const txs = await allTransactions();
    expect(txs).toHaveLength(3);
    expect(txs.find((t) => t.id === recentId)).toBeTruthy();
    const food = txs.find((t) => t.archived && t.category === 'Food');
    expect(food).toMatchObject({
      amountPaise: 18000,
      splitAmountPaise: 2000,
      archivedCount: 3,
      sourceId: ids.HDFC,
      involvedAccounts: ['HDFC', 'Splitwise'],
    });
    expect(food.date.toDate()).toEqual(new Date('2026-04-01T00:00:00+05:30'));

    expect(await balanceOf('HDFC')).toBe(before.hdfc);
    expect(await balanceOf('Splitwise')).toBe(before.splitwise);
    expect(await monthly('2026-04')).toEqual(before.month);
    expect(await daily('2026-04-03')).toEqual(before.day);

    // A second run has nothing to do.
    const again = await loadArchivePlan(db, uid, now);
    expect(again.plan.groups).toEqual([]);
  });

  it('skips a group whose transactions changed since the plan', async () => {
    const a = await saveTransaction(db, uid, expense({ date: april('03') }));
    await saveTransaction(db, uid, expense({ date: april('04') }));
    await saveTransaction(
      db,
      uid,
      expense({ category: 'Travel', date: april('05') })
    );
    const { plan } = await loadArchivePlan(db, uid, now);
    await deleteTransactions(db, uid, [a]);

    expect(await applyArchivePlan(db, uid, plan)).toEqual({
      archived: 1,
      skipped: 1,
    });
    // Running again picks up the rest.
    const { plan: rest } = await loadArchivePlan(db, uid, now);
    await applyArchivePlan(db, uid, rest);
    const txs = await allTransactions();
    expect(txs).toHaveLength(2);
    expect(txs.every((t) => t.archived)).toBe(true);
  });

  it('refuses to edit or delete a summary', async () => {
    await saveTransaction(db, uid, expense({ date: april('03') }));
    const { plan } = await loadArchivePlan(db, uid, now);
    await applyArchivePlan(db, uid, plan);
    const [summary] = await allTransactions();

    await expect(deleteTransactions(db, uid, [summary.id])).rejects.toThrow(
      ARCHIVED_READ_ONLY
    );
    await expect(
      saveTransaction(db, uid, { ...expense(), id: summary.id })
    ).rejects.toThrow(ARCHIVED_READ_ONLY);
    expect(await transactionCount()).toBe(1);
  });
});

describe('closing accounts', () => {
  const now = new Date('2026-12-12T10:00:00+05:30');

  it('lists unused accounts, split by balance', async () => {
    await saveTransaction(
      db,
      uid,
      expense({ date: new Date('2026-11-01T10:00:00+05:30') })
    );
    // Amex was last used before the cutoff; Joint never.
    await saveTransaction(
      db,
      uid,
      expense({ source: 'Amex', date: new Date('2026-03-01T10:00:00+05:30') })
    );
    const { closable, withBalance } = await loadInactiveAccounts(db, uid, now);
    // Splitwise is never offered: splits are recorded on it.
    expect(closable.map((a) => a.name)).toEqual(['Joint']);
    expect(withBalance.map((a) => a.name)).toEqual(['Amex']); // owes 100
  });

  it('closes only zero-balance accounts, and reopens them', async () => {
    await setAccountClosed(db, uid, ids.Amex, true);
    const ref = doc(db, 'users', uid, 'accounts', ids.Amex);
    expect((await getDoc(ref)).data().closed).toBe(true);

    await setAccountClosed(db, uid, ids.Amex, false);
    expect((await getDoc(ref)).data()).not.toHaveProperty('closed');

    await expect(setAccountClosed(db, uid, ids.HDFC, true)).rejects.toThrow(
      'zero balance'
    );
    await expect(
      setAccountClosed(db, uid, ids.Splitwise, true)
    ).rejects.toThrow('Splitwise');
  });
});
