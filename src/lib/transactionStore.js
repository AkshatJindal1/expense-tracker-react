// Firestore writes for transactions and accounts. Every create, edit and
// delete changes the transaction document, account balances and analytics
// together, atomically. Callers pass rupees and account names; documents are
// stored in whole paise with account ids (see money.js).
import {
  collection,
  deleteField,
  doc,
  getDocs,
  increment,
  query,
  runTransaction,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  PARTNER,
  computeInvolvedAccounts,
  computeMyShare,
  computeSplitwiseAmount,
  computeTransactionEffects,
} from './transactions.js';
import { DAILY_ANALYTICS, MONTHLY_ANALYTICS, toPaise } from './money.js';
import { archiveCutoff, findInactiveAccounts, planArchive } from './archive.js';

const BATCH_LIMIT = 400;

// Reverting a summary row would not match the analytics its originals wrote.
export const ARCHIVED_READ_ONLY =
  'Archived summaries cannot be edited or deleted.';

/**
 * The document to store for a transaction entered in rupees with account
 * names. The partner side becomes null; account ids are resolved; the
 * joint-account fields (myShare, splitwiseAmountPaise) are derived from the
 * current accounts so every caller gets the same rules.
 */
export const prepareTransaction = (data, accounts) => {
  const source = data.source === PARTNER ? null : (data.source ?? null);
  const destination =
    data.destination === PARTNER ? null : (data.destination ?? null);
  const idOf = (name) =>
    name == null ? null : (accounts.find((a) => a.name === name)?.id ?? null);

  const tx = {
    type: data.type,
    category: data.category,
    source,
    destination,
    sourceId: idOf(source),
    destinationId: idOf(destination),
    date: data.date,
    notes: data.notes ?? '',
    amountPaise: toPaise(data.amount),
    splitAmountPaise: toPaise(data.splitAmount),
  };
  const myShare = computeMyShare(tx, accounts);
  if (myShare !== undefined) tx.myShare = myShare;
  const splitwisePaise = Math.round(
    computeSplitwiseAmount({ ...data, amount: tx.amountPaise }, accounts)
  );
  if (splitwisePaise !== 0) tx.splitwiseAmountPaise = splitwisePaise;
  const splitwiseName = accounts.find((a) => a.type === 'Splitwise')?.name;
  tx.involvedAccounts = computeInvolvedAccounts(tx, splitwiseName);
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

/** Current accounts as stored (balancePaise), read fresh before each write. */
export const fetchAccounts = async (db, uid) => {
  const snap = await getDocs(collection(db, 'users', uid, 'accounts'));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
};

/**
 * Adds the balance and analytics writes for applying (sign = 1) or reverting
 * (sign = -1) a stored transaction. `writer` is a WriteBatch or a Firestore
 * Transaction.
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
      balancePaise: increment(delta),
    });
  }
  if (analytics) {
    const data = toIncrements(analytics);
    writer.set(doc(db, 'analytics', uid, MONTHLY_ANALYTICS, monthId), data, {
      merge: true,
    });
    writer.set(doc(db, 'analytics', uid, DAILY_ANALYTICS, dayId), data, {
      merge: true,
    });
  }
};

/**
 * Creates the transaction, or replaces it when `transactionData.id` is set.
 * Takes rupees and account names. Returns the transaction id.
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
      if (snap.data().archived) throw new Error(ARCHIVED_READ_ONLY);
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
    if (snaps.some((snap) => snap.exists() && snap.data().archived)) {
      throw new Error(ARCHIVED_READ_ONLY);
    }
    snaps.forEach((snap, i) => {
      if (!snap.exists()) return;
      t.delete(refs[i]);
      applyTransactionEffects(t, db, uid, snap.data(), -1, accounts);
    });
  });
};

/**
 * Creates an account (opening balance in rupees; myShare for a joint account)
 * or updates its name/type. A rename is copied onto every transaction that
 * shows the old name, so labels and account filters keep working; balances
 * never depended on the name. Returns the account id.
 */
export const saveAccount = async (db, uid, accountData) => {
  const { id, name, type, balance, myShare } = accountData;
  const accountsRef = collection(db, 'users', uid, 'accounts');

  if (!id) {
    const ref = doc(accountsRef);
    const data = { name, type, balancePaise: toPaise(balance) };
    if (myShare !== undefined) data.myShare = myShare;
    const batch = writeBatch(db);
    batch.set(ref, data);
    await batch.commit();
    return ref.id;
  }

  const accounts = await fetchAccounts(db, uid);
  const oldName = accounts.find((a) => a.id === id)?.name;
  const writes = [[doc(accountsRef, id), { name, type }]];

  if (oldName && oldName !== name) {
    const txSnap = await getDocs(
      query(
        collection(db, 'users', uid, 'transactions'),
        where('involvedAccounts', 'array-contains', oldName)
      )
    );
    for (const d of txSnap.docs) {
      const tx = d.data();
      const changes = {
        involvedAccounts: tx.involvedAccounts.map((n) =>
          n === oldName ? name : n
        ),
      };
      if (tx.sourceId === id) changes.source = name;
      if (tx.destinationId === id) changes.destination = name;
      writes.push([d.ref, changes]);
    }
  }

  for (let i = 0; i < writes.length; i += BATCH_LIMIT) {
    const batch = writeBatch(db);
    for (const [ref, changes] of writes.slice(i, i + BATCH_LIMIT)) {
      batch.update(ref, changes);
    }
    await batch.commit();
  }
  return id;
};

// --- Clean-up: archiving old transactions, closing unused accounts ---

const storedDocs = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));

