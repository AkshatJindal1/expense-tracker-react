// One-time switch to data model v3 for every user (or one, with --uid):
// transactions and analytics refer to categories and accounts by id only.
//   - categories:   the "Income Adjustment" / "Expense Adjustment" categories
//                   are marked hidden + adjustment (created if missing); a
//                   category name still used by a transaction or analytics
//                   but no longer in the list is recreated, hidden
//   - transactions: + categoryId, + involvedAccountIds (account ids);
//                   - category, source, destination, involvedAccounts
//   - analytics:    monthlyPaise/dailyPaise category totals keyed by
//                   category id instead of name
// Every change is checked before writing: each transaction must show the
// same names through the app's join, and each analytics doc the same
// totals per category name. Documents already converted are skipped, so it
// is safe to run twice.
//
// Usage (dry run by default; --apply writes, after saving a backup):
//   GOOGLE_APPLICATION_CREDENTIALS=key.json node scripts/migrate-v3.mjs \
//     [--uid <uid>] [--apply --backup <file.json>]
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  ADJUSTMENT_CATEGORIES,
  computeInvolvedAccountIds,
  indexById,
  joinTransaction,
} from '../src/lib/transactions.js';

const BATCH_LIMIT = 400;
const NAME_FIELDS = ['category', 'source', 'destination', 'involvedAccounts'];
const MAPS = {
  expenseCategoryTotals: 'Expense',
  incomeCategoryTotals: 'Income',
  transferCategoryTotals: 'Transfer',
};
const ANALYTICS = ['monthlyPaise', 'dailyPaise'];

const keyOf = (name, type) => JSON.stringify([name, type]);

/**
 * Works out the v3 writes for one user's documents ({ id, ...data } each;
 * analytics also carry `kind`). `newId()` gives an id for a new category.
 * Pure: writes nothing. Returns { categories, transactions, analytics }
 * write lists, `notes` and `mismatches` (checks that failed; must be empty
 * before applying).
 */
