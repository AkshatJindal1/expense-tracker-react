// JSDoc shapes of the app's data, for editors and readers. No runtime code.
//
// Two forms exist for money documents: "stored" (Firestore: whole paise in
// *Paise fields) and the rupee form the UI gets from the read converters in
// money.js. Only src/lib/transactionStore.js writes the stored form.

/**
 * @typedef {'Expense' | 'Income' | 'Transfer'} TransactionType
 */

/**
 * A transaction as screens see it (rupees).
 * @typedef {object} Transaction
 * @property {string} id
 * @property {TransactionType} type
 * @property {number} amount  rupees; the full amount, also for joint accounts
 * @property {number} [splitAmount]  rupees put on Splitwise (Expense only)
 * @property {number} [splitwiseAmount]  rupees moved on Splitwise by a
 *   joint-account funding Transfer: + partner owes you, - you owe partner
 * @property {string} category
 * @property {string | null} source  account name; null for Income, or the
 *   partner on a joint-account Transfer
 * @property {string | null} destination  account name; null for Expense, or
 *   the partner on a joint-account Transfer
 * @property {string | null} [sourceId]  account id used for balances
 * @property {string | null} [destinationId]
 * @property {number} [myShare]  the user's share (0-1) when the account is
 *   joint; analytics count amount * myShare
 * @property {string[]} involvedAccounts  names, for the account filter
 * @property {Date | import('firebase/firestore').Timestamp} date
 * @property {string} [notes]
 * @property {boolean} [archived]  a read-only monthly summary of older
 *   transactions (src/lib/archive.js); dated the 1st of its month
 * @property {number} [archivedCount]  how many transactions it stands for
 */

/**
 * The stored form of a transaction in users/{uid}/transactions.
 * @typedef {Omit<Transaction, 'id' | 'amount' | 'splitAmount' | 'splitwiseAmount'> & {
 *   amountPaise: number,
 *   splitAmountPaise: number,
 *   splitwiseAmountPaise?: number,
 * }} StoredTransaction
 */

/**
 * An account as screens see it (rupees).
 * @typedef {object} Account
 * @property {string} id
 * @property {string} name
 * @property {'Bank' | 'Credit Card' | 'Wallet' | 'Splitwise'} type
 * @property {number} balance  rupees; the real balance, also for joint accounts
 * @property {number} [myShare]  set (below 1) only on joint accounts
 * @property {boolean} [closed]  hidden from pickers, home and net worth;
 *   kept so old transactions still name it. Only at a zero balance.
 */

/**
 * A monthly or daily analytics document (analytics/{uid}/monthlyPaise|dailyPaise),
 * as screens see it (rupees). Counters are plain counts.
 * @typedef {object} Analytics
 * @property {number} [totalExpense]
 * @property {number} [totalIncome]
 * @property {number} [numExpenseTransactions]
 * @property {number} [numIncomeTransactions]
 * @property {number} [numTransferTransactions]
 * @property {Record<string, number>} [expenseCategoryTotals]
 * @property {Record<string, number>} [incomeCategoryTotals]
 * @property {Record<string, number>} [transferCategoryTotals]
 */

export {};
