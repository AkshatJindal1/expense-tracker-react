// Runs the real Firestore writes against the local emulator.
// Start it with `npm run test:functional`, which wraps these tests in
// `firebase emulators:exec`.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import {
  addDoc,
  collection,
  connectFirestoreEmulator,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  terminate,
  updateDoc,
} from 'firebase/firestore';
import {
  deleteTransactions,
  saveTransaction,
} from '../../src/lib/transactionStore.js';
import {
  PARTNER,
  buildAdjustmentTransaction,
} from '../../src/lib/transactions.js';

const PROJECT_ID = 'demo-expense-tracker';
const [host, port] = (
  process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080'
).split(':');

let app;
let db;
let uid;
let ids; // account name -> id

beforeAll(() => {
  app = initializeApp({ projectId: PROJECT_ID }, 'functional-tests');
  db = getFirestore(app);
  connectFirestoreEmulator(db, host, Number(port));
});

afterAll(async () => {
  await terminate(db);
  await deleteApp(app);
});

// Every test gets its own user, so tests never see each other's data.
beforeEach(async () => {
  uid = `user-${crypto.randomUUID()}`;
  ids = {};
  const seed = [
    { name: 'HDFC', type: 'Bank', balance: 1000 },
    { name: 'Amex', type: 'Credit Card', balance: 0 },
    { name: 'Splitwise', type: 'Splitwise', balance: 0 },
    // Joint accounts hold their real balance; myShare is the user's part.
    { name: 'Joint', type: 'Bank', balance: 0, myShare: 0.5 },
  ];
  for (const account of seed) {
    const ref = await addDoc(collection(db, 'users', uid, 'accounts'), account);
    ids[account.name] = ref.id;
  }
});

const balanceOf = async (name) =>
  (await getDoc(doc(db, 'users', uid, 'accounts', ids[name]))).data().balance;

const monthly = async (monthId) =>
  (await getDoc(doc(db, 'analytics', uid, 'monthly', monthId))).data();

const daily = async (dayId) =>
  (await getDoc(doc(db, 'analytics', uid, 'daily', dayId))).data();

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

    const stored = (
      await getDoc(doc(db, 'users', uid, 'transactions', id))
    ).data();
    expect(stored).toMatchObject({
      type: 'Expense',
      amount: 100,
      involvedAccounts: ['HDFC'],
    });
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
    const stored = (
      await getDoc(doc(db, 'users', uid, 'transactions', id))
    ).data();
    expect(stored).toMatchObject({
      source: null,
      destination: 'Joint',
      splitwiseAmount: -3000,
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

    const stored = (
      await getDoc(doc(db, 'users', uid, 'transactions', id))
    ).data();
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
