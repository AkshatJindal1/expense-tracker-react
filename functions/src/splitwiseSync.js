// Brings Splitwise activity into each linked user's review queue
// (users/{uid}/pending/splitwise_<expenseId>), next to imported emails.
// Splitwise has no webhooks, so this runs on a schedule (and on demand from
// the app) and asks for expenses updated since the last run.
//
// Each user links Splitwise by saving a personal API key in
// splitwiseLinks/{uid}. Rules let the owner write that doc but nobody read
// it, so only this server code ever sees the key. Sync state (cursor, the
// Splitwise user id) is kept in the same doc; what the app may show (linked
// name, last sync, last error) goes to users/{uid}/settings/splitwise.
//
// A pending Splitwise item:
//   new        a suggestion to review; refreshed while still new
//   added      the user added it (transactionId); later changes that move
//              money mark it `changed`, with `previous` amounts
//   dismissed  left alone, also when Splitwise changes it later
//
// Plain logic with no Firebase imports: `db` is an Admin SDK Firestore and
// `fetchJson(url, apiKey)` returns parsed JSON or throws an Error carrying
// `status`, so tests run it against the emulator with a fake Splitwise.

export const SPLITWISE_API = 'https://secure.splitwise.com/api/v3.0';

const DAY_MS = 24 * 60 * 60 * 1000;
/** How far back the first sync after linking looks. */
const FIRST_LOOK_BACK_DAYS = 14;
/** Expenses created before this aren't suggested (handled or pre-linking). */
const MAX_NEW_AGE_DAYS = 30;
const PAGE = 100;
const MAX_PAGES = 10;

/** Rupees in a Splitwise amount string, rounded to paise. */
const money = (value) => Math.round(parseFloat(value || '0') * 100) / 100;

/**
 * The fields kept for one Splitwise expense, seen by `meId`, or null when
 * the user has no part in it.
 */
export const readExpense = (expense, meId) => {
  const me = (expense.users || []).find(
    (u) => String(u.user_id ?? u.user?.id) === String(meId)
  );
  const myPaid = money(me?.paid_share);
  const myOwed = money(me?.owed_share);
  if (!me || (myPaid === 0 && myOwed === 0)) return null;
  const others = (expense.users || [])
    .filter((u) => u !== me)
    .map((u) =>
      [u.user?.first_name, u.user?.last_name].filter(Boolean).join(' ')
    )
    .filter(Boolean);
  return {
    expenseId: String(expense.id),
    description: String(expense.description || '').slice(0, 300),
    cost: money(expense.cost),
    currency: String(expense.currency_code || 'INR'),
    date: new Date(expense.date),
    payment: expense.payment === true,
    category: expense.category?.name || null,
    myPaid,
    myOwed,
    others: others.slice(0, 10),
    createdAt: new Date(expense.created_at),
    updatedAt: new Date(expense.updated_at),
    deleted: !!expense.deleted_at,
  };
};

/** True when a change moves money: amounts, shares or deletion. */
const movesMoney = (before, after) =>
  before.cost !== after.cost ||
  before.myPaid !== after.myPaid ||
  before.myOwed !== after.myOwed ||
  before.currency !== after.currency ||
  !!before.deleted !== !!after.deleted;

const amountsOf = (item) => ({
  cost: item.cost,
  myPaid: item.myPaid,
  myOwed: item.myOwed,
  currency: item.currency,
  deleted: !!item.deleted,
});

/**
 * Applies one expense to the user's pending queue. Returns what happened:
 * 'created' | 'refreshed' | 'changed' | 'removed' | 'skipped'.
 */
