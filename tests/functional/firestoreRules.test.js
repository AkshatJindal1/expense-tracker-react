// Checks firestore.rules on the emulator: only the allowed sign-ins can use
// the app, and each only reaches their own data.
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { OTHER_ALLOWED, OWNER, createTestEnv } from './emulator.js';

let testEnv;

beforeAll(async () => {
  testEnv = await createTestEnv();
});

afterAll(async () => {
  await testEnv.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  // Seed a document for each user, bypassing rules.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const uid of [OWNER, OTHER_ALLOWED]) {
      await setDoc(doc(db, 'users', uid, 'accounts', 'a1'), { balance: 0 });
      await setDoc(doc(db, 'analytics', uid, 'monthly', '2026-01'), {
        totalExpense: 0,
      });
    }
  });
});

const paths = (uid) => [
  ['users', uid, 'transactions', 't1'],
  ['users', uid, 'accounts', 'a1'],
  ['users', uid, 'categories', 'c1'],
  ['analytics', uid, 'monthly', '2026-01'],
  ['analytics', uid, 'daily', '2026-01-05'],
];

describe('firestore.rules', () => {
  it('lets an allowed user read and write their own data', async () => {
    const db = testEnv.authenticatedContext(OWNER).firestore();
    for (const path of paths(OWNER)) {
      await assertSucceeds(setDoc(doc(db, ...path), { value: 1 }));
      await assertSucceeds(getDoc(doc(db, ...path)));
    }
  });

  it("blocks an allowed user from the other user's data", async () => {
    const db = testEnv.authenticatedContext(OWNER).firestore();
    for (const path of paths(OTHER_ALLOWED)) {
      await assertFails(getDoc(doc(db, ...path)));
      await assertFails(setDoc(doc(db, ...path), { value: 1 }));
    }
  });

  it('blocks a signed-in user who is not on the allowlist, even for their own path', async () => {
    const stranger = 'someone-else';
    const db = testEnv.authenticatedContext(stranger).firestore();
    for (const path of paths(stranger)) {
      await assertFails(setDoc(doc(db, ...path), { value: 1 }));
      await assertFails(getDoc(doc(db, ...path)));
    }
  });

  it('blocks signed-out access', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, 'users', OWNER, 'accounts', 'a1')));
    await assertFails(
      setDoc(doc(db, 'analytics', OWNER, 'monthly', '2026-01'), { value: 1 })
    );
  });

  it('blocks paths outside users/ and analytics/', async () => {
    const db = testEnv.authenticatedContext(OWNER).firestore();
    await assertFails(setDoc(doc(db, 'config', 'app'), { value: 1 }));
  });
});
