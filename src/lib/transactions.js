// Pure business logic for transactions: no Firestore or React imports, so it
// can be unit tested directly. The Firestore layer lives in transactionStore.js.

export const TRANSACTION_TYPES = ['Expense', 'Income', 'Transfer'];

/** Accepts a JS Date or a Firestore Timestamp and returns a JS Date. */
export const toJsDate = (date) =>
  date && typeof date.toDate === 'function' ? date.toDate() : date;

/**
 * Analytics are bucketed by the calendar day in this time zone, whatever the
 * device's zone, so a transaction entered while travelling lands on the
 * same day it would at home.
 */
export const APP_TIME_ZONE = 'Asia/Kolkata';

const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: APP_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Analytics document ids for a date in APP_TIME_ZONE: YYYY-MM and YYYY-MM-DD. */
export const getAnalyticsIds = (date) => {
  const dayId = dayFormatter.format(toJsDate(date)); // en-CA gives YYYY-MM-DD
  return { monthId: dayId.slice(0, 7), dayId };
};

/**
 * Ids of the accounts a stored transaction touches; used to filter
 * transactions by account. `splitwiseId` is the user's Splitwise account.
 */
export const computeInvolvedAccountIds = (tx, splitwiseId = null) => {
  const involved = [];
  if (tx.type === 'Expense' && tx.sourceId) involved.push(tx.sourceId);
  if (tx.type === 'Income' && tx.destinationId) involved.push(tx.destinationId);
  if (tx.type === 'Transfer') {
    if (tx.sourceId) involved.push(tx.sourceId);
    if (tx.destinationId) involved.push(tx.destinationId);
  }
  const touchesSplitwise =
    (tx.splitAmountPaise || 0) > 0 || (tx.splitwiseAmountPaise || 0) !== 0;
  if (touchesSplitwise && splitwiseId && !involved.includes(splitwiseId)) {
    involved.push(splitwiseId);
  }
  return involved;
};

/** { [id]: item } for a list of accounts or categories. */
export const indexById = (items) =>
  Object.fromEntries(items.map((item) => [item.id, item]));

/**
 * A transaction with display names joined in from its ids: `category`,
 * `source` and `destination` (null for the partner or an unused side).
 * Transactions store only ids, so renaming an account or category is one
 * write; these names are for screens and are never stored.
 * @param {object} tx  stored ids (rupee or paise form)
 * @param {Record<string, {name: string}>} accountsById  all, closed included
 * @param {Record<string, {name: string}>} categoriesById  all, hidden included
 */
export const joinTransaction = (tx, accountsById, categoriesById) => {
  const nameOf = (id) =>
    id ? (accountsById[id]?.name ?? 'Unknown account') : null;
  return {
    ...tx,
    category: categoriesById[tx.categoryId]?.name ?? 'Unknown category',
    source: nameOf(tx.sourceId),
    destination: nameOf(tx.destinationId),
  };
};

/**
 * Works out how a stored transaction changes account balances and analytics.
 * sign = 1 applies the transaction, sign = -1 reverts it. All money is in
 * whole paise. Accounts are matched by sourceId/destinationId, the Splitwise
 * account by type; category totals are keyed by categoryId.
 *
 * Balances always move by the full amount. Analytics count only the user's
 * part: minus any Splitwise split, times `tx.myShare` for joint accounts.
 * `tx.splitwiseAmountPaise` (joint-account funding) moves Splitwise.
 *
 * Returns whole-paise numbers:
 *   balanceDeltas: [{ accountId, delta }]
 *   analytics: fields to add to both the monthly and the daily analytics doc
 *   monthId, dayId: which analytics docs to change
 */