export const planV3 = (
  { accounts, categories, transactions, analytics },
  newId
) => {
  const notes = [];
  const mismatches = [];
  const finalCategories = categories.map((c) => ({ ...c }));
  const categoryWrites = [];
  const byKey = new Map();
  // Visible categories win if a name/type pair exists twice.
  for (const c of [...finalCategories].sort(
    (a, b) => Number(!!a.hidden) - Number(!!b.hidden)
  )) {
    const key = keyOf(c.name, c.transactionType);
    if (!byKey.has(key)) byKey.set(key, c);
  }
  const addHidden = (name, transactionType, extra = {}) => {
    const c = { id: newId(), name, transactionType, hidden: true, ...extra };
    const { id, ...data } = c;
    categoryWrites.push({ id, data, create: true });
    finalCategories.push(c);
    byKey.set(keyOf(name, transactionType), c);
    notes.push(`category created: ${transactionType} "${name}" (hidden)`);
    return c;
  };

  // Adjustment categories: hidden, flagged.
  for (const { name, transactionType } of ADJUSTMENT_CATEGORIES) {
    if (
      finalCategories.some(
        (c) => c.adjustment && c.transactionType === transactionType
      )
    )
      continue;
    const existing = byKey.get(keyOf(name, transactionType));
    if (existing) {
      existing.hidden = true;
      existing.adjustment = true;
      categoryWrites.push({
        id: existing.id,
        data: { hidden: true, adjustment: true },
      });
    } else {
      addHidden(name, transactionType, { adjustment: true });
    }
  }

  const categoryIds = new Set(finalCategories.map((c) => c.id));
  const resolveCategory = (name, type) =>
    (byKey.get(keyOf(name, type)) ?? addHidden(name, type)).id;

  // Transactions.
  const accountByName = new Map(accounts.map((a) => [a.name, a]));
  const splitwiseId = accounts.find((a) => a.type === 'Splitwise')?.id ?? null;
  const transactionWrites = [];
  const converted = [];
  for (const tx of transactions) {
    const needs =
      NAME_FIELDS.some((f) => f in tx) ||
      !('categoryId' in tx) ||
      !('involvedAccountIds' in tx);
    if (!needs) continue;
    const idFor = (id, name, side) => {
      if (id) return id;
      if (name == null) return null;
      const account = accountByName.get(name);
      if (!account)
        notes.push(`${tx.id}: ${side} "${name}" matches no account`);
      return account?.id ?? null;
    };
    const set = {
      categoryId: tx.categoryId ?? resolveCategory(tx.category, tx.type),
      sourceId: idFor(tx.sourceId, tx.source, 'source'),
      destinationId: idFor(tx.destinationId, tx.destination, 'destination'),
    };
    set.involvedAccountIds = computeInvolvedAccountIds(
      { ...tx, ...set },
      splitwiseId
    );
    if (tx.involvedAccounts) {
      const fromNames = tx.involvedAccounts
        .map((n) => accountByName.get(n)?.id)
        .sort();
      if (
        JSON.stringify(fromNames) !==
        JSON.stringify([...set.involvedAccountIds].sort())
      ) {
        notes.push(
          `${tx.id}: involvedAccounts ${JSON.stringify(tx.involvedAccounts)} recomputed`
        );
      }
    }
    const remove = NAME_FIELDS.filter((f) => f in tx);
    transactionWrites.push({ id: tx.id, set, remove });
    const after = { ...tx, ...set };
    for (const f of remove) delete after[f];
    converted.push([tx, after]);
  }

  // Analytics: category totals by id. Keys that are already ids stay.
  for (const c of finalCategories) categoryIds.add(c.id);
  const analyticsWrites = [];
  const convertedAnalytics = [];
  for (const docData of analytics) {
    const set = {};
    for (const [field, type] of Object.entries(MAPS)) {
      const map = docData[field];
      if (!map || Object.keys(map).every((k) => categoryIds.has(k))) continue;
      const next = {};
      for (const [key, value] of Object.entries(map)) {
        const id = categoryIds.has(key) ? key : resolveCategory(key, type);
        next[id] = (next[id] || 0) + value;
      }
      set[field] = next;
    }
    if (Object.keys(set).length > 0) {
      analyticsWrites.push({ kind: docData.kind, id: docData.id, set });
      convertedAnalytics.push([docData, { ...docData, ...set }]);
    }
  }

  // Checks, against the final categories.
  const categoriesById = indexById(finalCategories);
  const accountsById = indexById(accounts);
  for (const [before, after] of converted) {
    const joined = joinTransaction(after, accountsById, categoriesById);
    for (const field of ['category', 'source', 'destination']) {
      if ((before[field] ?? null) !== (joined[field] ?? null)) {
        mismatches.push(
          `${before.id}: ${field} "${before[field]}" would show as "${joined[field]}"`
        );
      }
    }
  }
  const byName = (map, ids) => {
    const totals = {};
    for (const [key, value] of Object.entries(map || {})) {
      const name = ids ? categoriesById[key]?.name : key;
      totals[name] = (totals[name] || 0) + value;
    }
    return totals;
  };
  for (const [before, after] of convertedAnalytics) {
    for (const field of Object.keys(MAPS)) {
      if (!before[field]) continue;
      const wasIds = Object.keys(before[field]).every((k) =>
        categoryIds.has(k)
      );
      const a = JSON.stringify(
        Object.entries(byName(before[field], wasIds)).sort()
      );
      const b = JSON.stringify(
        Object.entries(byName(after[field], true)).sort()
      );
      if (a !== b)
        mismatches.push(`${before.kind}/${before.id}: ${field} totals differ`);
    }
  }

  return {
    categories: categoryWrites,
    transactions: transactionWrites,
    analytics: analyticsWrites,
    notes,
    mismatches,
  };
};

const readAll = async (ref) =>
  (await ref.get()).docs.map((d) => ({ id: d.id, ...d.data() }));

