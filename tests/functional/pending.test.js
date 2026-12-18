// Reviewing imported emails (src/lib/pendingStore.js and saveTransaction's
// pendingId) on the emulator, signed in as an allowed user so the rules for
// users/{uid}/pending apply.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { doc, getDoc, getDocs, setDoc, collection } from 'firebase/firestore';
import {
  saveAccount,
  saveTransaction,
} from '../../src/lib/transactionStore.js';
import {
  dismissPending,
  findSimilarTransaction,
  getLinkedTransaction,
  keepPending,
  newPendingQuery,
  pendingFromSnapshot,
} from '../../src/lib/pendingStore.js';
import { OWNER, createTestEnv } from './emulator.js';

const uid = OWNER;
let testEnv;
let db;
let card;
let bank;

const pendingRef = (id) => doc(db, 'users', uid, 'pending', id);
const emailDate = new Date('2026-12-14T07:17:47Z');

beforeAll(async () => {
  testEnv = await createTestEnv();
  db = testEnv.authenticatedContext(uid).firestore();
});

afterAll(async () => {
  await testEnv.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  card = await saveAccount(db, uid, {
    name: 'HDFC card',
    type: 'Credit Card',
    balance: 0,
    last4: ['8888'],
  });
  bank = await saveAccount(db, uid, { name: 'Axis', type: 'Bank', balance: 0 });
  // Only the importEmail function creates pending emails.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    for (const id of ['gmail_a', 'gmail_b']) {
      await setDoc(doc(ctx.firestore(), 'users', uid, 'pending', id), {
        source: 'gmail',
        sender: 'bank@gmail.com',
        messageId: id.slice(6),
        from: 'alerts@hdfcbank.bank.in',
        subject: 'A payment was made using your Credit Card',
        text: 'Rs. 349.00 has been debited ...',
        date: emailDate,
        receivedAt: emailDate,
        status: 'new',
      });
    }
  });
});

const newPending = async () =>
  (await getDocs(newPendingQuery(db, uid))).docs.map(pendingFromSnapshot);

const expense = (fields = {}) => ({
  type: 'Expense',
  amount: 349,
  categoryId: 'food',
  sourceId: card,
  destinationId: null,
  date: emailDate,
  notes: 'GROCERY MART PRIVATE',
  splitAmount: 0,
  ...fields,
});

