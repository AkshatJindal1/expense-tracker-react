// One-time switch to data model v2 for every user (or one, with --uid):
//   - accounts:     balance -> balancePaise
//   - transactions: amount/splitAmount/splitwiseAmount -> *Paise, plus
//                   sourceId/destinationId resolved from the account names,
//                   and the literal 'Splitwise' in involvedAccounts replaced
//                   by the Splitwise account's real name
//   - analytics:    analytics/{uid}/monthly|daily copied to monthlyPaise|
//                   dailyPaise in paise; the originals stay as a backup
// Documents already converted are skipped, so it is safe to run twice.
//
// Usage (dry run by default; --apply writes):
//   GOOGLE_APPLICATION_CREDENTIALS=key.json node scripts/migrate-v2.mjs [--uid <uid>] [--apply]
import { pathToFileURL } from 'node:url';

const BATCH_LIMIT = 400;
const toPaise = (rupees) => Math.round((Number(rupees) || 0) * 100);
// Amounts with more than two decimals lose the extra precision; reported.
const isWholePaise = (rupees) =>
  Math.abs((Number(rupees) || 0) * 100 - toPaise(rupees)) < 1e-6;

/** { set, remove } for an account, or null if already converted. */
export const convertAccount = (data) => {
  if (!('balance' in data) || 'balancePaise' in data) return null;
  return { set: { balancePaise: toPaise(data.balance) }, remove: ['balance'] };
};

/**
 * { set, remove, notes } for a transaction, or null if already converted.
 * `accounts` are the user's accounts as { id, name, type }.
 */
export const convertTransaction = (data, accounts) => {
  if (!('amount' in data) || 'amountPaise' in data) return null;
  const notes = [];
  const set = {
    amountPaise: toPaise(data.amount),
    splitAmountPaise: toPaise(data.splitAmount),
  };
  if (data.splitwiseAmount) {
    set.splitwiseAmountPaise = toPaise(data.splitwiseAmount);
  }
  for (const field of ['amount', 'splitAmount', 'splitwiseAmount']) {
    if (field in data && !isWholePaise(data[field])) {
      notes.push(`${field} ${data[field]} rounded to paise`);
    }
  }

  const idOf = (name, side) => {
    if (name == null) return null;
    const account = accounts.find((a) => a.name === name);
    if (!account) notes.push(`${side} "${name}" matches no account`);
    return account?.id ?? null;
  };
  if (!('sourceId' in data)) set.sourceId = idOf(data.source, 'source');
  if (!('destinationId' in data))
    set.destinationId = idOf(data.destination, 'destination');

  const splitwiseName = accounts.find((a) => a.type === 'Splitwise')?.name;
  if (
    splitwiseName &&
    splitwiseName !== 'Splitwise' &&
    data.involvedAccounts?.includes('Splitwise') &&
    !accounts.some((a) => a.name === 'Splitwise')
  ) {
    set.involvedAccounts = data.involvedAccounts.map((n) =>
      n === 'Splitwise' ? splitwiseName : n
    );
    notes.push(`involvedAccounts: Splitwise -> ${splitwiseName}`);
  }

  return {
    set,
    remove: ['amount', 'splitAmount', 'splitwiseAmount'].filter(
      (f) => f in data
    ),
    notes,
  };
};

/** Analytics in paise: every number except num* counters, maps included. */
export const convertAnalytics = (data) =>
  Object.fromEntries(
    Object.entries(data).map(([key, value]) => {
      if (key.startsWith('num')) return [key, value];
      if (typeof value === 'number') return [key, toPaise(value)];
      if (value && typeof value === 'object')
        return [key, convertAnalytics(value)];
      return [key, value];
    })
  );

const ANALYTICS = [
  ['monthly', 'monthlyPaise'],
  ['daily', 'dailyPaise'],
];

/**
 * Plans (and with apply: true, writes) the migration. `db` is a
 * firebase-admin Firestore. Returns a per-user report.
 */
export const migrateToV2 = async (db, { uid, apply = false } = {}) => {
  const { FieldValue } = await import('firebase-admin/firestore');
  const userRefs = uid
    ? [db.collection('users').doc(uid)]
    : await db.collection('users').listDocuments();
  const report = [];
  const writes = [];
  const update = (ref, { set, remove }) =>
    writes.push((batch) =>
      batch.update(ref, {
        ...set,
        ...Object.fromEntries(remove.map((f) => [f, FieldValue.delete()])),
      })
    );

  for (const userRef of userRefs) {
    const entry = {
      uid: userRef.id,
      accounts: 0,
      transactions: 0,
      analytics: 0,
      notes: [],
    };

    const accountSnap = await userRef.collection('accounts').get();
    const accounts = accountSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    for (const d of accountSnap.docs) {
      const change = convertAccount(d.data());
      if (change) {
        entry.accounts++;
        update(d.ref, change);
      }
    }

    const txSnap = await userRef.collection('transactions').get();
    for (const d of txSnap.docs) {
      const change = convertTransaction(d.data(), accounts);
      if (change) {
        entry.transactions++;
        entry.notes.push(...change.notes.map((n) => `${d.id}: ${n}`));
        update(d.ref, change);
      }
    }

    const analyticsRef = db.collection('analytics').doc(userRef.id);
    for (const [from, to] of ANALYTICS) {
      const [source, target] = await Promise.all([
        analyticsRef.collection(from).get(),
        analyticsRef.collection(to).get(),
      ]);
      const done = new Set(target.docs.map((d) => d.id));
      for (const d of source.docs) {
        if (done.has(d.id)) continue;
        entry.analytics++;
        const data = convertAnalytics(d.data());
        const ref = analyticsRef.collection(to).doc(d.id);
        writes.push((batch) => batch.set(ref, data));
      }
    }
    report.push(entry);
  }

  if (apply) {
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
  const apply = args.includes('--apply');
  const uidIndex = args.indexOf('--uid');
  const uid = uidIndex >= 0 ? args[uidIndex + 1] : undefined;
  const { initializeApp, applicationDefault } = await import(
    'firebase-admin/app'
  );
  const { getFirestore } = await import('firebase-admin/firestore');
  const app = initializeApp({
    credential: applicationDefault(),
    projectId: 'akshat-expense-tracker-app',
  });
  const report = await migrateToV2(getFirestore(app), { uid, apply });

  console.log(apply ? 'APPLIED:' : 'DRY RUN (nothing written):');
  for (const r of report) {
    console.log(
      `  ${r.uid}: ${r.accounts} account(s), ${r.transactions} transaction(s), ${r.analytics} analytics doc(s)`
    );
    for (const note of r.notes) console.log(`    ${note}`);
  }
};

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