/**
 * Reads every transaction before the archive cutoff and works out what
 * archiving would do (see planArchive). Writes nothing. `docs` are the
 * stored transactions, for a backup before applying.
 */
export const loadArchivePlan = async (db, uid, now = new Date()) => {
  const { cutoff, monthId } = archiveCutoff(now);
  const snap = await getDocs(
    query(
      collection(db, 'users', uid, 'transactions'),
      where('date', '<', cutoff)
    )
  );
  const docs = storedDocs(snap);
  return { cutoff, monthId, docs, plan: planArchive(docs) };
};

/**
 * Replaces each group's transactions with its summary row. Balances and
 * analytics are left alone: the summary carries the same totals. Groups go
 * in chunks, each one Firestore transaction that re-reads its documents
 * first; a group whose documents changed or went since the plan was made is
 * skipped (run the plan again). Returns { archived, skipped } group counts.
 */
export const applyArchivePlan = async (db, uid, plan) => {
  const txRef = (id) => doc(db, 'users', uid, 'transactions', id);
  const chunks = [];
  let chunk = [];
  let writes = 0;
  for (const group of plan.groups) {
    const size = group.deleteIds.length + 1;
    if (chunk.length > 0 && writes + size > BATCH_LIMIT) {
      chunks.push(chunk);
      chunk = [];
      writes = 0;
    }
    chunk.push(group);
    writes += size;
  }
  if (chunk.length > 0) chunks.push(chunk);

  let archived = 0;
  let skipped = 0;
  for (const groups of chunks) {
    const result = await runTransaction(db, async (t) => {
      const counts = { archived: 0, skipped: 0 };
      const snapsByGroup = [];
      for (const group of groups) {
        snapsByGroup.push(
          await Promise.all(group.deleteIds.map((id) => t.get(txRef(id))))
        );
      }
      groups.forEach((group, i) => {
        const snaps = snapsByGroup[i];
        if (!snaps.every((snap) => snap.exists())) {
          counts.skipped += 1;
          return;
        }
        for (const snap of snaps) t.delete(snap.ref);
        t.set(doc(collection(db, 'users', uid, 'transactions')), group.summary);
        counts.archived += 1;
      });
      return counts;
    });
    archived += result.archived;
    skipped += result.skipped;
  }
  return { archived, skipped };
};

/**
 * Open accounts with no transactions since the archive cutoff, as stored:
 * { closable, withBalance } (see findInactiveAccounts). Writes nothing.
 */
export const loadInactiveAccounts = async (db, uid, now = new Date()) => {
  const { cutoff } = archiveCutoff(now);
  const [accounts, recentSnap] = await Promise.all([
    fetchAccounts(db, uid),
    getDocs(
      query(
        collection(db, 'users', uid, 'transactions'),
        where('date', '>=', cutoff)
      )
    ),
  ]);
  return findInactiveAccounts(accounts, storedDocs(recentSnap));
};

/**
 * Closes (hides) or reopens an account. Closed accounts stay in Firestore so
 * transactions and summaries that name them keep working. Only an account
 * with a zero balance can be closed; the balance is checked as stored.
 */
export const setAccountClosed = async (db, uid, accountId, closed) => {
  const ref = doc(db, 'users', uid, 'accounts', accountId);
  await runTransaction(db, async (t) => {
    const snap = await t.get(ref);
    if (!snap.exists()) throw new Error('Account does not exist.');
    if (closed && snap.data().type === 'Splitwise') {
      throw new Error('The Splitwise account cannot be closed.');
    }
    if (closed && snap.data().balancePaise !== 0) {
      throw new Error('Only an account with a zero balance can be closed.');
    }
    t.update(ref, { closed: closed ? true : deleteField() });
  });
};
