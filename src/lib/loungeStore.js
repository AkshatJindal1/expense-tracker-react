// Lounge access per card (users/{uid}/lounges/{id}, see lounges.js).
import {
  addDoc,
  getDocs,
  orderBy,
  query,
  where,
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { fromPaise } from './money.js';
import { toJsDate } from './transactions.js';

export const loungesRef = (db, uid) => collection(db, 'users', uid, 'lounges');

/** A lounge doc with visits as JS Dates. */
export const loungeFromSnapshot = (snap) => {
  const data = snap.data();
  return {
    id: snap.id,
    ...data,
    visits: (data.visits || []).map(toJsDate),
  };
};

/**
 * Creates or replaces a lounge benefit (fields from parseLounge), keeping
 * its visits. Returns its id.
 */
export const saveLounge = async (db, uid, lounge, existing) => {
  const data = { ...lounge, visits: existing?.visits || [] };
  if (existing) {
    await setDoc(doc(loungesRef(db, uid), existing.id), data);
    return existing.id;
  }
  return (await addDoc(loungesRef(db, uid), data)).id;
};

export const deleteLounge = (db, uid, id) =>
  deleteDoc(doc(loungesRef(db, uid), id));

export const logVisit = (db, uid, id, when = new Date()) =>
  updateDoc(doc(loungesRef(db, uid), id), { visits: arrayUnion(when) });

/** Removes the latest visit (a mistaken tap). */
export const undoLastVisit = (db, uid, lounge) => {
  if (!lounge.visits.length) return Promise.resolve();
  const last = lounge.visits.reduce((a, b) => (a > b ? a : b));
  return updateDoc(doc(loungesRef(db, uid), lounge.id), {
    visits: arrayRemove(last),
  });
};

/**
 * Rupees spent on a card between `start` (inclusive) and `end`: Expenses
 * paid from it, full amount (the bank counts the split part too).
 */
export const cardSpend = async (db, uid, cardId, { start, end }) => {
  const snap = await getDocs(
    query(
      collection(db, 'users', uid, 'transactions'),
      where('involvedAccountIds', 'array-contains', cardId),
      where('type', '==', 'Expense'),
      where('date', '>=', start),
      where('date', '<', end),
      orderBy('date', 'desc')
    )
  );
  const paise = snap.docs
    .map((d) => d.data())
    .filter((tx) => tx.sourceId === cardId)
    .reduce((sum, tx) => sum + (tx.amountPaise || 0), 0);
  return fromPaise(paise);
};