describe('reviewing imported emails', () => {
  it('lists the new ones with JS dates', async () => {
    const items = await newPending();
    expect(items.map((i) => i.id).sort()).toEqual(['gmail_a', 'gmail_b']);
    expect(items[0].date).toEqual(emailDate);
  });

  it('adding one saves the transaction, marks the email and drops its text in the same write', async () => {
    const id = await saveTransaction(
      db,
      uid,
      expense({ pendingId: 'gmail_a' })
    );

    const email = (await getDoc(pendingRef('gmail_a'))).data();
    expect(email.status).toBe('added');
    expect(email.transactionId).toBe(id);
    expect(email).not.toHaveProperty('text');
    expect(email.subject).toBe('A payment was made using your Credit Card');
    const tx = (await getDoc(doc(db, 'users', uid, 'transactions', id))).data();
    expect(tx).not.toHaveProperty('pendingId');
    expect(tx.amountPaise).toBe(34900);
    expect((await newPending()).map((i) => i.id)).toEqual(['gmail_b']);
  });

  it('adds nothing when the email is gone (no transaction without its email)', async () => {
    await expect(
      saveTransaction(db, uid, expense({ pendingId: 'gmail_missing' }))
    ).rejects.toThrow();
    expect(
      (await getDocs(collection(db, 'users', uid, 'transactions'))).size
    ).toBe(0);
  });

  it('remembers the chosen category for the merchant, latest choice winning', async () => {
    const ref = doc(db, 'users', uid, 'settings', 'merchantCategories');
    await saveTransaction(
      db,
      uid,
      expense({ pendingId: 'gmail_a', rememberMerchant: 'GROCERY MART PRIVA' })
    );
    expect((await getDoc(ref)).data()).toEqual({
      categories: { 'Expense|GROCERY MART': 'food' },
    });

    await saveTransaction(
      db,
      uid,
      expense({
        pendingId: 'gmail_b',
        rememberMerchant: 'Grocery Mart Pvt Ltd',
        categoryId: 'groceries',
      })
    );
    expect((await getDoc(ref)).data().categories).toEqual({
      'Expense|GROCERY MART': 'groceries',
    });
  });

  it('remembers nothing for transactions not from an email', async () => {
    await saveTransaction(
      db,
      uid,
      expense({ rememberMerchant: 'GROCERY MART PRIVA' })
    );
    expect(
      (
        await getDoc(doc(db, 'users', uid, 'settings', 'merchantCategories'))
      ).exists()
    ).toBe(false);
  });

  it('adds an email and its Splitwise entry as one transaction with the split', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(
        doc(ctx.firestore(), 'users', uid, 'pending', 'splitwise_9'),
        {
          source: 'splitwise',
          description: 'Dinner',
          date: emailDate,
          receivedAt: emailDate,
          status: 'new',
        }
      );
    });
    const id = await saveTransaction(
      db,
      uid,
      expense({
        pendingId: 'gmail_a',
        alsoPendingIds: ['splitwise_9'],
        splitAmount: 200,
      })
    );
    for (const pid of ['gmail_a', 'splitwise_9']) {
      expect((await getDoc(pendingRef(pid))).data()).toMatchObject({
        status: 'added',
        transactionId: id,
      });
    }
    const tx = (await getDoc(doc(db, 'users', uid, 'transactions', id))).data();
    expect(tx.splitAmountPaise).toBe(20000);
  });

  it('puts a Splitwise split on a transaction already added, marking the item', async () => {
    await saveAccount(db, uid, {
      name: 'Splitwise',
      type: 'Splitwise',
      balance: 0,
    });
    const txId = await saveTransaction(db, uid, expense());
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(
        doc(ctx.firestore(), 'users', uid, 'pending', 'splitwise_9'),
        {
          source: 'splitwise',
          status: 'changed',
          transactionId: txId,
          previous: { myOwed: 100 },
          changedAt: emailDate,
          date: emailDate,
          receivedAt: emailDate,
        }
      );
    });

    const tx = await getLinkedTransaction(db, uid, txId);
    expect(tx).toMatchObject({ id: txId, amount: 349, splitAmount: 0 });
    await saveTransaction(db, uid, {
      ...tx,
      splitAmount: 249,
      id: txId,
      pendingId: 'splitwise_9',
    });

    const saved = (
      await getDoc(doc(db, 'users', uid, 'transactions', txId))
    ).data();
    expect(saved.splitAmountPaise).toBe(24900);
    const item = (await getDoc(pendingRef('splitwise_9'))).data();
    expect(item).toMatchObject({ status: 'added', transactionId: txId });
    expect(item).not.toHaveProperty('previous');
    expect(item).not.toHaveProperty('changedAt');
    expect(await getLinkedTransaction(db, uid, 'missing')).toBeNull();
  });

  it('lists Splitwise changes and keeps one as is', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(
        doc(ctx.firestore(), 'users', uid, 'pending', 'splitwise_9'),
        {
          source: 'splitwise',
          status: 'changed',
          transactionId: 't1',
          previous: { myOwed: 100 },
          changedAt: emailDate,
          date: emailDate,
          receivedAt: emailDate,
        }
      );
    });
    expect((await newPending()).map((i) => i.id).sort()).toEqual([
      'gmail_a',
      'gmail_b',
      'splitwise_9',
    ]);
    await keepPending(db, uid, 'splitwise_9');
    const item = (await getDoc(pendingRef('splitwise_9'))).data();
    expect(item.status).toBe('added');
    expect(item).not.toHaveProperty('previous');
  });

  it('dismissing one drops its text and takes it off the list', async () => {
    await dismissPending(db, uid, 'gmail_a');
    const email = (await getDoc(pendingRef('gmail_a'))).data();
    expect(email.status).toBe('dismissed');
    expect(email).not.toHaveProperty('text');
    expect((await newPending()).map((i) => i.id)).toEqual(['gmail_b']);
  });

  it('finds a transaction already added by hand: same amount, within a day, same account', async () => {
    const existing = await saveTransaction(
      db,
      uid,
      expense({ date: new Date('2026-12-14T09:00:00Z') })
    );
    const find = (fields) =>
      findSimilarTransaction(db, uid, {
        amount: 349,
        date: emailDate,
        accountId: card,
        ...fields,
      });

    expect(await find({})).toBe(existing);
    expect(await find({ accountId: undefined })).toBe(existing);
    expect(await find({ amount: 350 })).toBeNull();
    expect(await find({ accountId: bank })).toBeNull();
    expect(await find({ date: new Date('2026-12-16T09:00:00Z') })).toBeNull();
    // Added by hand (no bank id): an alert with an id still matches.
    expect(await find({ txnRef: '111' })).toBe(existing);
  });

  it('tells alerts apart by the bank transaction id stored when added', async () => {
    const added = await saveTransaction(
      db,
      uid,
      expense({ txnRef: '111', date: new Date('2026-12-10T09:00:00Z') })
    );
    expect(
      (await getDoc(doc(db, 'users', uid, 'transactions', added))).data().txnRef
    ).toBe('111');
    const find = (txnRef) =>
      findSimilarTransaction(db, uid, {
        amount: 349,
        date: new Date('2026-12-10T09:05:00Z'),
        accountId: card,
        txnRef,
      });

    expect(await find('111')).toBe(added);
    expect(await find('222')).toBeNull(); // same amount and time, other payment
    // Same id days later (a late duplicate alert) still matches.
    expect(
      await findSimilarTransaction(db, uid, {
        amount: 349,
        date: new Date('2026-12-14T09:00:00Z'),
        txnRef: '111',
      })
    ).toBe(added);
  });
});
