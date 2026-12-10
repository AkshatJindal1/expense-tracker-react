// Firestore writes for transactions. Every create, edit and delete changes the
// transaction document, account balances and analytics together, atomically.
import {
  collection,
  doc,
  getDocs,
  increment,
  runTransaction,
  writeBatch,
} from 'firebase/firestore';
import {
  PARTNER,
  computeInvolvedAccounts,
  computeMyShare,
  computeSplitwiseAmount,
  computeTransactionEffects,
} from './transactions.js';

/**
 * The document to store: the partner side becomes null, and the joint-account
 * fields (myShare, splitwiseAmount) are derived from the current accounts so
 * every caller gets the same rules. Personal transactions carry neither field.
 */
export const prepareTransaction = (data, accounts) => {
  const tx = {
    ...data,
    source: data.source === PARTNER ? null : data.source,
    destination: data.destination === PARTNER ? null : data.destination,
  };
  delete tx.myShare;
  delete tx.splitwiseAmount;
  const myShare = computeMyShare(tx, accounts);
  if (myShare !== undefined) tx.myShare = myShare;
  const splitwiseAmount = computeSplitwiseAmount(data, accounts);
  if (splitwiseAmount !== 0) tx.splitwiseAmount = splitwiseAmount;
  tx.involvedAccounts = computeInvolvedAccounts(tx);
  return tx;
};

/** Turns { a: 1, m: { b: 2 } } into { a: increment(1), m: { b: increment(2) } }. */
const toIncrements = (fields) =>
  Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [
      key,
      typeof value === 'number' ? increment(value) : toIncrements(value),
    ])
  );

/** Current accounts, read fresh so name -> id resolution is up to date. */
export const fetchAccounts = async (db, uid) => {
  const snap = await getDocs(collection(db, 'users', uid, 'accounts'));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
};

/**
 * Adds the balance and analytics writes for applying (sign = 1) or reverting
 * (sign = -1) a transaction. `writer` is a WriteBatch or a Firestore Transaction.
 */
export const applyTransactionEffects = (
  writer,
  db,
  uid,
  tx,
  sign,
  accounts
) => {
  const { balanceDeltas, analytics, monthId, dayId } =
    computeTransactionEffects(tx, sign, accounts);
  for (const { accountId, delta } of balanceDeltas) {
    writer.update(doc(db, 'users', uid, 'accounts', accountId), {
      balance: increment(delta),
    });
  }
  if (analytics) {
    const data = toIncrements(analytics);
    writer.set(doc(db, 'analytics', uid, 'monthly', monthId), data, {
      merge: true,
    });
    writer.set(doc(db, 'analytics', uid, 'daily', dayId), data, {
      merge: true,
    });
  }
};

/**
 * Creates the transaction, or updates it when `transactionData.id` is set.
 * Returns the transaction id.
 */
export const saveTransaction = async (db, uid, transactionData) => {
  const { id, ...data } = transactionData;
  const transactionsRef = collection(db, 'users', uid, 'transactions');
  const accounts = await fetchAccounts(db, uid);
  const finalData = prepareTransaction(data, accounts);

  if (id) {
    const txRef = doc(transactionsRef, id);
    await runTransaction(db, async (t) => {
      const snap = await t.get(txRef);
      if (!snap.exists()) throw new Error('Transaction does not exist!');
      applyTransactionEffects(t, db, uid, snap.data(), -1, accounts);
      applyTransactionEffects(t, db, uid, finalData, 1, accounts);
      t.set(txRef, finalData); // replace, so dropped fields (myShare...) go
    });
    return id;
  }

  const txRef = doc(transactionsRef);
  const batch = writeBatch(db);
  batch.set(txRef, finalData);
  applyTransactionEffects(batch, db, uid, finalData, 1, accounts);
  await batch.commit();
  return txRef.id;
};

/**
 * Deletes transactions and reverts their effects. Reads and writes share one
 * Firestore transaction, so a concurrent change retries instead of reverting
 * twice. Ids that no longer exist are skipped.
 */
export const deleteTransactions = async (db, uid, ids) => {
  const accounts = await fetchAccounts(db, uid);
  await runTransaction(db, async (t) => {
    const refs = ids.map((id) => doc(db, 'users', uid, 'transactions', id));
    const snaps = await Promise.all(refs.map((ref) => t.get(ref)));
    snaps.forEach((snap, i) => {
      if (!snap.exists()) return;
      t.delete(refs[i]);
      applyTransactionEffects(t, db, uid, snap.data(), -1, accounts);
    });
  });
};
