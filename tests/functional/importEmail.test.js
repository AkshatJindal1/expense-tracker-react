// The importEmail Cloud Function's handler against the emulator, with Google's
// token check replaced by a stub. Writes go through the Admin SDK, as in the
// deployed function.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { handleImport, readEmail } from '../../functions/src/importEmail.js';
import { prunePending } from '../../functions/src/prunePending.js';
import {
  SENDER_TAKEN,
  listImportSenders,
  removeImportSender,
  saveImportSender,
} from '../../src/lib/importSenders.js';
import { OTHER_ALLOWED, OWNER, PROJECT_ID, createTestEnv } from './emulator.js';

const SENDER = 'bank.alerts.me@gmail.com';
const AUDIENCE = '1234-script.apps.googleusercontent.com';

let testEnv;
let adminApp;
let db;

// Tokens are named after the payload the stub returns for them.
const tokens = {
  good: { email: SENDER, email_verified: true, aud: AUDIENCE },
  upper: { email: SENDER.toUpperCase(), email_verified: true, aud: AUDIENCE },
  unverified: { email: SENDER, email_verified: false, aud: AUDIENCE },
  otherApp: { email: SENDER, email_verified: true, aud: 'other-app' },
  stranger: { email: 'x@gmail.com', email_verified: true, aud: AUDIENCE },
};
const verifyToken = async (token) => {
  if (!tokens[token]) throw new Error('bad signature');
  return tokens[token];
};

const email = (fields = {}) => ({
  messageId: '18c2f0a1b2c3d4e5',
  from: 'HDFC Bank InstaAlerts <alerts@hdfcbank.net>',
  subject: 'You have done a UPI txn',
  date: '2026-12-12T09:15:00.000Z',
  text: 'Rs.450.00 has been debited from account **1234 to VPA swiggy@icici',
  ...fields,
});

const post = (token, body = email(), extra = {}) =>
  handleImport({
    db,
    verifyToken,
    method: 'POST',
    authorization: token ? `Bearer ${token}` : undefined,
    body,
    now: new Date('2026-12-12T09:16:00.000Z'),
    ...extra,
  });

const pendingDocs = async () =>
  (await db.collection(`users/${OWNER}/pending`).get()).docs;

beforeAll(async () => {
  process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
  adminApp = initializeApp({ projectId: PROJECT_ID }, 'import-email-tests');
  db = getFirestore(adminApp);
  testEnv = await createTestEnv();
});

afterAll(async () => {
  await testEnv.cleanup();
  await deleteApp(adminApp);
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await db
    .doc(`importSenders/${SENDER}`)
    .set({ uid: OWNER, audience: AUDIENCE });
});

describe('importEmail', () => {
  it('queues an email from an allowed address as a new pending item', async () => {
    expect(await post('good')).toEqual({
      status: 200,
      body: { queued: true },
    });
    const [item] = await pendingDocs();
    expect(item.id).toBe('gmail_18c2f0a1b2c3d4e5');
    const data = item.data();
    expect(data).toMatchObject({
      source: 'gmail',
      sender: SENDER,
      messageId: '18c2f0a1b2c3d4e5',
      from: 'HDFC Bank InstaAlerts <alerts@hdfcbank.net>',
      subject: 'You have done a UPI txn',
      text: email().text,
      status: 'new',
    });
    expect(data.date.toDate()).toEqual(new Date('2026-12-12T09:15:00.000Z'));
    expect(data.receivedAt.toDate()).toEqual(
      new Date('2026-12-12T09:16:00.000Z')
    );
  });

  it('accepts the same email again without a second item or reset status', async () => {
    await post('good');
    await db
      .doc(`users/${OWNER}/pending/gmail_18c2f0a1b2c3d4e5`)
      .update({ status: 'added' });

    expect(await post('good')).toEqual({
      status: 200,
      body: { queued: false, duplicate: true },
    });
    const items = await pendingDocs();
    expect(items).toHaveLength(1);
    expect(items[0].data().status).toBe('added');
  });

  it('matches the address case-insensitively', async () => {
    expect((await post('upper')).status).toBe(200);
  });

  it('rejects missing, invalid and unverified tokens', async () => {
    expect((await post(undefined)).status).toBe(401);
    expect((await post('forged')).status).toBe(401);
    expect((await post('unverified')).status).toBe(401);
    expect(await pendingDocs()).toHaveLength(0);
  });

  it('rejects addresses not on the allowlist, and tokens issued to another app', async () => {
    expect((await post('stranger')).status).toBe(403);
    expect((await post('otherApp')).status).toBe(403);
    await db.doc(`importSenders/${SENDER}`).set({ uid: OWNER });
    expect((await post('good')).status).toBe(403); // no audience set yet
    expect(await pendingDocs()).toHaveLength(0);
  });

  it('rejects other methods and malformed emails', async () => {
    expect((await post('good', email(), { method: 'GET' })).status).toBe(405);
    expect((await post('good', email({ messageId: '../x' }))).status).toBe(400);
    expect(
      (await post('good', email({ text: 'x'.repeat(50_001) }))).status
    ).toBe(400);
    expect((await post('good', email({ date: 'yesterday' }))).status).toBe(400);
    expect(await pendingDocs()).toHaveLength(0);
  });
});

