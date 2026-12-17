// JSDoc shapes of the app's data, for editors and readers. No runtime code.
//
// Two forms exist for money documents: "stored" (Firestore: whole paise in
// *Paise fields) and the rupee form the UI gets from the read converters in
// money.js. Only src/lib/transactionStore.js writes the stored form.

/**
 * @typedef {'Expense' | 'Income' | 'Transfer'} TransactionType
 */

/**
 * A transaction as screens see it (rupees). Only ids are stored; screens
 * add display names with joinTransaction (`category`, `source`,
 * `destination`).
 * @typedef {object} Transaction
 * @property {string} id
 * @property {TransactionType} type
 * @property {number} amount  rupees; the full amount, also for joint accounts
 * @property {number} [splitAmount]  rupees put on Splitwise (Expense only)
 * @property {number} [splitwiseAmount]  rupees moved on Splitwise by a
 *   joint-account funding Transfer: + partner owes you, - you owe partner
 * @property {string} categoryId
 * @property {string | null} sourceId  account id; null for Income, or the
 *   partner on a joint-account Transfer
 * @property {string | null} destinationId  account id; null for Expense, or
 *   the partner on a joint-account Transfer
 * @property {number} [myShare]  the user's share (0-1) when the account is
 *   joint; analytics count amount * myShare
 * @property {string[]} involvedAccountIds  account ids, for the account filter
 * @property {Date | import('firebase/firestore').Timestamp} date
 * @property {string} [notes]
 * @property {string} [txnRef]  the bank's transaction id (UPI/IMPS reference,
 *   NEFT UTR) when added from an alert email; tells similar alerts apart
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
 * A category in users/{uid}/categories. Never deleted, only hidden.
 * @typedef {object} Category
 * @property {string} id
 * @property {string} name
 * @property {TransactionType} transactionType  fixed once created
 * @property {boolean} [hidden]  not offered in pickers or listed
 * @property {boolean} [adjustment]  one of the two (hidden) balance
 *   adjustment categories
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
 * @property {string[]} [last4]  account/card number endings as bank alert
 *   emails show them, for matching imported emails
 */

/**
 * An imported email waiting for review, in users/{uid}/pending. Created only
 * by the importEmail function (functions/src/importEmail.js).
 * @typedef {object} PendingEmail
 * @property {string} id  gmail_<messageId> (Splitwise items, splitwise_<expenseId>,
 *   have other fields: see functions/src/splitwiseSync.js)
 * @property {'gmail' | 'splitwise'} source
 * @property {string} sender  the Gmail account it came through
 * @property {string} messageId
 * @property {string} from
 * @property {string} subject
 * @property {string} [text]  plain text of the email; deleted once added or
 *   dismissed. Docs older than 30 days are deleted (functions/src/prunePending.js).
 * @property {import('firebase/firestore').Timestamp} date  when it was sent
 * @property {import('firebase/firestore').Timestamp} receivedAt
 * @property {'new' | 'added' | 'dismissed'} status
 * @property {string} [transactionId]  set when added
 */

/**
 * A monthly or daily analytics document (analytics/{uid}/monthlyPaise|dailyPaise),
 * as screens see it (rupees). Counters are plain counts. Category maps are
 * keyed by category id.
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