export const applyExpense = async ({ db, uid, item, now }) => {
  const ref = db.doc(`users/${uid}/pending/splitwise_${item.expenseId}`);
  const snap = await ref.get();
  const fields = { source: 'splitwise', ...item };

  if (!snap.exists) {
    const tooOld = now - item.createdAt > MAX_NEW_AGE_DAYS * DAY_MS;
    if (item.deleted || tooOld) return 'skipped';
    await ref.create({ ...fields, receivedAt: now, status: 'new' });
    return 'created';
  }

  const stored = snap.data();
  if (stored.status === 'new') {
    if (item.deleted) {
      await ref.delete();
      return 'removed';
    }
    await ref.update(fields);
    return 'refreshed';
  }
  if (
    (stored.status === 'added' || stored.status === 'changed') &&
    movesMoney(stored, item)
  ) {
    await ref.update({
      ...fields,
      status: 'changed',
      // What the user's transaction was made from, kept across edits.
      previous: stored.previous ?? amountsOf(stored),
      changedAt: now,
    });
    return 'changed';
  }
  return 'skipped';
};

/** Every expense updated after `since`, oldest pages first. */
const fetchUpdated = async (fetchJson, apiKey, since) => {
  const all = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const params = new URLSearchParams({
      updated_after: since.toISOString(),
      limit: String(PAGE),
      offset: String(page * PAGE),
    });
    const { expenses = [] } = await fetchJson(
      `${SPLITWISE_API}/get_expenses?${params}`,
      apiKey
    );
    all.push(...expenses);
    if (expenses.length < PAGE) break;
  }
  return all;
};

const errorMessage = (err) =>
  err?.status === 401 || err?.status === 403
    ? 'Splitwise did not accept the API key. Link it again with a new key.'
    : 'Could not reach Splitwise. It will try again in 15 minutes.';

/**
 * Syncs one linked user. Never throws for Splitwise errors: they are
 * recorded on the user's status doc. Returns counts per outcome.
 */
export const syncUser = async ({ db, uid, fetchJson, now = new Date() }) => {
  const linkRef = db.doc(`splitwiseLinks/${uid}`);
  const statusRef = db.doc(`users/${uid}/settings/splitwise`);
  const link = (await linkRef.get()).data();
  if (!link?.apiKey) return { linked: false };

  const counts = {};
  try {
    let { meId, meName } = link;
    if (!meId) {
      const { user } = await fetchJson(
        `${SPLITWISE_API}/get_current_user`,
        link.apiKey
      );
      meId = String(user.id);
      meName = [user.first_name, user.last_name].filter(Boolean).join(' ');
    }
    // A minute of overlap: an expense saved while the last run was reading
    // is fetched again, which applyExpense handles.
    const since = link.cursor
      ? new Date(link.cursor.toDate().getTime() - 60_000)
      : new Date(now.getTime() - FIRST_LOOK_BACK_DAYS * DAY_MS);
    const expenses = await fetchUpdated(fetchJson, link.apiKey, since);
    for (const expense of expenses) {
      const item = readExpense(expense, meId);
      const outcome = item
        ? await applyExpense({ db, uid, item, now })
        : 'skipped';
      counts[outcome] = (counts[outcome] || 0) + 1;
    }
    // Only if the key wasn't replaced meanwhile (that resets the sync).
    await db.runTransaction(async (t) => {
      const current = (await t.get(linkRef)).data();
      if (current?.apiKey === link.apiKey) {
        t.update(linkRef, { meId, meName, cursor: now });
      }
    });
    await statusRef.set({
      linked: true,
      name: meName || null,
      lastSyncAt: now,
      lastError: null,
    });
  } catch (err) {
    await statusRef.set(
      { linked: true, lastError: errorMessage(err), lastErrorAt: now },
      { merge: true }
    );
    return { error: errorMessage(err), cause: err };
  }
  return counts;
};

/** Syncs every linked user. Returns { uid: result }. */
export const syncAll = async ({ db, fetchJson, now = new Date() }) => {
  const links = await db.collection('splitwiseLinks').get();
  const results = {};
  for (const doc of links.docs) {
    results[doc.id] = await syncUser({ db, uid: doc.id, fetchJson, now });
  }
  return results;
};

/** fetchJson for the real Splitwise API (personal API key as a Bearer token). */
export const splitwiseFetch = async (url, apiKey) => {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    const err = new Error(`Splitwise answered ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
};
