// Firestore writes for transactions, accounts and categories. Every create,
// edit and delete of a transaction changes the transaction document, account
// balances and analytics together, atomically. Callers pass rupees and ids;
// documents are stored in whole paise (see money.js). Transactions hold only
// ids: names live on the account and category documents, so a rename is one
// write.
import {
  collection,
  deleteField,
  doc,
  getDocs,
  increment,
  limit,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ADJUSTMENT_CATEGORIES,
  PARTNER,
  computeInvolvedAccountIds,
  computeMyShare,
  computeSplitwiseAmount,
  computeTransactionEffects,
} from './transactions.js';
import { DAILY_ANALYTICS, MONTHLY_ANALYTICS, toPaise } from './money.js';
import { archiveCutoff, findInactiveAccounts, planArchive } from './archive.js';
import { merchantCategoryField } from './emailParse.js';

const BATCH_LIMIT = 400;

// Reverting a summary row would not match the analytics its originals wrote.
export const ARCHIVED_READ_ONLY =
  'Archived summaries cannot be edited or deleted.';

/**
 * The document to store for a transaction entered in rupees with ids
 * (categoryId, sourceId, destinationId; PARTNER or null for the partner).
 * The joint-account fields (myShare, splitwiseAmountPaise) and
 * involvedAccountIds are derived from the current accounts so every caller
 * gets the same rules. Any other field (e.g. joined display names) is
 * dropped.
 */
export const prepareTransaction = (data, accounts) => {
  const side = (id) => (id === PARTNER || id === undefined ? null : id);
  const tx = {
    type: data.type,
    categoryId: data.categoryId,
    sourceId: data.type === 'Income' ? null : side(data.sourceId),
    destinationId: data.type === 'Expense' ? null : side(data.destinationId),
    date: data.date,
    notes: data.notes ?? '',
    amountPaise: toPaise(data.amount),
    splitAmountPaise: toPaise(data.splitAmount),
  };
  // The bank's transaction id, for a transaction added from an alert email.
  if (typeof data.txnRef === 'string' && data.txnRef) tx.txnRef = data.txnRef;
  const myShare = computeMyShare(tx, accounts);
  if (myShare !== undefined) tx.myShare = myShare;
  const splitwisePaise = Math.round(
    computeSplitwiseAmount({ ...tx, amount: tx.amountPaise }, accounts)
  );
  if (splitwisePaise !== 0) tx.splitwiseAmountPaise = splitwisePaise;
  const splitwiseId = accounts.find((a) => a.type === 'Splitwise')?.id;
  tx.involvedAccountIds = computeInvolvedAccountIds(tx, splitwiseId);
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
 * Takes rupees and ids. Returns the transaction id. A new transaction made
 * from the Inbox passes `pendingId` (and `alsoPendingIds`: copies of the
 * same alert, or its Splitwise entry, that make one transaction): those items are marked added
 * in the same write, so they can't be added twice. An edit may pass
 * `pendingId` too (a Splitwise split put on an existing transaction, or a
 * change on Splitwise applied). With `rememberMerchant` (the merchant name
 * or Splitwise description) a new transaction's category is kept for that
 * merchant, so the next one from it is suggested the same
 * (users/{uid}/settings/merchantCategories, see emailParse.js).
 */
/**
 * Marks an Inbox item added. An email's text isn't kept once handled; a
 * Splitwise item's record of a change on Splitwise goes once applied.
 */
const markPendingAdded = (writer, db, uid, pendingId, transactionId) =>
  writer.update(doc(db, 'users', uid, 'pending', pendingId), {
    status: 'added',
    transactionId,
    text: deleteField(),
    previous: deleteField(),
    changedAt: deleteField(),
  });

export const saveTransaction = async (db, uid, transactionData) => {
  const {
    id,
    pendingId,
    alsoPendingIds = [],
    rememberMerchant,
    ...data
  } = transactionData;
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
      if (pendingId) markPendingAdded(t, db, uid, pendingId, id);
    });
    return id;
  }

  const txRef = doc(transactionsRef);
  const batch = writeBatch(db);
  batch.set(txRef, finalData);
  if (pendingId) {
    markPendingAdded(batch, db, uid, pendingId, txRef.id);
    for (const otherId of alsoPendingIds) {
      markPendingAdded(batch, db, uid, otherId, txRef.id);
    }
    const field = merchantCategoryField(finalData.type, rememberMerchant);
    if (field) {
      batch.set(
        doc(db, 'users', uid, 'settings', 'merchantCategories'),
        { categories: { [field]: finalData.categoryId } },
        { merge: true }
      );
    }
  }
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
 * or updates its name/type/last4. Transactions refer to accounts by id, so a
 * rename is this one write. `last4` (digit strings, for matching bank alert
 * emails) is stored only when non-empty. Returns the account id.
 */
