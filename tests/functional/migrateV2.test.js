// Runs the v2 migration against the emulator on old-format data (rupee
// fields, names only, rupee analytics), then checks the app's new code works
// on the result.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { migrateToV2 } from '../../scripts/migrate-v2.mjs';
import {
  deleteTransactions,
  saveTransaction,
} from '../../src/lib/transactionStore.js';
import { OTHER_ALLOWED, OWNER, PROJECT_ID, createTestEnv } from './emulator.js';

let testEnv;
let adminApp;
let db;
let clientDb;
const ids = {};

beforeAll(async () => {
  // firebase-admin reaches the emulator through FIRESTORE_EMULATOR_HOST and
  // bypasses security rules, like the real script.
  process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
  adminApp = initializeApp({ projectId: PROJECT_ID }, 'migrate-v2-tests');
  db = getFirestore(adminApp);
  testEnv = await createTestEnv();
  clientDb = testEnv.authenticatedContext(OWNER).firestore();
});

afterAll(async () => {
  await testEnv.cleanup();
  await deleteApp(adminApp);
});

const user = () => db.collection('users').doc(OWNER);
const analytics = (kind, id) =>
  db.collection('analytics').doc(OWNER).collection(kind).doc(id);
const jan5 = new Date('2026-01-05T04:30:00Z');

// Old format, as the live data looks before the migration.
beforeEach(async () => {
  await testEnv.clearFirestore();
  const accounts = [
    { key: 'hdfc', name: 'HDFC', type: 'Bank', balance: 9549.5 },
    { key: 'sw', name: 'SW Friends', type: 'Splitwise', balance: 60 },
    { key: 'joint', name: 'Joint', type: 'Wallet', balance: 0, myShare: 0.5 },
  ];
  for (const { key, ...data } of accounts) {
    ids[key] = (await user().collection('accounts').add(data)).id;
  }
  const txs = [
    {
      key: 'split',
      type: 'Expense',
      amount: 100.5,
      splitAmount: 60,
      category: 'Food',
      source: 'HDFC',
      destination: null,
      involvedAccounts: ['HDFC', 'Splitwise'], // old literal name
      date: jan5,
    },
    {
      key: 'partner',
      type: 'Transfer',
      amount: 600,
      splitAmount: 0,
      splitwiseAmount: -300,
      category: 'Partner contribution',
      source: null,
      destination: 'Joint',
      involvedAccounts: ['Joint', 'SW Friends'],
      date: jan5,
    },
    {
      key: 'orphan',
      type: 'Expense',
      amount: 50,
      splitAmount: 0,
      category: 'Food',
      source: 'Closed Card',
      destination: null,
      involvedAccounts: ['Closed Card'],
      date: jan5,
    },
  ];
  for (const { key, ...data } of txs) {
    ids[key] = (await user().collection('transactions').add(data)).id;
  }
  await analytics('monthly', '2026-01').set({
    totalExpense: 0.1 + 0.2 + 90.2, // carries floating-point drift
    numExpenseTransactions: 2,
    expenseCategoryTotals: { Food: 90.5 },
    numTransferTransactions: 1,
    transferCategoryTotals: { 'Partner contribution': 600 },
  });
  await analytics('daily', '2026-01-05').set({ totalExpense: 90.5 });
  // A second user, to check every user is migrated.
  await db
    .collection('users')
    .doc(OTHER_ALLOWED)
    .collection('accounts')
    .add({ name: 'Cash', type: 'Wallet', balance: 12.34 });
});

const txData = async (key) =>
  (await user().collection('transactions').doc(ids[key]).get()).data();
const accountData = async (key) =>
  (await user().collection('accounts').doc(ids[key]).get()).data();

describe('migrateToV2', () => {
  it('changes nothing on a dry run', async () => {
    const report = await migrateToV2(db);

    expect(report.find((r) => r.uid === OWNER)).toMatchObject({
      accounts: 3,
      transactions: 3,
      analytics: 2,
    });
    expect(await accountData('hdfc')).toHaveProperty('balance', 9549.5);
    expect((await analytics('monthlyPaise', '2026-01').get()).exists).toBe(
      false
    );
  });

  it('reports names it cannot resolve', async () => {
    const report = await migrateToV2(db, { uid: OWNER });
    expect(report[0].notes).toEqual(
      expect.arrayContaining([
        `${ids.orphan}: source "Closed Card" matches no account`,
        `${ids.split}: involvedAccounts: Splitwise -> SW Friends`,
      ])
    );
  });

  it('converts accounts, transactions and analytics when applied', async () => {
    await migrateToV2(db, { apply: true });

    expect(await accountData('hdfc')).toEqual({
      name: 'HDFC',
      type: 'Bank',
      balancePaise: 954950,
    });
    expect(await txData('split')).toMatchObject({
      amountPaise: 10050,
      splitAmountPaise: 6000,
      sourceId: ids.hdfc,
      destinationId: null,
      involvedAccounts: ['HDFC', 'SW Friends'],
    });
    expect(await txData('split')).not.toHaveProperty('amount');
    expect(await txData('partner')).toMatchObject({
      splitwiseAmountPaise: -30000,
      sourceId: null,
      destinationId: ids.joint,
    });
    expect(await txData('partner')).not.toHaveProperty('splitwiseAmount');
    expect(await txData('orphan')).toMatchObject({ sourceId: null });

    expect((await analytics('monthlyPaise', '2026-01').get()).data()).toEqual({
      totalExpense: 9050,
      numExpenseTransactions: 2,
      expenseCategoryTotals: { Food: 9050 },
      numTransferTransactions: 1,
      transferCategoryTotals: { 'Partner contribution': 60000 },
    });
    expect((await analytics('dailyPaise', '2026-01-05').get()).data()).toEqual({
      totalExpense: 9050,
    });
    // The old analytics stay as a backup.
    expect((await analytics('monthly', '2026-01').get()).exists).toBe(true);
    // Every user is migrated.
    const other = await db
      .collection('users')
      .doc(OTHER_ALLOWED)
      .collection('accounts')
      .get();
    expect(other.docs[0].data()).toMatchObject({ balancePaise: 1234 });
  });

  it('is safe to run twice', async () => {
    await migrateToV2(db, { apply: true });
    const second = await migrateToV2(db, { apply: true });

    expect(second.find((r) => r.uid === OWNER)).toMatchObject({
      accounts: 0,
      transactions: 0,
      analytics: 0,
    });
    expect((await accountData('hdfc')).balancePaise).toBe(954950);
  });

  it('leaves data the new app code handles correctly', async () => {
    await migrateToV2(db, { apply: true });

    // Deleting a migrated expense reverts it exactly, by account id.
    await deleteTransactions(clientDb, OWNER, [ids.split]);
    expect((await accountData('hdfc')).balancePaise).toBe(965000);
    expect((await accountData('sw')).balancePaise).toBe(0);
    expect(
      (await analytics('monthlyPaise', '2026-01').get()).data().totalExpense
    ).toBe(5000);

    // New transactions keep adding to the converted analytics.
    await saveTransaction(clientDb, OWNER, {
      type: 'Expense',
      amount: 10,
      category: 'Food',
      source: 'HDFC',
      date: jan5,
    });
    expect(
      (await analytics('monthlyPaise', '2026-01').get()).data().totalExpense
    ).toBe(6000);
  });
});
