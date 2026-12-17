// Reads and status changes for imported emails waiting for review
// (users/{uid}/pending, created only by the importEmail function). Adding
// one goes through saveTransaction with `pendingId`, which marks it added in
// the same write. Once handled, an email's text is deleted; the importEmail
// function's weekly prune removes pending docs after 30 days.
import {
  collection,
  deleteField,
  doc,
  getDocs,
  query,
  updateDoc,
  where,
} from 'firebase/firestore';
import { toPaise } from './money.js';
import { toJsDate } from './transactions.js';

/** Category last chosen per merchant: { categories: { 'Expense|SWIGGY': id } }. */
export const merchantCategoriesRef = (db, uid) =>
  doc(db, 'users', uid, 'settings', 'merchantCategories');

/** Query for the emails still to review. */
export const newPendingQuery = (db, uid) =>
  query(collection(db, 'users', uid, 'pending'), where('status', '==', 'new'));

/** A pending doc with JS dates, as screens use it. */
export const pendingFromSnapshot = (snap) => {
  const data = snap.data();
  return {
    id: snap.id,
    ...data,
    date: toJsDate(data.date),
    receivedAt: toJsDate(data.receivedAt),
  };
};

export const dismissPending = (db, uid, id) =>
  updateDoc(doc(db, 'users', uid, 'pending', id), {
    status: 'dismissed',
    text: deleteField(),
  });

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The id of an existing transaction that looks like this one (same amount,
 * within a day, touching `accountId` if given), or null: probably added by
 * hand already.
 */
export const findSimilarTransaction = async (
  db,
  uid,
  { amount, date, accountId }
) => {
  const snap = await getDocs(
    query(
      collection(db, 'users', uid, 'transactions'),
      where('amountPaise', '==', toPaise(amount))
    )
  );
  const match = snap.docs.find((d) => {
    const tx = d.data();
    const when = toJsDate(tx.date).getTime();
    return (
      Math.abs(when - date.getTime()) <= DAY_MS &&
      (!accountId || (tx.involvedAccountIds || []).includes(accountId))
    );
  });
  return match ? match.id : null;
};