export const computeTransactionEffects = (tx, sign, accounts) => {
  const amount = tx.amountPaise || 0;
  const splitAmount = tx.splitAmountPaise || 0;
  const splitwiseAmount = tx.splitwiseAmountPaise || 0;
  const share = tx.myShare ?? 1;
  const find = (id) => (id ? accounts.find((a) => a.id === id) : undefined);
  const source = find(tx.sourceId);
  const destination = find(tx.destinationId);
  const splitwise = accounts.find((a) => a.type === 'Splitwise');
  const balanceDeltas = [];
  const addDelta = (account, delta) => {
    if (account) balanceDeltas.push({ accountId: account.id, delta });
  };

  let analytics = null;
  if (tx.type === 'Expense') {
    const expenseAmount = Math.round((amount - splitAmount) * share);
    addDelta(source, -sign * amount);
    if (splitAmount > 0) addDelta(splitwise, sign * splitAmount);
    analytics = {
      totalExpense: sign * expenseAmount,
      numExpenseTransactions: sign,
      expenseCategoryTotals: { [tx.categoryId]: sign * expenseAmount },
    };
  } else if (tx.type === 'Income') {
    const incomeAmount = Math.round(amount * share);
    addDelta(destination, sign * amount);
    analytics = {
      totalIncome: sign * incomeAmount,
      numIncomeTransactions: sign,
      incomeCategoryTotals: { [tx.categoryId]: sign * incomeAmount },
    };
  } else if (tx.type === 'Transfer') {
    addDelta(source, -sign * amount);
    addDelta(destination, sign * amount);
    analytics = {
      numTransferTransactions: sign,
      transferCategoryTotals: { [tx.categoryId]: sign * amount },
    };
  }
  if (splitwiseAmount !== 0) addDelta(splitwise, sign * splitwiseAmount);

  return { balanceDeltas, analytics, ...getAnalyticsIds(tx.date) };
};

/**
 * The transaction (form input for saveTransaction: rupees, ids) that brings
 * an account's balance to the actual one. difference = actual balance -
 * balance in the app. Saved under the account's hidden adjustment category
 * of the matching type (`categories` must contain it; see
 * ensureAdjustmentCategories). A joint account's share is derived on save
 * like any other Income/Expense in it.
 */
export const buildAdjustmentTransaction = (
  account,
  difference,
  categories,
  now = new Date()
) => {
  const isIncome = difference > 0;
  const type = isIncome ? 'Income' : 'Expense';
  const category = categories.find(
    (c) => c.adjustment && c.transactionType === type
  );
  if (!category) throw new Error(`No ${type} adjustment category.`);
  return {
    type,
    amount: Math.abs(difference),
    categoryId: category.id,
    sourceId: isIncome ? null : account.id,
    destinationId: isIncome ? account.id : null,
    notes: `Balance adjustment for ${account.name}.`,
    splitAmount: 0,
    date: now,
  };
};

/** The two hidden categories balance adjustments are saved under. */
export const ADJUSTMENT_CATEGORIES = [
  { name: 'Income Adjustment', transactionType: 'Income' },
  { name: 'Expense Adjustment', transactionType: 'Expense' },
];

// --- Joint accounts ---
// A joint account (account.myShare < 1) holds its real balance. Expenses and
// income inside it count `amount * myShare` for the user. Money moving between
// it and someone's own money (a "funding" Transfer) records what is owed on
// Splitwise the same day; nothing else in the account touches Splitwise.

/** Value the form uses for the partner as a Transfer side; stored as null. */
export const PARTNER = 'Partner';

export const isJointAccount = (account) =>
  typeof account?.myShare === 'number' && account.myShare < 1;

/** The user's part of an account's balance (the full balance if personal). */
export const myShareOfBalance = (account) => {
  const balance = account.balance || 0;
  return isJointAccount(account)
    ? roundMoney(balance * account.myShare)
    : balance;
};

/**
 * Your money across all accounts, in rupees: every balance, with joint
 * accounts counted at your share. Credit cards are negative when owed and
 * Splitwise is positive when others owe you, so a plain sum is right.
 */
export const netWorth = (accounts) =>
  roundMoney(accounts.reduce((sum, acc) => sum + myShareOfBalance(acc), 0));

/**
 * Figures for one month's analytics document (rupees, as read through
 * analyticsConverter). Averages use the days elapsed so far in the current
 * month (APP_TIME_ZONE) and every day of past months. Balance adjustments
 * are kept apart from real spending categories.
 * Category totals are keyed by category id; names come from
 * `categoriesById` (hidden ones included), and adjustment categories are
 * the ones flagged `adjustment`.
 * @param {import('./types.js').Analytics & {id: string}} summary  id YYYY-MM
 * @param {Record<string, {name: string, adjustment?: boolean}>} categoriesById
 * @param {Date} [now]
 */
