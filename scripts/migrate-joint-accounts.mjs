// One-time switch from the old shared-account model (isShared, storing the
// user's half) to joint accounts (real balance, myShare).
//
// For each account with isShared:
//   - set myShare: 0.5, remove isShared, set balance to the real bank balance
// For each old transaction that stored a half amount in such an account
// (Expenses from it, and Income Adjustments into it), without myShare:
//   - double amount and set myShare: 0.5. Analytics stay the same, since
//     amount * myShare equals the half that was counted before.
// Expenses that also had a Splitwise split are skipped and listed, because
// doubling them would change their analytics; fix those by hand.
// Other old Income/Transfers and past analytics are left as they are.
//
// Usage (dry run by default; --apply writes):
//   GOOGLE_APPLICATION_CREDENTIALS=key.json node scripts/migrate-joint-accounts.mjs \
//     --uid <firebase uid> --balance "Joint=14000" [--balance "Other=500"] [--apply]
import { pathToFileURL } from 'node:url';

const SHARE = 0.5;
const BATCH_LIMIT = 400;

const needsDoubling = (tx, sharedNames) =>
  tx.myShare === undefined &&
  ((tx.type === 'Expense' && sharedNames.has(tx.source)) ||
    (tx.type === 'Income' &&
      tx.category === 'Income Adjustment' &&
      sharedNames.has(tx.destination)));

/**
 * Plans (and with apply: true, writes) the migration for one user.
 * `db` is a firebase-admin Firestore instance.
 * `realBalances` maps each shared account's name to its real bank balance.
 */
export const migrateJointAccounts = async (
  db,
  uid,
  realBalances,
  { apply = false } = {}
) => {
  const userRef = db.collection('users').doc(uid);
  const accountsSnap = await userRef.collection('accounts').get();
  const shared = accountsSnap.docs.filter((d) => d.data().isShared === true);
  const sharedNames = new Set(shared.map((d) => d.data().name));

  const missing = [...sharedNames].filter(
    (name) => typeof realBalances[name] !== 'number'
  );
  if (missing.length) {
    throw new Error(
      `Real balance needed for shared account(s): ${missing.join(', ')}`
    );
  }

  const plan = { accounts: [], transactions: [], skipped: [] };
  for (const d of shared) {
    const { name, balance } = d.data();
    plan.accounts.push({
      ref: d.ref,
      name,
      oldBalance: balance,
      newBalance: realBalances[name],
    });
  }

  const txSnap = await userRef.collection('transactions').get();
  for (const d of txSnap.docs) {
    const tx = d.data();
    if (!needsDoubling(tx, sharedNames)) continue;
    const entry = {
      ref: d.ref,
      id: d.id,
      type: tx.type,
      category: tx.category,
      oldAmount: tx.amount,
      newAmount: tx.amount * 2,
    };
    if ((tx.splitAmount || 0) > 0) plan.skipped.push(entry);
    else plan.transactions.push(entry);
  }

  if (apply) {
    const { FieldValue } = await import('firebase-admin/firestore');
    const writes = [
      ...plan.accounts.map(
        (a) => (batch) =>
          batch.update(a.ref, {
            myShare: SHARE,
            balance: a.newBalance,
            isShared: FieldValue.delete(),
          })
      ),
      ...plan.transactions.map(
        (t) => (batch) =>
          batch.update(t.ref, { amount: t.newAmount, myShare: SHARE })
      ),
    ];
    for (let i = 0; i < writes.length; i += BATCH_LIMIT) {
      const batch = db.batch();
      writes.slice(i, i + BATCH_LIMIT).forEach((write) => write(batch));
      await batch.commit();
    }
  }

  return plan;
};

const parseArgs = (argv) => {
  const args = { balances: {}, apply: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--apply') args.apply = true;
    else if (arg === '--uid') args.uid = argv[++i];
    else if (arg === '--project') args.project = argv[++i];
    else if (arg === '--balance') {
      const [name, value] = argv[++i].split('=');
      args.balances[name] = Number(value);
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!args.uid) throw new Error('--uid is required');
  return args;
};

const main = async () => {
  const args = parseArgs(process.argv.slice(2));
  const { initializeApp, applicationDefault } = await import(
    'firebase-admin/app'
  );
  const { getFirestore } = await import('firebase-admin/firestore');
  const app = initializeApp({
    credential: applicationDefault(),
    projectId: args.project || 'akshat-expense-tracker-app',
  });
  const plan = await migrateJointAccounts(
    getFirestore(app),
    args.uid,
    args.balances,
    { apply: args.apply }
  );

  console.log(args.apply ? 'APPLIED:' : 'DRY RUN (nothing written):');
  for (const a of plan.accounts) {
    console.log(
      `  account ${a.name}: balance ${a.oldBalance} -> ${a.newBalance}, myShare ${SHARE}`
    );
  }
  console.log(`  ${plan.transactions.length} transaction(s) doubled:`);
  for (const t of plan.transactions) {
    console.log(
      `    ${t.id} ${t.type} ${t.category}: ${t.oldAmount} -> ${t.newAmount}`
    );
  }
  if (plan.skipped.length) {
    console.log(`  ${plan.skipped.length} skipped (have a Splitwise split):`);
    for (const t of plan.skipped) {
      console.log(`    ${t.id} ${t.type} ${t.category}: ${t.oldAmount}`);
    }
  }
};

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
