// Runs the v3 migration against the emulator on v2-format data (names on
// transactions, analytics keyed by category name), then checks the app's
// code works on the result.
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { migrateToV3 } from '../../scripts/migrate-v3.mjs';
import {
  deleteTransactions,
  saveCategory,
  saveTransaction,
} from '../../src/lib/transactionStore.js';
import { indexById, joinTransaction } from '../../src/lib/transactions.js';
import { OWNER, PROJECT_ID, createTestEnv } from './emulator.js';

let testEnv;
let adminApp;
let db;
let clientDb;
const ids = {};
const backup = join(tmpdir(), `migrate-v3-test-${process.pid}.json`);

beforeAll(async () => {
  // firebase-admin reaches the emulator through FIRESTORE_EMULATOR_HOST and
  // bypasses security rules, like the real script.
  process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
  adminApp = initializeApp({ projectId: PROJECT_ID }, 'migrate-v3-tests');
  db = getFirestore(adminApp);
  testEnv = await createTestEnv();
  clientDb = testEnv.authenticatedContext(OWNER).firestore();
});

afterAll(async () => {
  rmSync(backup, { force: true });
  await testEnv.cleanup();
  await deleteApp(adminApp);
});

const user = () => db.collection('users').doc(OWNER);
const analytics = (kind, id) =>
  db.collection('analytics').doc(OWNER).collection(kind).doc(id);
const tx = async (key) =>
  (await user().collection('transactions').doc(ids[key]).get()).data();
const allCategories = async () =>
  (await user().collection('categories').get()).docs.map((d) => ({
    id: d.id,
    ...d.data(),
  }));
const allAccounts = async () =>
  (await user().collection('accounts').get()).docs.map((d) => ({
    id: d.id,
    ...d.data(),
  }));
const jan5 = new Date('2026-01-05T04:30:00Z');

// v2 format, as the live data looks before the migration.
beforeEach(async () => {
  await testEnv.clearFirestore();
  const accounts = [
    { key: 'hdfc', name: 'HDFC', type: 'Bank', balancePaise: 954950 },
    { key: 'sw', name: 'SW Friends', type: 'Splitwise', balancePaise: 6000 },
    {
      key: 'joint',
      name: 'Joint',
      type: 'Wallet',
      balancePaise: 0,
      myShare: 0.5,
    },
  ];
  for (const { key, ...data } of accounts) {
    ids[key] = (await user().collection('accounts').add(data)).id;
  }
  const categories = [
    { key: 'food', name: 'Food', transactionType: 'Expense' },
    { key: 'foodIncome', name: 'Food', transactionType: 'Income' },
    { key: 'funding', name: 'Funding', transactionType: 'Transfer' },
    { key: 'expAdj', name: 'Expense Adjustment', transactionType: 'Expense' },
  ];
  for (const { key, ...data } of categories) {
    ids[key] = (await user().collection('categories').add(data)).id;
  }
  const txs = [
    {
      key: 'split',
      type: 'Expense',
      category: 'Food',
      source: 'HDFC',
      destination: null,
      sourceId: ids.hdfc,
      destinationId: null,
      amountPaise: 10050,
      splitAmountPaise: 6000,
      involvedAccounts: ['HDFC', 'SW Friends'],
    },
    {
      key: 'refund',
      type: 'Income',
      category: 'Food', // the Income one, same name as the Expense one
      source: null,
      destination: 'HDFC',
      sourceId: null,
      destinationId: ids.hdfc,
      amountPaise: 500,
      splitAmountPaise: 0,
      involvedAccounts: ['HDFC'],
    },
    {
      key: 'partner',
      type: 'Transfer',
      category: 'Funding',
      source: null,
      destination: 'Joint',
      sourceId: null,
      destinationId: ids.joint,
      amountPaise: 600000,
      splitAmountPaise: 0,
      splitwiseAmountPaise: -300000,
      involvedAccounts: ['Joint', 'SW Friends'],
    },
    {
      key: 'donation', // category no longer in the list
      type: 'Expense',
      category: 'Donation',
      source: 'HDFC',
      destination: null,
      sourceId: ids.hdfc,
      destinationId: null,
      amountPaise: 2000,
      splitAmountPaise: 0,
      involvedAccounts: ['HDFC'],
    },
  ];
  for (const { key, ...data } of txs) {
    const ref = await user()
      .collection('transactions')
      .add({ date: jan5, notes: '', ...data });
    ids[key] = ref.id;
  }
  const month = {
    totalExpense: 6050,
    numExpenseTransactions: 2,
    expenseCategoryTotals: { Food: 4050, Donation: 2000 },
    totalIncome: 500,
    numIncomeTransactions: 1,
    incomeCategoryTotals: { Food: 500 },
    numTransferTransactions: 1,
    // An old category used only in analytics.
    transferCategoryTotals: { Funding: 600000, 'Old move': 100 },
  };
  await analytics('monthlyPaise', '2026-01').set(month);
  await analytics('dailyPaise', '2026-01-05').set(month);
});