export const monthStats = (summary, categoriesById = {}, now = new Date()) => {
  const [year, month] = summary.id.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const { monthId, dayId } = getAnalyticsIds(now);
  let days = daysInMonth;
  if (summary.id === monthId) days = Number(dayId.slice(8));
  else if (summary.id > monthId) days = 0;

  const spent = summary.totalExpense || 0;
  const count = summary.numExpenseTransactions || 0;
  const entries = Object.entries(summary.expenseCategoryTotals || {});
  const isAdjustment = ([id]) => Boolean(categoriesById[id]?.adjustment);
  const categories = entries
    .filter((entry) => !isAdjustment(entry) && entry[1] !== 0)
    .map(([id, amount]) => ({
      id,
      name: categoriesById[id]?.name ?? 'Unknown category',
      amount,
    }))
    .sort((a, b) => b.amount - a.amount);
  const adjustments = roundMoney(
    entries.filter(isAdjustment).reduce((sum, [, amount]) => sum + amount, 0)
  );

  return {
    spent,
    income: summary.totalIncome || 0,
    days,
    count,
    avgPerDay: days > 0 ? roundMoney(spent / days) : 0,
    avgPerTransaction: count > 0 ? roundMoney(spent / count) : 0,
    categories,
    adjustments,
  };
};

/**
 * Parses "your share" of a joint account, typed as a percentage, into the
 * stored fraction. Must be more than 0 and less than 100 (100% is simply a
 * personal account). Rounded to 0.01% so shares like 33.33 stay exact.
 * @param {string|number} percent
 * @returns {{ myShare: number } | { error: string }}
 */
export const parseSharePercent = (percent) => {
  const value = Number(percent);
  if (String(percent).trim() === '' || !Number.isFinite(value)) {
    return { error: 'Enter your share as a percentage.' };
  }
  if (value <= 0 || value >= 100) {
    return { error: 'Your share must be between 0% and 100%.' };
  }
  return { myShare: Math.round(value * 100) / 10000 };
};

/**
 * The last 4 digits an account is known by in bank alerts, typed as a
 * comma- or space-separated list ("1234, 5678": a savings account and its
 * debit card often have different numbers). Empty input means none.
 * @param {string} input
 * @returns {{ last4: string[] } | { error: string }}
 */
export const parseLast4 = (input) => {
  const parts = String(input ?? '')
    .split(/[\s,]+/)
    .filter(Boolean);
  if (parts.some((part) => !/^\d{4}$/.test(part))) {
    return { error: 'Enter 4 digits, separated by commas for more than one.' };
  }
  return { last4: [...new Set(parts)] };
};

// India has no daylight saving, so APP_TIME_ZONE is always UTC+05:30.
const APP_UTC_OFFSET = '+05:30';

/**
 * The instants a range of APP_TIME_ZONE calendar days covers, for date
 * filters: [start of first day, start of the day after the last day).
 * Either end may be empty.
 * @param {string} startDayId YYYY-MM-DD or ''
 * @param {string} endDayId YYYY-MM-DD or ''
 * @returns {{ from: Date|null, before: Date|null }}
 */
export const dayRangeBounds = (startDayId, endDayId) => {
  const dayStart = (dayId) => new Date(`${dayId}T00:00:00${APP_UTC_OFFSET}`);
  return {
    from: startDayId ? dayStart(startDayId) : null,
    before: endDayId
      ? new Date(dayStart(endDayId).getTime() + 24 * 60 * 60 * 1000)
      : null,
  };
};

/** History filters with nothing selected. `account` holds account ids. */
export const EMPTY_FILTERS = Object.freeze({
  startDate: '',
  endDate: '',
  type: [],
  account: [],
});

/**
 * Heading for a day in the transaction list: "Today", "Yesterday", or e.g.
 * "Tuesday, 8 December 2026". Days are APP_TIME_ZONE calendar days.
 * @param {string} dayId YYYY-MM-DD
 * @param {Date} [now]
 */