describe('readEmail', () => {
  it('requires every field', () => {
    for (const field of ['messageId', 'from', 'subject', 'date', 'text']) {
      expect(readEmail(email({ [field]: undefined }))).toHaveProperty('error');
    }
    expect(readEmail(null)).toHaveProperty('error');
    expect(readEmail(email())).toHaveProperty('email');
  });
});

describe('import senders (app side)', () => {
  it("lists, updates and removes only the signed-in user's addresses", async () => {
    const mine = testEnv.authenticatedContext(OWNER).firestore();
    const theirs = testEnv.authenticatedContext(OTHER_ALLOWED).firestore();

    await saveImportSender(mine, OWNER, {
      email: 'wallet.me@gmail.com',
      audience: 'aud-1',
    });
    await saveImportSender(mine, OWNER, {
      email: 'wallet.me@gmail.com',
      audience: 'aud-2',
    });
    expect(await listImportSenders(mine, OWNER)).toEqual([
      { email: SENDER, audience: AUDIENCE },
      { email: 'wallet.me@gmail.com', audience: 'aud-2' },
    ]);

    await expect(
      saveImportSender(theirs, OTHER_ALLOWED, {
        email: SENDER,
        audience: 'theirs',
      })
    ).rejects.toThrow(SENDER_TAKEN);
    expect(await listImportSenders(theirs, OTHER_ALLOWED)).toEqual([]);

    await removeImportSender(mine, 'wallet.me@gmail.com');
    expect(await listImportSenders(mine, OWNER)).toEqual([
      { email: SENDER, audience: AUDIENCE },
    ]);
  });
});

describe('prunePending', () => {
  it('deletes emails received over 30 days ago, handled or not, for every importing user', async () => {
    await db
      .doc('importSenders/other.me@gmail.com')
      .set({ uid: OTHER_ALLOWED, audience: 'aud' });
    const now = new Date('2026-12-31T00:00:00Z');
    const put = (uid, id, receivedAt, status = 'new') =>
      db.doc(`users/${uid}/pending/${id}`).set({ receivedAt, status });
    await put(OWNER, 'old-new', new Date('2026-11-01T00:00:00Z'));
    await put(OWNER, 'old-added', new Date('2026-11-20T00:00:00Z'), 'added');
    await put(OWNER, 'recent', new Date('2026-12-20T00:00:00Z'));
    await put(OTHER_ALLOWED, 'old', new Date('2026-10-01T00:00:00Z'));

    expect(await prunePending({ db, now })).toBe(3);
    expect((await pendingDocs()).map((d) => d.id)).toEqual(['recent']);
    expect(
      (await db.collection(`users/${OTHER_ALLOWED}/pending`).get()).size
    ).toBe(0);
  });
});
