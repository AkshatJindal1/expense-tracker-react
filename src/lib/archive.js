// Pure rules for clean-up: archiving old transactions into monthly summaries,
// and finding accounts nobody uses any more. No Firestore or React imports;
// the writes are in transactionStore.js.
//
// An archived month keeps one summary row per (type, category, accounts,
// myShare), holding the summed amounts. Balances and analytics are running
// totals kept separately, so archiving does not change them: the summary
// rows replace the originals without applying or reverting any effects.
// Summary rows are read-only, because reverting one would not match what
// the daily analytics recorded.

import { APP_TIME_ZONE, getAnalyticsIds, toJsDate } from './transactions.js';

/** Transactions older than this many whole months are archived. */
export const ARCHIVE_AFTER_MONTHS = 6;

// India has no daylight saving, so APP_TIME_ZONE is always UTC+05:30.
const monthStart = (monthId) => new Date(`${monthId}-01T00:00:00+05:30`);

/**
 * The first instant (APP_TIME_ZONE) that is not archived: the start of the
 * month ARCHIVE_AFTER_MONTHS before the current one. In December 2026 that
 * is 1 June 2026, so May 2026 and earlier are archived.
 * @param {Date} [now]
 * @returns {{ cutoff: Date, monthId: string }}  monthId YYYY-MM of cutoff
 */
export const archiveCutoff = (now = new Date()) => {
  const [year, month] = getAnalyticsIds(now).monthId.split('-').map(Number);
  const index = year * 12 + (month - 1) - ARCHIVE_AFTER_MONTHS;
  const monthId = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
  return { cutoff: monthStart(monthId), monthId };
};

/** e.g. "May 2026" for "2026-05". */
export const formatMonth = (monthId) =>
  new Date(`${monthId}-15T12:00:00Z`).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: APP_TIME_ZONE,
  });

const groupKey = (tx) =>
  JSON.stringify([
    getAnalyticsIds(tx.date).monthId,
    tx.type,
    tx.category,
    tx.sourceId !== undefined ? tx.sourceId : tx.source,
    tx.destinationId !== undefined ? tx.destinationId : tx.destination,
    tx.myShare ?? null,
  ]);

/** How many original transactions a stored doc stands for. */
const countOf = (tx) => (tx.archived ? tx.archivedCount || 1 : 1);

/**
 * The summary row (stored form, paise) for transactions of one group.
 * Names come from the newest transaction, ids and type from the key.
 */
export const buildSummary = (txs) => {
  const newest = txs.reduce((a, b) =>
    toJsDate(b.date) > toJsDate(a.date) ? b : a
  );
  const sum = (field) => txs.reduce((total, tx) => total + (tx[field] || 0), 0);
  const involved = [];
  for (const tx of txs) {
    for (const name of tx.involvedAccounts || []) {
      if (!involved.includes(name)) involved.push(name);
    }
  }
  const count = txs.reduce((total, tx) => total + countOf(tx), 0);
  const { monthId } = getAnalyticsIds(newest.date);

  const summary = {
    type: newest.type,
    category: newest.category,
    source: newest.source ?? null,
    destination: newest.destination ?? null,
    sourceId: newest.sourceId ?? null,
    destinationId: newest.destinationId ?? null,
    date: monthStart(monthId),
    notes: `${count} transaction${count === 1 ? '' : 's'}`,
    amountPaise: sum('amountPaise'),
    splitAmountPaise: sum('splitAmountPaise'),
    involvedAccounts: involved,
    archived: true,
    archivedCount: count,
  };
  const splitwise = sum('splitwiseAmountPaise');
  if (splitwise !== 0) summary.splitwiseAmountPaise = splitwise;
  if (typeof newest.myShare === 'number') summary.myShare = newest.myShare;
  return summary;
};

/**
 * What archiving would do with these stored transactions ({ id, ...doc },
 * all older than the cutoff). A group that is already a single summary is
 * left alone, so running it again changes nothing; a transaction added later
 * to an archived month is merged into that month's summary.
 * @returns {{
 *   groups: { deleteIds: string[], summary: object }[],
 *   before: number,   documents now
 *   after: number,    documents afterwards
 *   transactions: number,  original transactions they stand for
 *   months: string[], YYYY-MM, oldest first
 * }}
 */
export const planArchive = (storedTxs) => {
  const byKey = new Map();
  for (const tx of storedTxs) {
    const key = groupKey(tx);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(tx);
  }
  const groups = [];
  for (const txs of byKey.values()) {
    if (txs.length === 1 && txs[0].archived) continue;
    groups.push({
      deleteIds: txs.map((tx) => tx.id),
      summary: buildSummary(txs),
    });
  }
  const months = [
    ...new Set(storedTxs.map((tx) => getAnalyticsIds(tx.date).monthId)),
  ].sort();
  return {
    groups,
    before: storedTxs.length,
    after: byKey.size,
    transactions: storedTxs.reduce((total, tx) => total + countOf(tx), 0),
    months,
  };
};

/**
 * Open accounts not used by any of `recentTxs` (stored transactions since
 * the archive cutoff), split into those that can be closed (zero balance)
 * and those that still hold money and need an adjustment first. Takes
 * accounts as stored (balancePaise) or as screens see them (balance).
 * @returns {{ closable: object[], withBalance: object[] }}
 */
export const findInactiveAccounts = (accounts, recentTxs) => {
  const usedIds = new Set();
  const usedNames = new Set();
  for (const tx of recentTxs) {
    if (tx.sourceId) usedIds.add(tx.sourceId);
    if (tx.destinationId) usedIds.add(tx.destinationId);
    for (const name of tx.involvedAccounts || []) usedNames.add(name);
  }
  const balanceOf = (a) => a.balancePaise ?? Math.round((a.balance || 0) * 100);
  // The Splitwise account is never closed: splits are recorded on it.
  const inactive = accounts.filter(
    (a) =>
      !a.closed &&
      a.type !== 'Splitwise' &&
      !usedIds.has(a.id) &&
      !usedNames.has(a.name)
  );
  return {
    closable: inactive.filter((a) => balanceOf(a) === 0),
    withBalance: inactive.filter((a) => balanceOf(a) !== 0),
  };
};

/**
 * A downloadable copy of stored transactions, dates as ISO strings, to keep
 * before archiving replaces them.
 */
export const buildArchiveBackup = (storedTxs, now = new Date()) =>
  JSON.stringify(
    {
      exportedAt: now.toISOString(),
      note: 'Transactions as stored before archiving; amounts in paise.',
      transactions: storedTxs.map((tx) => ({
        ...tx,
        date: toJsDate(tx.date).toISOString(),
      })),
    },
    null,
    2
  );