export const formatDayHeading = (dayId, now = new Date()) => {
  const { dayId: todayId } = getAnalyticsIds(now);
  const { dayId: yesterdayId } = getAnalyticsIds(
    new Date(now.getTime() - 24 * 60 * 60 * 1000)
  );
  if (dayId === todayId) return 'Today';
  if (dayId === yesterdayId) return 'Yesterday';
  // Noon UTC on that date, formatted in UTC, is that date everywhere.
  return new Date(`${dayId}T12:00:00Z`).toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
};

/** Share of available money spent before the home bar turns red. */
export const SPENDING_WARNING_RATIO = 0.75;

/**
 * This month's spending against the money available this month: the
 * balance at the start of the month plus income since. Since
 * net worth now = start + income - spending, that is simply
 * net worth now + spending. Rupees in and out.
 * @param {number} netWorthNow
 * @param {number} spentThisMonth
 */
export const spendingAgainstAvailable = (netWorthNow, spentThisMonth) => {
  const available = roundMoney(netWorthNow + spentThisMonth);
  const over = spentThisMonth > available;
  let ratio = 0;
  if (available > 0) ratio = spentThisMonth / available;
  else if (spentThisMonth > 0) ratio = Infinity;
  return {
    available,
    ratio,
    over,
    overBy: over ? roundMoney(spentThisMonth - available) : 0,
    warn: ratio > SPENDING_WARNING_RATIO,
  };
};

/** The share to store on an Expense/Income, or undefined if not joint. */
export const computeMyShare = (tx, accounts) => {
  const id =
    tx.type === 'Expense'
      ? tx.sourceId
      : tx.type === 'Income'
        ? tx.destinationId
        : null;
  const account = id ? accounts.find((a) => a.id === id) : undefined;
  return isJointAccount(account) ? account.myShare : undefined;
};

/**
 * What a Transfer adds to the Splitwise balance (positive: partner owes the
 * user), in the unit of `tx.amount`, unrounded: callers round to their unit.
 * Sides are sourceId/destinationId; null or PARTNER is the partner's money.
 *   You -> Joint:     + amount * (1 - myShare)   partner owes you their part
 *   Partner -> Joint: - amount * myShare         you owe partner your part
 *   Joint -> You:     - amount * (1 - myShare)   you took partner's part
 *   Joint -> Partner: + amount * myShare         partner took your part
 * Anything else, including joint -> joint, is 0.
 */
export const computeSplitwiseAmount = (tx, accounts) => {
  if (tx.type !== 'Transfer') return 0;
  const amount = tx.amount || 0;
  const side = (id) =>
    id == null || id === PARTNER
      ? { partner: true }
      : { account: accounts.find((a) => a.id === id) };
  const from = side(tx.sourceId);
  const to = side(tx.destinationId);
  const fromJoint = isJointAccount(from.account);
  const toJoint = isJointAccount(to.account);
  if (fromJoint === toJoint) return 0;

  let result;
  if (toJoint) {
    const share = to.account.myShare;
    result = from.partner ? -amount * share : amount * (1 - share);
  } else {
    const share = from.account.myShare;
    result = to.partner ? amount * share : -amount * (1 - share);
  }
  return result || 0; // avoid -0
};

/**
 * Extra lines a transaction card shows under the amount, in rupees, for the
 * rules that aren't visible from the amount alone. Takes a transaction as
 * screens see it (rupees).
 * @param {import('./types.js').Transaction} tx
 * @returns {{ label: string, amount: number }[]}
 */
export const describeTransactionExtras = (tx) => {
  const extras = [];
  if ((tx.splitAmount || 0) > 0) {
    extras.push({ label: 'Split', amount: tx.splitAmount });
  }
  if (
    typeof tx.myShare === 'number' &&
    tx.myShare < 1 &&
    (tx.type === 'Expense' || tx.type === 'Income')
  ) {
    extras.push({
      label: 'Your share',
      amount: roundMoney(
        ((tx.amount || 0) - (tx.splitAmount || 0)) * tx.myShare
      ),
    });
  }
  const owed = tx.splitwiseAmount || 0;
  if (owed > 0) extras.push({ label: 'Partner owes you', amount: owed });
  if (owed < 0) extras.push({ label: 'You owe partner', amount: -owed });
  return extras;
};

/** Rounds to paise so shares like 1/3 don't leave long fractions. */
export const roundMoney = (value) => Math.round(value * 100) / 100;
