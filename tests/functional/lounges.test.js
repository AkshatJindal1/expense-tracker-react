// Lounge access per card (src/lib/loungeStore.js) on the emulator, signed in
// as an allowed user so the rules for users/{uid}/lounges apply.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc } from 'firebase/firestore';
import {
  deleteLounge,
  logVisit,
  loungeFromSnapshot,
  loungesRef,
  saveLounge,
  undoLastVisit,
} from '../../src/lib/loungeStore.js';
import { OTHER_ALLOWED, OWNER, createTestEnv } from './emulator.js';

const uid = OWNER;
let testEnv;
let db;

const read = async () =>
  (await getDocs(loungesRef(db, uid))).docs.map(loungeFromSnapshot);

beforeAll(async () => {
  testEnv = await createTestEnv();
  db = testEnv.authenticatedContext(uid).firestore();
});

afterAll(async () => {
  await testEnv.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

const counted = {
  cardId: 'card1',
  program: 'Priority Pass',
  kind: 'counted',
  allowance: 4,
  period: 'quarter',
  notes: '',
};

describe('lounge access', () => {
  it('saves, logs and undoes visits, and keeps visits through an edit', async () => {
    const id = await saveLounge(db, uid, {
      ...counted,
      membershipNumber: '1234 5678 9012',
    });
    const first = new Date('2026-12-01T10:00:00Z');
    const second = new Date('2026-12-10T10:00:00Z');
    await logVisit(db, uid, id, first);
    await logVisit(db, uid, id, second);

    let [lounge] = await read();
    expect(lounge.visits).toEqual([first, second]);

    await saveLounge(db, uid, { ...counted, allowance: 6 }, lounge);
    [lounge] = await read();
    expect(lounge).toMatchObject({ allowance: 6, visits: [first, second] });
    expect(lounge).not.toHaveProperty('membershipNumber'); // edited out

    await undoLastVisit(db, uid, lounge);
    [lounge] = await read();
    expect(lounge.visits).toEqual([first]);

    await deleteLounge(db, uid, id);
    expect(await read()).toEqual([]);
  });

  it('rules: owner only, with a valid shape', async () => {
    const other = testEnv.authenticatedContext(OTHER_ALLOWED).firestore();
    const ref = (d, u = uid) => doc(d, 'users', u, 'lounges', 'x');
    await assertFails(getDoc(ref(other)));
    await assertFails(setDoc(ref(other), { ...counted, visits: [] }));
    await assertFails(
      setDoc(ref(db), { ...counted, kind: 'some', visits: [] })
    );
    await assertFails(
      setDoc(ref(db), { ...counted, allowance: 0, visits: [] })
    );
    await assertFails(
      setDoc(ref(db), { ...counted, period: 'week', visits: [] })
    );
    await assertFails(setDoc(ref(db), { ...counted, visits: 'no' }));
    await assertFails(
      setDoc(ref(db), { ...counted, membershipNumber: 7, visits: [] })
    );
    await setDoc(ref(db), {
      cardId: 'c',
      program: 'Visa',
      kind: 'unlimited',
      notes: '',
      visits: [],
    });
  });
});
