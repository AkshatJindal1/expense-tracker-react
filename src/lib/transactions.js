// Pure business logic for transactions: no Firestore or React imports, so it
// can be unit tested directly. The Firestore layer lives in transactionStore.js.

export const TRANSACTION_TYPES = ['Expense', 'Income', 'Transfer'];

/** Accepts a JS Date or a Firestore Timestamp and returns a JS Date. */
export const toJsDate = (date) =>
  date && typeof date.toDate === 'function' ? date.toDate() : date;

/** Analytics document ids for a date, in local time: YYYY-MM and YYYY-MM-DD. */
export const getAnalyticsIds = (date) => {
  const d = toJsDate(date);
  const monthId = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const dayId = `${monthId}-${String(d.getDate()).padStart(2, '0')}`;
  return { monthId, dayId };
};

/** Account names a transaction touches; used to filter transactions by account. */
export const computeInvolvedAccounts = (tx) => {
  const involved = [];
  if (tx.type === 'Expense' && tx.source) involved.push(tx.source);
  if (tx.type === 'Income' && tx.destination) involved.push(tx.destination);
  if (tx.type === 'Transfer') {
    if (tx.source) involved.push(tx.source);
    if (tx.destination) involved.push(tx.destination);
  }
  const touchesSplitwise =
    (tx.splitAmount || 0) > 0 || (tx.splitwiseAmount || 0) !== 0;
  if (touchesSplitwise && !involved.includes('Splitwise')) {
    involved.push('Splitwise');
  }
  return involved;
};

/**
 * Works out how a transaction changes account balances and analytics.
 * sign = 1 applies the transaction, sign = -1 reverts it.
 * Accounts are matched by name; the Splitwise account by type.
 *
 * Balances always move by the full amount. Analytics count only the user's
 * part: minus any Splitwise split, times `tx.myShare` for joint accounts.
 * `tx.splitwiseAmount` (joint-account funding) moves the Splitwise balance.
 *
 * Returns plain numbers:
 *   balanceDeltas: [{ accountId, delta }]
 *   analytics: fields to add to both the monthly and the daily analytics doc
 *   monthId, dayId: which analytics docs to change
 */
export const computeTransactionEffects = (tx, sign, accounts) => {
  const amount = tx.amount || 0;
  const splitAmount = tx.splitAmount || 0;
  const splitwiseAmount = tx.splitwiseAmount || 0;
  const share = tx.myShare ?? 1;
  const source = accounts.find((a) => a.name === tx.source);
  const destination = accounts.find((a) => a.name === tx.destination);
  const splitwise = accounts.find((a) => a.type === 'Splitwise');
  const balanceDeltas = [];
  const addDelta = (account, delta) => {
    if (account) balanceDeltas.push({ accountId: account.id, delta });
  };

  let analytics = null;
  if (tx.type === 'Expense') {
    const expenseAmount = roundMoney((amount - splitAmount) * share);
    addDelta(source, -sign * amount);
    if (splitAmount > 0) addDelta(splitwise, sign * splitAmount);
    analytics = {
      totalExpense: sign * expenseAmount,
      numExpenseTransactions: sign,
      expenseCategoryTotals: { [tx.category]: sign * expenseAmount },
    };
  } else if (tx.type === 'Income') {
    const incomeAmount = roundMoney(amount * share);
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
 * user). A Transfer side that is null or PARTNER is the partner's own money.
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
  return roundMoney(result) || 0; // avoid -0
};

/** Rounds to paise so shares like 1/3 don't leave long fractions. */
export const roundMoney = (value) => Math.round(value * 100) / 100;