describe('migrateToV3', () => {
  it('writes nothing on a dry run', async () => {
    const [report] = await migrateToV3(db, { uid: OWNER });
    expect(report).toMatchObject({ transactions: expect.any(Array) });
    expect(report.transactions).toHaveLength(4);
    expect(report.analytics).toHaveLength(2);
    expect(report.mismatches).toEqual([]);
    expect(await tx('split')).toHaveProperty('category', 'Food');
    expect((await allCategories()).length).toBe(4);
  });

  it('refuses to apply without a backup file', async () => {
    await expect(migrateToV3(db, { uid: OWNER, apply: true })).rejects.toThrow(
      '--backup'
    );
    expect(await tx('split')).toHaveProperty('category');
  });

  it('stores ids only, keeps every name and total, and backs up first', async () => {
    const [report] = await migrateToV3(db, {
      uid: OWNER,
      apply: true,
      backup,
    });
    expect(report.mismatches).toEqual([]);

    const categories = await allCategories();
    const byName = (name, type) =>
      categories.find((c) => c.name === name && c.transactionType === type);
    expect(byName('Expense Adjustment', 'Expense')).toMatchObject({
      id: ids.expAdj,
      hidden: true,
      adjustment: true,
    });
    expect(byName('Income Adjustment', 'Income')).toMatchObject({
      hidden: true,
      adjustment: true,
    });
    const donation = byName('Donation', 'Expense');
    const oldMove = byName('Old move', 'Transfer');
    expect(donation).toMatchObject({ hidden: true });
    expect(oldMove).toMatchObject({ hidden: true });
    expect(categories).toHaveLength(7); // 4 + Income Adjustment, Donation, Old move

    expect(await tx('split')).toEqual({
      type: 'Expense',
      categoryId: ids.food,
      sourceId: ids.hdfc,
      destinationId: null,
      involvedAccountIds: [ids.hdfc, ids.sw],
      date: expect.anything(),
      notes: '',
      amountPaise: 10050,
      splitAmountPaise: 6000,
    });
    expect((await tx('refund')).categoryId).toBe(ids.foodIncome);
    expect(await tx('partner')).toMatchObject({
      categoryId: ids.funding,
      sourceId: null,
      involvedAccountIds: [ids.joint, ids.sw],
    });
    expect((await tx('donation')).categoryId).toBe(donation.id);

    for (const kind of ['monthlyPaise', 'dailyPaise']) {
      const id = kind === 'monthlyPaise' ? '2026-01' : '2026-01-05';
      expect((await analytics(kind, id).get()).data()).toEqual({
        totalExpense: 6050,
        numExpenseTransactions: 2,
        expenseCategoryTotals: { [ids.food]: 4050, [donation.id]: 2000 },
        totalIncome: 500,
        numIncomeTransactions: 1,
        incomeCategoryTotals: { [ids.foodIncome]: 500 },
        numTransferTransactions: 1,
        transferCategoryTotals: { [ids.funding]: 600000, [oldMove.id]: 100 },
      });
    }

    const saved = JSON.parse(readFileSync(backup, 'utf8'));
    expect(saved.users[OWNER].transactions).toHaveLength(4);
    expect(saved.users[OWNER].transactions[0].category).toBeDefined();
    expect(saved.users[OWNER].analytics).toHaveLength(2);

    // A second run has nothing to do.
    const [again] = await migrateToV3(db, { uid: OWNER });
    expect(again.categories).toEqual([]);
    expect(again.transactions).toEqual([]);
    expect(again.analytics).toEqual([]);
  });

  it('leaves data the app handles: joins, reverts, saves and renames', async () => {
    await migrateToV3(db, { uid: OWNER, apply: true, backup });

    // The app shows the same names through the join.
    const join = async (key) =>
      joinTransaction(
        await tx(key),
        indexById(await allAccounts()),
        indexById(await allCategories())
      );
    expect(await join('split')).toMatchObject({
      category: 'Food',
      source: 'HDFC',
      destination: null,
    });

    // Deleting reverts analytics under the id (rules allow it).
    await deleteTransactions(clientDb, OWNER, [ids.split]);
    const month = (await analytics('monthlyPaise', '2026-01').get()).data();
    expect(month.expenseCategoryTotals[ids.food]).toBe(0);
    expect(month).not.toHaveProperty('expenseCategoryTotals.Food');
    expect(
      (await user().collection('accounts').doc(ids.sw).get()).data()
    ).toMatchObject({ balancePaise: 0 });

    // New transactions save through the rules, with ids only.
    const id = await saveTransaction(clientDb, OWNER, {
      type: 'Expense',
      amount: 10,
      categoryId: ids.food,
      sourceId: ids.hdfc,
      date: jan5,
    });
    expect(
      (await user().collection('transactions').doc(id).get()).data()
    ).not.toHaveProperty('category');

    // A rename shows everywhere at once.
    await saveCategory(clientDb, OWNER, { id: ids.food, name: 'Dining' });
    expect((await join('refund')).category).toBe('Food'); // the Income one
    const renamed = joinTransaction(
      (await user().collection('transactions').doc(id).get()).data(),
      indexById(await allAccounts()),
      indexById(await allCategories())
    );
    expect(renamed.category).toBe('Dining');
  });
});
