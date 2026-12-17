// The syncSplitwise function's logic against the emulator, with Splitwise
// replaced by a fake. Writes go through the Admin SDK, as when deployed.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import {
  readExpense,
  syncAll,
  syncUser,
} from '../../functions/src/splitwiseSync.js';
import { prunePending } from '../../functions/src/prunePending.js';
import { OTHER_ALLOWED, OWNER, PROJECT_ID } from './emulator.js';

const ME = 1001;
const FRIEND = 2002;
const KEY = 'test-api-key-123';
const now = new Date('2026-12-15T10:00:00Z');

let adminApp;
let db;

/** A Splitwise expense as get_expenses returns it. */
const expense = ({
  id = 1,
  cost = '1200.0',
  myPaid = '0.0',
  myOwed = '400.0',
  updated = '2026-12-15T09:00:00Z',
  created = '2026-12-15T09:00:00Z',
  ...fields
} = {}) => ({
  id,
  description: 'Dinner',
  cost,
  currency_code: 'INR',
  date: '2026-12-14T14:30:00Z',
  payment: false,
  category: { id: 13, name: 'Dining out' },
  created_at: created,
  updated_at: updated,
  deleted_at: null,
  users: [
    {
      user: { id: ME, first_name: 'Test', last_name: 'User' },
      user_id: ME,
      paid_share: myPaid,
      owed_share: myOwed,
    },
    {
      user: { id: FRIEND, first_name: 'Test', last_name: 'Friend' },
      user_id: FRIEND,
      paid_share: '1200.0',
      owed_share: '800.0',
    },
  ],
  ...fields,
});

/** A fake Splitwise serving `expenses`, recording the URLs asked for. */
const fakeSplitwise = (expenses, { status } = {}) => {
  const calls = [];
  const fetchJson = async (url, apiKey) => {
    calls.push({ url: new URL(url), apiKey });
    if (status) throw Object.assign(new Error('nope'), { status });
    if (url.includes('get_current_user')) {
      return { user: { id: ME, first_name: 'Test', last_name: 'User' } };
    }
    return { expenses };
  };
  return { fetchJson, calls };
};

const pendingDoc = async (id = 'splitwise_1') =>
  (await db.doc(`users/${OWNER}/pending/${id}`).get()).data();
const status = async () =>
  (await db.doc(`users/${OWNER}/settings/splitwise`).get()).data();

const clear = async () => {
  for (const path of [
    `users/${OWNER}/pending`,
    `users/${OTHER_ALLOWED}/pending`,
    'splitwiseLinks',
    'importSenders',
  ]) {
    const snap = await db.collection(path).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }
  await db.doc(`users/${OWNER}/settings/splitwise`).delete();
};

beforeAll(() => {
  process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
  adminApp = initializeApp({ projectId: PROJECT_ID }, 'splitwise-tests');
  db = getFirestore(adminApp);
});

afterAll(async () => {
  await deleteApp(adminApp);
});

beforeEach(async () => {
  await clear();
  await db.doc(`splitwiseLinks/${OWNER}`).set({ apiKey: KEY });
});

describe('readExpense', () => {
  it('keeps your part in rupees and who else is in it', () => {
    expect(readExpense(expense(), ME)).toMatchObject({
      expenseId: '1',
      description: 'Dinner',
      cost: 1200,
      currency: 'INR',
      payment: false,
      category: 'Dining out',
      myPaid: 0,
      myOwed: 400,
      others: ['Test Friend'],
      deleted: false,
    });
  });

  it('is null when you have no part in it', () => {
    expect(readExpense(expense(), 999)).toBeNull();
    expect(readExpense(expense({ myOwed: '0.0' }), ME)).toBeNull();
  });
});