/** Everything the migration reads, per user, for planV3 and the backup. */
const loadUser = async (db, uid) => {
  const user = db.collection('users').doc(uid);
  const analyticsRef = db.collection('analytics').doc(uid);
  const analytics = [];
  for (const kind of ANALYTICS) {
    for (const d of await readAll(analyticsRef.collection(kind))) {
      analytics.push({ kind, ...d });
    }
  }
  return {
    accounts: await readAll(user.collection('accounts')),
    categories: await readAll(user.collection('categories')),
    transactions: await readAll(user.collection('transactions')),
    analytics,
  };
};

/** JSON with Firestore Timestamps as ISO strings. */
const toJson = (value) =>
  JSON.stringify(
    value,
    (key, v) =>
      v && typeof v === 'object' && typeof v.toDate === 'function'
        ? v.toDate().toISOString()
        : v,
    2
  );

/**
 * Plans (and with apply: true, writes) the migration. `db` is a
 * firebase-admin Firestore. With apply, `backup` (a path) gets every
 * document read first. Refuses to write if any check fails.
 */
export const migrateToV3 = async (db, { uid, apply = false, backup } = {}) => {
  const { FieldValue } = await import('firebase-admin/firestore');
  const uids = uid
    ? [uid]
    : (await db.collection('users').listDocuments()).map((r) => r.id);
  const users = {};
  for (const id of uids) users[id] = await loadUser(db, id);

  const report = [];
  const writes = [];
  for (const [id, data] of Object.entries(users)) {
    const newId = () =>
      db.collection('users').doc(id).collection('categories').doc().id;
    const plan = planV3(data, newId);
    report.push({ uid: id, ...plan });
    const user = db.collection('users').doc(id);
    for (const c of plan.categories) {
      const ref = user.collection('categories').doc(c.id);
      writes.push((b) =>
        c.create ? b.set(ref, c.data) : b.update(ref, c.data)
      );
    }
    for (const t of plan.transactions) {
      const ref = user.collection('transactions').doc(t.id);
      writes.push((b) =>
        b.update(ref, {
          ...t.set,
          ...Object.fromEntries(t.remove.map((f) => [f, FieldValue.delete()])),
        })
      );
    }
    for (const a of plan.analytics) {
      const ref = db
        .collection('analytics')
        .doc(id)
        .collection(a.kind)
        .doc(a.id);
      writes.push((b) => b.update(ref, a.set));
    }
  }

  if (apply) {
    if (report.some((r) => r.mismatches.length > 0)) {
      throw new Error(
        'Checks failed; nothing written. Run without --apply to see them.'
      );
    }
    if (!backup) throw new Error('--apply needs --backup <file.json>.');
    writeFileSync(
      backup,
      toJson({ exportedAt: new Date().toISOString(), users })
    );
    for (let i = 0; i < writes.length; i += BATCH_LIMIT) {
      const batch = db.batch();
      writes.slice(i, i + BATCH_LIMIT).forEach((write) => write(batch));
      await batch.commit();
    }
  }
  return report;
};

const main = async () => {
  const args = process.argv.slice(2);
  const valueOf = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const apply = args.includes('--apply');
  const { initializeApp, applicationDefault } = await import(
    'firebase-admin/app'
  );
  const { getFirestore } = await import('firebase-admin/firestore');
  const app = initializeApp({
    credential: applicationDefault(),
    projectId: 'akshat-expense-tracker-app',
  });
  const report = await migrateToV3(getFirestore(app), {
    uid: valueOf('--uid'),
    apply,
    backup: valueOf('--backup'),
  });

  console.log(apply ? 'APPLIED:' : 'DRY RUN (nothing written):');
  for (const r of report) {
    console.log(
      `  ${r.uid}: ${r.categories.length} category write(s), ${r.transactions.length} transaction(s), ${r.analytics.length} analytics doc(s), ${r.mismatches.length} check failure(s)`
    );
    for (const note of r.notes) console.log(`    note: ${note}`);
    for (const m of r.mismatches) console.log(`    MISMATCH: ${m}`);
  }
};

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
