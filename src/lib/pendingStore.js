// Reads and status changes for the Inbox: imported emails and Splitwise
// items (users/{uid}/pending, created only by the importEmail and
// syncSplitwise functions). Adding one goes through saveTransaction with
// `pendingId`, which marks it added in the same write. Once handled, an
// email's text is deleted; a weekly prune removes pending docs after 30
// days (added Splitwise items after 180, as they link a transaction to its
// Splitwise expense).
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  updateDoc,
  where,
} from 'firebase/firestore';
import { toPaise, transactionConverter } from './money.js';
import { toJsDate } from './transactions.js';

/** Category last chosen per merchant: { categories: { 'Expense|SWIGGY': id } }. */
export const merchantCategoriesRef = (db, uid) =>
  doc(db, 'users', uid, 'settings', 'merchantCategories');

/**
 * Query for the items still to review: new ones, and added Splitwise items
 * changed on Splitwise since.
 */
export const newPendingQuery = (db, uid) =>
  query(
    collection(db, 'users', uid, 'pending'),
    where('status', 'in', ['new', 'changed'])
  );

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

/** A Splitwise change left as it is: the transaction stays as added. */
export const keepPending = (db, uid, id) =>
  updateDoc(doc(db, 'users', uid, 'pending', id), {
    status: 'added',
    previous: deleteField(),
    changedAt: deleteField(),
  });

/** The stored transaction an Inbox item was added as, in rupees, or null. */
export const getLinkedTransaction = async (db, uid, id) => {
  const snap = await getDoc(
    doc(db, 'users', uid, 'transactions', id).withConverter(
      transactionConverter
    )
  );
  return snap.exists() ? { ...snap.data(), id } : null;
};

/** Removes an Inbox item, e.g. after deleting its transaction. */
export const removePending = (db, uid, id) =>
  deleteDoc(doc(db, 'users', uid, 'pending', id));

export const dismissPending = (db, uid, id) =>
  updateDoc(doc(db, 'users', uid, 'pending', id), {
    status: 'dismissed',
    text: deleteField(),
  });

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The id of an existing transaction that looks like this one, or null:
 * probably added already. With the bank's transaction id (`txnRef`), a
 * transaction carrying the same id matches whatever its date, and one
 * carrying another id never does. Others (added by hand, no id) match on
 * the same amount within a day, touching `accountId` if given.
 */
export const findSimilarTransaction = async (
  db,
  uid,
  { amount, date, accountId, txnRef }
) => {
  const snap = await getDocs(
    query(
      collection(db, 'users', uid, 'transactions'),
      where('amountPaise', '==', toPaise(amount))
    )
  );
  if (txnRef) {
    const same = snap.docs.find((d) => d.data().txnRef === txnRef);
    if (same) return same.id;
  }
  const match = snap.docs.find((d) => {
    const tx = d.data();
    if (txnRef && tx.txnRef) return false; // both known, and different
    const when = toJsDate(tx.date).getTime();
    return (
      Math.abs(when - date.getTime()) <= DAY_MS &&
      (!accountId || (tx.involvedAccountIds || []).includes(accountId))
    );
  });
  return match ? match.id : null;
};