describe('syncUser', () => {
  it('first run: finds who you are, looks back 14 days and queues new items', async () => {
    const { fetchJson, calls } = fakeSplitwise([expense()]);
    expect(await syncUser({ db, uid: OWNER, fetchJson, now })).toEqual({
      created: 1,
    });

    expect(calls.every((c) => c.apiKey === KEY)).toBe(true);
    const list = calls.find((c) => c.url.pathname.endsWith('get_expenses'));
    expect(list.url.searchParams.get('updated_after')).toBe(
      '2026-12-01T10:00:00.000Z'
    );
    expect(await pendingDoc()).toMatchObject({
      source: 'splitwise',
      status: 'new',
      myOwed: 400,
    });
    const link = (await db.doc(`splitwiseLinks/${OWNER}`).get()).data();
    expect(link).toMatchObject({
      apiKey: KEY,
      meId: String(ME),
      meName: 'Test User',
    });
    expect(link.cursor.toDate()).toEqual(now);
    expect(await status()).toMatchObject({
      linked: true,
      name: 'Test User',
      lastError: null,
    });
  });

  it('next runs: asks from the last run, with a minute of overlap', async () => {
    await syncUser({
      db,
      uid: OWNER,
      fetchJson: fakeSplitwise([]).fetchJson,
      now,
    });
    const { fetchJson, calls } = fakeSplitwise([]);
    await syncUser({
      db,
      uid: OWNER,
      fetchJson,
      now: new Date('2026-12-15T10:15:00Z'),
    });
    expect(calls.map((c) => c.url.pathname.split('/').pop())).toEqual([
      'get_expenses',
    ]);
    expect(calls[0].url.searchParams.get('updated_after')).toBe(
      '2026-12-15T09:59:00.000Z'
    );
  });

  it('refreshes a new item, and drops it when deleted on Splitwise', async () => {
    await syncUser({
      db,
      uid: OWNER,
      fetchJson: fakeSplitwise([expense()]).fetchJson,
      now,
    });
    await syncUser({
      db,
      uid: OWNER,
      fetchJson: fakeSplitwise([expense({ myOwed: '500.0' })]).fetchJson,
      now,
    });
    expect(await pendingDoc()).toMatchObject({ status: 'new', myOwed: 500 });

    await syncUser({
      db,
      uid: OWNER,
      fetchJson: fakeSplitwise([
        expense({ deleted_at: '2026-12-15T09:30:00Z' }),
      ]).fetchJson,
      now,
    });
    expect(await pendingDoc()).toBeUndefined();
  });

  it('flags an added item changed only when money moves, keeping the first amounts', async () => {
    await syncUser({
      db,
      uid: OWNER,
      fetchJson: fakeSplitwise([expense()]).fetchJson,
      now,
    });
    await db
      .doc(`users/${OWNER}/pending/splitwise_1`)
      .update({ status: 'added', transactionId: 't1' });

    // A new description or comment: nothing to do.
    await syncUser({
      db,
      uid: OWNER,
      fetchJson: fakeSplitwise([expense({ description: 'Dinner!' })]).fetchJson,
      now,
    });
    expect((await pendingDoc()).status).toBe('added');

    for (const owed of ['450.0', '500.0']) {
      await syncUser({
        db,
        uid: OWNER,
        fetchJson: fakeSplitwise([expense({ myOwed: owed })]).fetchJson,
        now,
      });
    }
    expect(await pendingDoc()).toMatchObject({
      status: 'changed',
      transactionId: 't1',
      myOwed: 500,
      previous: {
        cost: 1200,
        myPaid: 0,
        myOwed: 400,
        currency: 'INR',
        deleted: false,
      },
    });

    await syncUser({
      db,
      uid: OWNER,
      fetchJson: fakeSplitwise([
        expense({ deleted_at: '2026-12-15T09:30:00Z' }),
      ]).fetchJson,
      now,
    });
    expect(await pendingDoc()).toMatchObject({
      status: 'changed',
      deleted: true,
    });
  });

  it('leaves dismissed items dismissed', async () => {
    await syncUser({
      db,
      uid: OWNER,
      fetchJson: fakeSplitwise([expense()]).fetchJson,
      now,
    });
    await db
      .doc(`users/${OWNER}/pending/splitwise_1`)
      .update({ status: 'dismissed' });
    await syncUser({
      db,
      uid: OWNER,
      fetchJson: fakeSplitwise([expense({ myOwed: '500.0' })]).fetchJson,
      now,
    });
    expect(await pendingDoc()).toMatchObject({
      status: 'dismissed',
      myOwed: 400,
    });
  });

  it('skips old expenses it has not seen and ones already deleted', async () => {
    const { fetchJson } = fakeSplitwise([
      expense({ id: 1, created: '2026-10-01T00:00:00Z' }),
      expense({ id: 2, deleted_at: '2026-12-15T09:30:00Z' }),
      expense({ id: 3, myOwed: '0.0' }),
    ]);
    expect(await syncUser({ db, uid: OWNER, fetchJson, now })).toEqual({
      skipped: 3,
    });
    expect((await db.collection(`users/${OWNER}/pending`).get()).size).toBe(0);
  });

  it('records a rejected key for the app, without moving the cursor', async () => {
    const { fetchJson } = fakeSplitwise([], { status: 401 });
    const result = await syncUser({ db, uid: OWNER, fetchJson, now });
    expect(result.error).toMatch(/did not accept the API key/);
    expect((await status()).lastError).toMatch(/did not accept the API key/);
    const link = (await db.doc(`splitwiseLinks/${OWNER}`).get()).data();
    expect(link).toEqual({ apiKey: KEY });
  });

  it('does nothing for a user who has not linked', async () => {
    const { fetchJson, calls } = fakeSplitwise([expense()]);
    expect(await syncUser({ db, uid: OTHER_ALLOWED, fetchJson, now })).toEqual({
      linked: false,
    });
    expect(calls).toEqual([]);
  });

  it('syncAll covers every linked user', async () => {
    await db
      .doc(`splitwiseLinks/${OTHER_ALLOWED}`)
      .set({ apiKey: 'other-key-123' });
    const { fetchJson, calls } = fakeSplitwise([expense()]);
    const results = await syncAll({ db, fetchJson, now });
    expect(Object.keys(results).sort()).toEqual([OWNER, OTHER_ALLOWED].sort());
    expect(new Set(calls.map((c) => c.apiKey))).toEqual(
      new Set([KEY, 'other-key-123'])
    );
  });
});

describe('prunePending with Splitwise items', () => {
  it('keeps added Splitwise links for 180 days, everything else 30', async () => {
    const put = (id, receivedAt, fields) =>
      db.doc(`users/${OWNER}/pending/${id}`).set({ receivedAt, ...fields });
    const daysAgo = (n) => new Date(now.getTime() - n * 24 * 3600_000);
    await put('sw_added_60', daysAgo(60), {
      source: 'splitwise',
      status: 'added',
    });
    await put('sw_added_200', daysAgo(200), {
      source: 'splitwise',
      status: 'added',
    });
    await put('sw_new_60', daysAgo(60), { source: 'splitwise', status: 'new' });
    await put('gmail_60', daysAgo(60), { source: 'gmail', status: 'added' });

    // OWNER is found through the Splitwise link alone (no importSenders).
    expect(await prunePending({ db, now })).toBe(3);
    const left = await db.collection(`users/${OWNER}/pending`).get();
    expect(left.docs.map((d) => d.id)).toEqual(['sw_added_60']);
  });
});
