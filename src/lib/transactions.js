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
 * Account names a stored transaction touches; used to filter transactions by
 * account. `splitwiseName` is the name of the user's Splitwise account.
 */
export const computeInvolvedAccounts = (tx, splitwiseName = 'Splitwise') => {
  const involved = [];
  if (tx.type === 'Expense' && tx.source) involved.push(tx.source);
  if (tx.type === 'Income' && tx.destination) involved.push(tx.destination);
  if (tx.type === 'Transfer') {
    if (tx.source) involved.push(tx.source);
    if (tx.destination) involved.push(tx.destination);
  }
  const touchesSplitwise =
    (tx.splitAmountPaise || 0) > 0 || (tx.splitwiseAmountPaise || 0) !== 0;
  if (touchesSplitwise && !involved.includes(splitwiseName)) {
    involved.push(splitwiseName);
  }
  return involved;
};

/**
 * Works out how a stored transaction changes account balances and analytics.
 * sign = 1 applies the transaction, sign = -1 reverts it. All money is in
 * whole paise. Accounts are matched by sourceId/destinationId (by name only
 * for documents saved before ids existed); the Splitwise account by type.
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
  const find = (id, name) =>
    id !== undefined
      ? accounts.find((a) => a.id === id)
      : accounts.find((a) => a.name === name);
  const source = find(tx.sourceId, tx.source);
  const destination = find(tx.destinationId, tx.destination);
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
      expenseCategoryTotals: { [tx.category]: sign * expenseAmount },
    };
  } else if (tx.type === 'Income') {
    const incomeAmount = Math.round(amount * share);
    addDelta(destination, sign * amount);
    analytics = {
      totalIncome: sign * incomeAmount,
      numIncomeTransactions: sign,
      incomeCategoryTotals: { [tx.category]: sign * incomeAmount },
    };
  } else if (tx.type === 'Transfer') {
    addDelta(source, -sign * amount);
    addDelta(destination, sign * amount);
    analytics = {
      numTransferTransactions: sign,
      transferCategoryTotals: { [tx.category]: sign * amount },
    };
  }
  if (splitwiseAmount !== 0) addDelta(splitwise, sign * splitwiseAmount);

  return { balanceDeltas, analytics, ...getAnalyticsIds(tx.date) };
};

/**
 * The transaction that brings an account's balance to the actual one.
 * difference = actual balance - balance in the app. For a joint account the
 * user's share is copied on, like any other Income/Expense in that account.
 */
export const buildAdjustmentTransaction = (
  account,
  difference,
  now = new Date()
) => {
  const isIncome = difference > 0;
  const tx = {
    type: isIncome ? 'Income' : 'Expense',
    amount: Math.abs(difference),
    category: isIncome ? 'Income Adjustment' : 'Expense Adjustment',
    source: isIncome ? null : account.name,
    destination: isIncome ? account.name : null,
    notes: `Balance adjustment for ${account.name}.`,
    splitAmount: 0,
    date: now,
    involvedAccounts: [account.name],
  };
  if (isJointAccount(account)) tx.myShare = account.myShare;
  return tx;
};

// --- Joint accounts ---
// A joint account (account.myShare < 1) holds its real balance. Expenses and
// income inside it count `amount * myShare` for the user. Money moving between
// it and someone's own money (a "funding" Transfer) records what is owed on
// Splitwise the same day; nothing else in the account touches Splitwise.

/** Name the form uses for the partner as a Transfer side; stored as null. */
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
 * @param {import('./types.js').Analytics & {id: string}} summary  id YYYY-MM
 * @param {Date} [now]
 */
export const monthStats = (summary, now = new Date()) => {
  const [year, month] = summary.id.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const { monthId, dayId } = getAnalyticsIds(now);
  let days = daysInMonth;
  if (summary.id === monthId) days = Number(dayId.slice(8));
  else if (summary.id > monthId) days = 0;

  const spent = summary.totalExpense || 0;
  const count = summary.numExpenseTransactions || 0;
  const entries = Object.entries(summary.expenseCategoryTotals || {});
  const isAdjustment = ([name]) => name.includes('Adjustment');
  const categories = entries
    .filter((entry) => !isAdjustment(entry) && entry[1] !== 0)
    .map(([name, amount]) => ({ name, amount }))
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

/** History filters with nothing selected. */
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
  const name =
    tx.type === 'Expense'
      ? tx.source
      : tx.type === 'Income'
        ? tx.destination
        : null;
  const account = accounts.find((a) => a.name === name);
  return isJointAccount(account) ? account.myShare : undefined;
};

/**
 * What a Transfer adds to the Splitwise balance (positive: partner owes the
 * user), in the unit of `tx.amount`, unrounded: callers round to their unit.
 * Sides are account names; null or PARTNER is the partner's own money.
 *   You -> Joint:     + amount * (1 - myShare)   partner owes you their part
 *   Partner -> Joint: - amount * myShare         you owe partner your part
 *   Joint -> You:     - amount * (1 - myShare)   you took partner's part
 *   Joint -> Partner: + amount * myShare         partner took your part
 * Anything else, including joint -> joint, is 0.
 */
export const computeSplitwiseAmount = (tx, accounts) => {
  if (tx.type !== 'Transfer') return 0;
  const amount = tx.amount || 0;
  const side = (name) =>
    name == null || name === PARTNER
      ? { partner: true }
      : { account: accounts.find((a) => a.name === name) };
  const from = side(tx.source);
  const to = side(tx.destination);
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
