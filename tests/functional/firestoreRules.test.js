// Checks firestore.rules on the emulator: only the allowed sign-ins can use
// the app, and each only reaches their own data.
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  increment,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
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
      await setDoc(doc(db, 'users', uid, 'accounts', 'a1'), {
        balancePaise: 0,
      });
      await setDoc(doc(db, 'analytics', uid, 'monthlyPaise', '2026-01'), {
        totalExpense: 0,
      });
    }
  });
});

// A valid document for each kind of path.
const docs = (uid) => [
  [
    ['users', uid, 'transactions', 't1'],
    { amountPaise: 100, categoryId: 'c1' },
  ],
  [['users', uid, 'accounts', 'a1'], { balancePaise: 100 }],
  [['users', uid, 'categories', 'c1'], { name: 'Food' }],
  [['analytics', uid, 'monthlyPaise', '2026-01'], { totalExpense: 100 }],
  [['analytics', uid, 'dailyPaise', '2026-01-05'], { totalExpense: 100 }],
];

describe('firestore.rules', () => {
  it('lets an allowed user read and write their own data', async () => {
    const db = testEnv.authenticatedContext(OWNER).firestore();
    for (const [path, data] of docs(OWNER)) {
      await assertSucceeds(setDoc(doc(db, ...path), data));
      await assertSucceeds(getDoc(doc(db, ...path)));
    }
  });

  it("blocks an allowed user from the other user's data", async () => {
    const db = testEnv.authenticatedContext(OWNER).firestore();
    for (const [path, data] of docs(OTHER_ALLOWED)) {
      await assertFails(getDoc(doc(db, ...path)));
      await assertFails(setDoc(doc(db, ...path), data));
    }
  });

  it('blocks a signed-in user who is not on the allowlist, even for their own path', async () => {
    const stranger = 'someone-else';
    const db = testEnv.authenticatedContext(stranger).firestore();
    for (const [path, data] of docs(stranger)) {
      await assertFails(setDoc(doc(db, ...path), data));
      await assertFails(getDoc(doc(db, ...path)));
    }
  });

  it('blocks signed-out access', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, 'users', OWNER, 'accounts', 'a1')));
    await assertFails(
      setDoc(doc(db, 'analytics', OWNER, 'monthlyPaise', '2026-01'), {
        totalExpense: 1,
      })
    );
  });

  it('blocks paths outside users/ and analytics/', async () => {
    const db = testEnv.authenticatedContext(OWNER).firestore();
    await assertFails(setDoc(doc(db, 'config', 'app'), { value: 1 }));
  });

  describe('blocking an outdated copy of the app', () => {
    it('rejects transactions and accounts written with rupee fields', async () => {
      const db = testEnv.authenticatedContext(OWNER).firestore();
      await assertFails(
        setDoc(doc(db, 'users', OWNER, 'transactions', 't2'), { amount: 100 })
      );
      await assertFails(
        setDoc(doc(db, 'users', OWNER, 'accounts', 'a2'), { balance: 100 })
      );
    });

    it('rejects a rupee balance change on a migrated account (old delete/edit flow)', async () => {
      const db = testEnv.authenticatedContext(OWNER).firestore();
      await assertFails(
        updateDoc(doc(db, 'users', OWNER, 'accounts', 'a1'), {
          balance: increment(-100),
        })
      );
      await assertSucceeds(
        updateDoc(doc(db, 'users', OWNER, 'accounts', 'a1'), {
          balancePaise: increment(-100),
        })
      );
    });

    it('rejects non-integer paise', async () => {
      const db = testEnv.authenticatedContext(OWNER).firestore();
      await assertFails(
        setDoc(doc(db, 'users', OWNER, 'transactions', 't3'), {
          amountPaise: 10.5,
          categoryId: 'c1',
        })
      );
    });

    it('keeps the old analytics collections read-only', async () => {
      const db = testEnv.authenticatedContext(OWNER).firestore();
      await assertSucceeds(
        getDoc(doc(db, 'analytics', OWNER, 'monthly', '2026-01'))
      );
      await assertFails(
        setDoc(doc(db, 'analytics', OWNER, 'monthly', '2026-01'), {
          totalExpense: 1,
        })
      );
      await assertFails(
        setDoc(doc(db, 'analytics', OWNER, 'daily', '2026-01-05'), {
          totalExpense: 1,
        })
      );
    });

    it('rejects transactions that carry names instead of ids', async () => {
      const db = testEnv.authenticatedContext(OWNER).firestore();
      const ref = doc(db, 'users', OWNER, 'transactions', 't4');
      const valid = { amountPaise: 100, categoryId: 'c1', sourceId: 'a1' };
      await assertSucceeds(setDoc(ref, valid));
      for (const extra of [
        { category: 'Food' },
        { source: 'HDFC' },
        { destination: 'HDFC' },
        { involvedAccounts: ['HDFC'] },
      ]) {
        await assertFails(setDoc(ref, { ...valid, ...extra }));
      }
      // ...or no category id at all.
      await assertFails(setDoc(ref, { amountPaise: 100 }));
    });

    it('rejects analytics written under an "undefined" category', async () => {
      const db = testEnv.authenticatedContext(OWNER).firestore();
      const ref = doc(db, 'analytics', OWNER, 'monthlyPaise', '2026-01');
      await assertSucceeds(
        setDoc(
          ref,
          { expenseCategoryTotals: { c1: increment(-100) } },
          { merge: true }
        )
      );
      for (const map of [
        'expenseCategoryTotals',
        'incomeCategoryTotals',
        'transferCategoryTotals',
      ]) {
        await assertFails(
          setDoc(
            ref,
            { [map]: { undefined: increment(-100) } },
            { merge: true }
          )
        );
      }
    });

    it('never deletes categories', async () => {
      const db = testEnv.authenticatedContext(OWNER).firestore();
      const ref = doc(db, 'users', OWNER, 'categories', 'c1');
      await assertSucceeds(setDoc(ref, { name: 'Food' }));
      await assertSucceeds(updateDoc(ref, { hidden: true }));
      await assertFails(deleteDoc(ref));
    });

    it('still lets the owner delete transactions and accounts', async () => {
      const db = testEnv.authenticatedContext(OWNER).firestore();
      await assertSucceeds(
        deleteDoc(doc(db, 'users', OWNER, 'accounts', 'a1'))
      );
    });
  });

  describe('email import', () => {
    const pendingRef = (db, uid) => doc(db, 'users', uid, 'pending', 'gmail_1');
    const senderRef = (db, email) => doc(db, 'importSenders', email);

    beforeEach(async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        for (const uid of [OWNER, OTHER_ALLOWED]) {
          await setDoc(pendingRef(db, uid), {
            source: 'gmail',
            text: 'Rs 100 debited',
            status: 'new',
          });
        }
      });
    });

    it('lets only the function queue pending emails; the owner may mark or delete them', async () => {
      const db = testEnv.authenticatedContext(OWNER).firestore();
      await assertFails(
        setDoc(doc(db, 'users', OWNER, 'pending', 'gmail_2'), {
          status: 'new',
        })
      );
      await assertSucceeds(getDoc(pendingRef(db, OWNER)));
      await assertSucceeds(
        updateDoc(pendingRef(db, OWNER), {
          status: 'added',
          transactionId: 't1',
          text: deleteField(),
        })
      );
      await assertFails(updateDoc(pendingRef(db, OWNER), { text: 'changed' }));
      await assertFails(updateDoc(pendingRef(db, OWNER), { subject: 'x' }));
      await assertFails(updateDoc(pendingRef(db, OWNER), { status: 'other' }));
      await assertSucceeds(deleteDoc(pendingRef(db, OWNER)));

      await assertFails(getDoc(pendingRef(db, OTHER_ALLOWED)));
      await assertFails(
        updateDoc(pendingRef(db, OTHER_ALLOWED), { status: 'dismissed' })
      );
    });

    it('lets a user claim an unclaimed address for themselves only', async () => {
      const db = testEnv.authenticatedContext(OWNER).firestore();
      const other = testEnv.authenticatedContext(OTHER_ALLOWED).firestore();
      const ref = senderRef(db, 'bank@gmail.com');

      await assertFails(setDoc(ref, { uid: OTHER_ALLOWED }));
      await assertFails(
        setDoc(senderRef(db, 'Bank@gmail.com'), { uid: OWNER })
      );
      await assertFails(setDoc(ref, { uid: OWNER, extra: true }));
      await assertSucceeds(setDoc(ref, { uid: OWNER }));
      await assertSucceeds(updateDoc(ref, { audience: '123.apps' }));
      await assertSucceeds(getDoc(ref));

      // Already claimed: the other user can neither take it nor see it.
      const otherRef = senderRef(other, 'bank@gmail.com');
      await assertFails(setDoc(otherRef, { uid: OTHER_ALLOWED }));
      await assertFails(getDoc(otherRef));
      await assertFails(deleteDoc(otherRef));

      await assertFails(updateDoc(ref, { uid: OTHER_ALLOWED }));
      await assertSucceeds(deleteDoc(ref));
    });

    it('keeps a Splitwise API key write-only for its owner', async () => {
      const db = testEnv.authenticatedContext(OWNER).firestore();
      const other = testEnv.authenticatedContext(OTHER_ALLOWED).firestore();
      const link = (d, uid) => doc(d, 'splitwiseLinks', uid);
      await assertSucceeds(setDoc(link(db, OWNER), { apiKey: 'abcdef123456' }));
      await assertSucceeds(
        setDoc(link(db, OWNER), { apiKey: 'replaced-key-1' })
      );
      await assertFails(getDoc(link(db, OWNER)));
      await assertFails(
        setDoc(link(db, OWNER), { apiKey: 'abcdef123456', cursor: 1 })
      );
      await assertFails(setDoc(link(db, OWNER), { apiKey: 'short' }));
      await assertFails(setDoc(link(other, OWNER), { apiKey: 'abcdef123456' }));
      await assertFails(deleteDoc(link(other, OWNER)));
      await assertSucceeds(deleteDoc(link(db, OWNER)));
    });

    it('lets the owner read or clear the Splitwise status, never write it', async () => {
      const db = testEnv.authenticatedContext(OWNER).firestore();
      const ref = doc(db, 'users', OWNER, 'settings', 'splitwise');
      await assertFails(setDoc(ref, { linked: true }));
      await assertSucceeds(getDoc(ref));
      await assertSucceeds(deleteDoc(ref));
    });

    it('lets the owner clear a Splitwise change record, never write one', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(
          doc(ctx.firestore(), 'users', OWNER, 'pending', 'splitwise_1'),
          {
            source: 'splitwise',
            status: 'changed',
            transactionId: 't1',
            previous: { myOwed: 400 },
            changedAt: new Date(),
          }
        );
      });
      const db = testEnv.authenticatedContext(OWNER).firestore();
      const ref = doc(db, 'users', OWNER, 'pending', 'splitwise_1');
      await assertFails(updateDoc(ref, { previous: { myOwed: 1 } }));
      await assertFails(updateDoc(ref, { myOwed: 1 }));
      await assertFails(
        updateDoc(ref, { status: 'changed', transactionId: 't2' })
      );
      await assertSucceeds(
        updateDoc(ref, {
          status: 'added',
          previous: deleteField(),
          changedAt: deleteField(),
        })
      );
    });

    it('keeps merchant categories to their owner, as a map only', async () => {
      const db = testEnv.authenticatedContext(OWNER).firestore();
      const other = testEnv.authenticatedContext(OTHER_ALLOWED).firestore();
      const ref = (d, uid) =>
        doc(d, 'users', uid, 'settings', 'merchantCategories');
      await assertSucceeds(
        setDoc(ref(db, OWNER), { categories: { 'Expense|SHOP': 'c1' } })
      );
      await assertSucceeds(getDoc(ref(db, OWNER)));
      await assertFails(setDoc(ref(db, OWNER), { categories: 'x' }));
      await assertFails(
        setDoc(ref(db, OWNER), { categories: {}, extra: true })
      );
      await assertFails(getDoc(ref(other, OWNER)));
      await assertFails(setDoc(ref(other, OWNER), { categories: {} }));
      await assertFails(
        setDoc(doc(db, 'users', OWNER, 'settings', 'other'), { a: 1 })
      );
    });

    it('keeps the allowlist from signed-out and unlisted users', async () => {
      const outsider = testEnv.authenticatedContext('someone-else').firestore();
      await assertFails(
        setDoc(senderRef(outsider, 'x@gmail.com'), { uid: 'someone-else' })
      );
      const anon = testEnv.unauthenticatedContext().firestore();
      await assertFails(getDoc(senderRef(anon, 'x@gmail.com')));
    });
  });
});