export const saveAccount = async (db, uid, accountData) => {
  const { id, name, type, balance, myShare, last4 } = accountData;
  const accountsRef = collection(db, 'users', uid, 'accounts');
  const hasLast4 = Array.isArray(last4) && last4.length > 0;
  if (id) {
    const update = { name, type };
    if (last4 !== undefined) update.last4 = hasLast4 ? last4 : deleteField();
    await updateDoc(doc(accountsRef, id), update);
    return id;
  }
  const ref = doc(accountsRef);
  const data = { name, type, balancePaise: toPaise(balance) };
  if (myShare !== undefined) data.myShare = myShare;
  if (hasLast4) data.last4 = last4;
  await setDoc(ref, data);
  return ref.id;
};

/** True if any transaction refers to the account. */
const isAccountUsed = async (db, uid, accountId) =>
  !(
    await getDocs(
      query(
        collection(db, 'users', uid, 'transactions'),
        where('involvedAccountIds', 'array-contains', accountId),
        limit(1)
      )
    )
  ).empty;

export const ACCOUNT_IN_USE =
  'This account has transactions, so it can only be closed, not deleted.';

/**
 * Deletes accounts no transaction refers to. Transactions name accounts by
 * id only, so a used account is closed instead (setAccountClosed). The
 * Splitwise account is never deleted. Throws before deleting anything if
 * any account can't go.
 */
export const deleteAccounts = async (db, uid, ids) => {
  const accounts = await fetchAccounts(db, uid);
  for (const id of ids) {
    if (accounts.find((a) => a.id === id)?.type === 'Splitwise') {
      throw new Error('The Splitwise account cannot be deleted.');
    }
    if (await isAccountUsed(db, uid, id)) throw new Error(ACCOUNT_IN_USE);
  }
  const batch = writeBatch(db);
  for (const id of ids) batch.delete(doc(db, 'users', uid, 'accounts', id));
  await batch.commit();
};

// --- Categories ---
// Transactions and analytics refer to categories by id. A category is never
// deleted, only hidden, so old transactions and analytics keep its name.
// Hidden categories include the two balance-adjustment ones.

/** Categories as stored, with ids. */
export const fetchCategories = async (db, uid) => {
  const snap = await getDocs(collection(db, 'users', uid, 'categories'));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
};

/**
 * Creates a category or renames one. The type is fixed once created, since
 * analytics keep each type's totals apart. Two visible categories of the
 * same type can't share a name. Returns the id.
 */
export const saveCategory = async (db, uid, { id, name, transactionType }) => {
  const trimmed = name.trim();
  const categories = await fetchCategories(db, uid);
  const type = id
    ? categories.find((c) => c.id === id)?.transactionType
    : transactionType;
  const clash = categories.some(
    (c) =>
      c.id !== id &&
      !c.hidden &&
      c.transactionType === type &&
      c.name.toLowerCase() === trimmed.toLowerCase()
  );
  if (clash)
    throw new Error(`There is already a ${type} category "${trimmed}".`);
  const categoriesRef = collection(db, 'users', uid, 'categories');
  if (id) {
    await updateDoc(doc(categoriesRef, id), { name: trimmed });
    return id;
  }
  const ref = doc(categoriesRef);
  await setDoc(ref, { name: trimmed, transactionType });
  return ref.id;
};

/** "Deletes" categories: hides them from pickers and the Categories page. */
export const hideCategories = async (db, uid, ids) => {
  const batch = writeBatch(db);
  for (const id of ids) {
    batch.update(doc(db, 'users', uid, 'categories', id), { hidden: true });
  }
  await batch.commit();
};

/**
 * Makes sure the hidden Income/Expense adjustment categories exist and
 * returns all categories as stored.
 */
export const ensureAdjustmentCategories = async (db, uid) => {
  const categories = await fetchCategories(db, uid);
  const batch = writeBatch(db);
  let missing = false;
  for (const { name, transactionType } of ADJUSTMENT_CATEGORIES) {
    if (
      categories.some(
        (c) => c.adjustment && c.transactionType === transactionType
      )
    )
      continue;
    const ref = doc(collection(db, 'users', uid, 'categories'));
    const data = { name, transactionType, hidden: true, adjustment: true };
    batch.set(ref, data);
    categories.push({ id: ref.id, ...data });
    missing = true;
  }
  if (missing) await batch.commit();
  return categories;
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
