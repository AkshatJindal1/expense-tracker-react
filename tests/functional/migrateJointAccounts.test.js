// Runs the switch-over script against the emulator on old-style data, then
// checks the new transaction code works correctly on the migrated data.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import {
  initializeApp as initClientApp,
  deleteApp as deleteClientApp,
} from 'firebase/app';
import {
  connectFirestoreEmulator,
  getFirestore as getClientFirestore,
  terminate,
} from 'firebase/firestore';
import { migrateJointAccounts } from '../../scripts/migrate-joint-accounts.mjs';
import { deleteTransactions } from '../../src/lib/transactionStore.js';

const PROJECT_ID = 'demo-expense-tracker';
const [host, port] = (
  process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080'
).split(':');

let adminApp;
let db;
let clientApp;
let clientDb;
let uid;
let user;

beforeAll(() => {
  // firebase-admin reaches the emulator through FIRESTORE_EMULATOR_HOST,
  // which `firebase emulators:exec` sets.
  process.env.FIRESTORE_EMULATOR_HOST ||= `${host}:${port}`;
  adminApp = initializeApp({ projectId: PROJECT_ID }, 'migration-tests');
  db = getFirestore(adminApp);
  clientApp = initClientApp({ projectId: PROJECT_ID }, 'migration-client');
  clientDb = getClientFirestore(clientApp);
  connectFirestoreEmulator(clientDb, host, Number(port));
});

afterAll(async () => {
  await terminate(clientDb);
  await deleteClientApp(clientApp);
  await deleteApp(adminApp);
});

const jan5 = new Date(2026, 0, 5, 10, 0);
const ids = {};

// Old model: Joint stores the user's half (500 of a real 1000), and expenses
// from it store half the amount.
beforeEach(async () => {
  uid = `user-${crypto.randomUUID()}`;
  user = db.collection('users').doc(uid);
  const accounts = [
    { key: 'hdfc', name: 'HDFC', type: 'Bank', balance: 1000 },
    { key: 'sw', name: 'Splitwise', type: 'Splitwise', balance: 0 },
    { key: 'joint', name: 'Joint', type: 'Bank', balance: 500, isShared: true },
  ];
  for (const { key, ...data } of accounts) {
    ids[key] = (await user.collection('accounts').add(data)).id;
  }
  const txs = [
    {
      key: 'expense',
      type: 'Expense',
      amount: 1000, // half of a real 2000
      category: 'Groceries',
      source: 'Joint',
      date: jan5,
    },
    {
      key: 'incomeAdj',
      type: 'Income',
      amount: 100, // half of a real 200 adjustment
      category: 'Income Adjustment',
      destination: 'Joint',
      date: jan5,
    },
    {
      key: 'transferIn',
      type: 'Transfer',
      amount: 3000,
      category: 'Joint funding',
      source: 'HDFC',
      destination: 'Joint',
      date: jan5,
    },
    {
      key: 'splitExpense',
      type: 'Expense',
      amount: 400,
      splitAmount: 100,
      category: 'Food',
      source: 'Joint',
      date: jan5,
    },
    {
      key: 'personal',
      type: 'Expense',
      amount: 50,
      category: 'Food',
      source: 'HDFC',
      date: jan5,
    },
  ];
  for (const { key, ...data } of txs) {
    ids[key] = (await user.collection('transactions').add(data)).id;
  }
  await db
    .collection('analytics')
    .doc(uid)
    .collection('monthly')
    .doc('2026-01')
    .set({ totalExpense: 1000, expenseCategoryTotals: { Groceries: 1000 } });
});

const txData = async (key) =>
  (await user.collection('transactions').doc(ids[key]).get()).data();

describe('migrateJointAccounts', () => {
  it('changes nothing on a dry run', async () => {
    const plan = await migrateJointAccounts(db, uid, { Joint: 14000 });

    expect(plan.accounts).toHaveLength(1);
    expect(
      (await user.collection('accounts').doc(ids.joint).get()).data()
    ).toMatchObject({ balance: 500, isShared: true });
    expect((await txData('expense')).amount).toBe(1000);
  });

  it('plans exactly the expected changes', async () => {
    const plan = await migrateJointAccounts(db, uid, { Joint: 14000 });

    expect(
      plan.accounts.map(({ name, oldBalance, newBalance }) => ({
        name,
        oldBalance,
        newBalance,
      }))
    ).toEqual([{ name: 'Joint', oldBalance: 500, newBalance: 14000 }]);
    expect(plan.transactions.map((t) => t.id).sort()).toEqual(
      [ids.expense, ids.incomeAdj].sort()
    );
    expect(plan.skipped.map((t) => t.id)).toEqual([ids.splitExpense]);
  });

  it('converts the account and the half-amount transactions when applied', async () => {
    await migrateJointAccounts(db, uid, { Joint: 14000 }, { apply: true });

    const joint = (
      await user.collection('accounts').doc(ids.joint).get()
    ).data();
    expect(joint).toEqual({
      name: 'Joint',
      type: 'Bank',
      balance: 14000,
      myShare: 0.5,
    });
    expect(await txData('expense')).toMatchObject({
      amount: 2000,
      myShare: 0.5,
    });
    expect(await txData('incomeAdj')).toMatchObject({
      amount: 200,
      myShare: 0.5,
    });
    expect(await txData('transferIn')).not.toHaveProperty('myShare');
    expect(await txData('splitExpense')).toMatchObject({ amount: 400 });
    expect(await txData('splitExpense')).not.toHaveProperty('myShare');
    expect(await txData('personal')).toMatchObject({ amount: 50 });
  });

  it('is safe to run twice', async () => {
    await migrateJointAccounts(db, uid, { Joint: 14000 }, { apply: true });
    const second = await migrateJointAccounts(db, uid, {}, { apply: true });

    expect(second.accounts).toEqual([]);
    expect(second.transactions).toEqual([]);
    expect((await txData('expense')).amount).toBe(2000);
  });

  it('refuses to run without the real balance of every shared account', async () => {
    await expect(migrateJointAccounts(db, uid, {})).rejects.toThrow(
      'Real balance needed for shared account(s): Joint'
    );
  });

  it('leaves analytics consistent: deleting a migrated expense removes what was counted', async () => {
    await migrateJointAccounts(db, uid, { Joint: 14000 }, { apply: true });
    await deleteTransactions(clientDb, uid, [ids.expense]);

    const monthly = (
      await db
        .collection('analytics')
        .doc(uid)
        .collection('monthly')
        .doc('2026-01')
        .get()
    ).data();
    expect(monthly.totalExpense).toBe(0);
    expect(monthly.expenseCategoryTotals.Groceries).toBe(0);
    // The real joint balance gets the full 2000 back.
    expect(
      (await user.collection('accounts').doc(ids.joint).get()).data().balance
    ).toBe(16000);
  });
});
