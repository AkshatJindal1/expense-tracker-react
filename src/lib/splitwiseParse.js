// Turns Splitwise items queued by the syncSplitwise function
// (users/{uid}/pending/splitwise_<expenseId>, see functions/src/
// splitwiseSync.js) into suggested transactions. Pure: no Firestore or React.
//
// How a Splitwise expense maps onto this app's model, where the Splitwise
// account's balance is what others owe you:
//   others paid   Expense of your share, paid from the Splitwise account
//   you paid      Expense of what you paid from your own account, with the
//                 others' part as the split (credits Splitwise). Usually your
//                 bank or card alert for the same amount is in the Inbox or
//                 already added, so the split goes onto that instead.
//   settle up     Transfer between your own account and Splitwise
import { rememberedCategory } from './emailParse.js';

const round2 = (n) => Math.round(n * 100) / 100;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 'othersPaid' | 'youPaid' | 'payment' for a Splitwise item. */
export const splitwiseRole = (item) => {
  if (item.payment) return 'payment';
  return item.myPaid > 0 && item.myPaid >= item.myOwed
    ? 'youPaid'
    : 'othersPaid';
};

/**
 * Amount and split for a Splitwise item, in its own currency:
 * youPaid → what you paid, split = the others' part; othersPaid → your
 * share (less anything you paid yourself); payment → the payment.
 */
export const splitwiseAmounts = (item) => {
  switch (splitwiseRole(item)) {
    case 'youPaid':
      return {
        amount: round2(item.myPaid),
        splitAmount: round2(item.myPaid - item.myOwed),
      };
    case 'othersPaid':
      return { amount: round2(item.myOwed - item.myPaid), splitAmount: 0 };
    default:
      return { amount: round2(item.cost), splitAmount: 0 };
  }
};

// Words in a Splitwise category or description, and the names of the
// user's own categories they point to. Checked in order; first match wins.
const CATEGORY_HINTS = [
  [
    /\b(grocer|blinkit|zepto|instamart|bigbasket|dmart|supermarket|vegetable|fruit)/i,
    /grocer/i,
  ],
  [
    /\b(dining|restaurant|dinner|lunch|breakfast|brunch|food|cafe|coffee|drinks?|bar|pub|zomato|swiggy|pizza|snack|eat)/i,
    /food|dining|eat|restaurant|meal/i,
  ],
  [
    /\b(flight|hotel|airbnb|trip|train|vacation|holiday|hostel|resort|stay)/i,
    /travel|trip|vacation|holiday/i,
  ],
  [
    /\b(taxi|uber|ola|rapido|cab|auto|metro|bus|fuel|petrol|diesel|parking|toll|transport)/i,
    /transport|commute|cab|taxi|fuel|travel/i,
  ],
  [/\b(rent|maintenance|mortgage|deposit)/i, /rent|housing/i],
  [
    /\b(electric|wifi|internet|broadband|water|gas|utilit|phone|mobile|recharge|bill)/i,
    /utilit|bill|electric|internet/i,
  ],
  [
    /\b(movie|cinema|netflix|concert|game|entertainment|party|outing|tickets?)/i,
    /entertain|leisure|fun|movie|outing/i,
  ],
  [/\b(medic|pharma|doctor|hospital|health|clinic)/i, /health|medic/i],
  [/\b(gift|present)/i, /gift/i],
  [/\b(shopping|clothes|clothing|amazon|flipkart|myntra)/i, /shopping|cloth/i],
  [
    /\b(household|cleaning|furniture|supplies|appliance|maid|cook)/i,
    /household|home/i,
  ],
];

const usable = (categories, type) =>
  categories.filter(
    (c) => c.transactionType === type && !c.hidden && !c.adjustment
  );

/**
 * One of the user's categories for a Splitwise category name and
 * description: same name first, then by the words in them. Null if none.
 */
export const guessCategory = (
  { category, description },
  categories,
  type = 'Expense'
) => {
  const own = usable(categories, type);
  const name = String(category || '')
    .trim()
    .toLowerCase();
  const same = name && own.find((c) => c.name.trim().toLowerCase() === name);
  if (same) return same.id;
  for (const text of [category, description]) {
    if (!text) continue;
    for (const [words, names] of CATEGORY_HINTS) {
      if (!words.test(text)) continue;
      const found = own.find((c) => names.test(c.name));
      if (found) return found.id;
    }
  }
  return null;
};

/**
 * Form fields for a Splitwise item, like suggestTransaction gives for an
 * email: type, amount (null when not INR, with `foreign`), splitAmount,
 * sourceId, destinationId, categoryId, date, notes, plus `role`.
 * Category: the one last chosen for this description (merchant memory,
 * `categoryRemembered`), else guessed from Splitwise's category and the
 * description (`categoryGuessed`).
 */
export const suggestFromSplitwise = (
  item,
  { accounts, categories, merchantCategories }
) => {
  const role = splitwiseRole(item);
  const splitwiseId =
    accounts.find((a) => a.type === 'Splitwise' && !a.closed)?.id || null;
  const { amount, splitAmount } = splitwiseAmounts(item);
  const isInr = item.currency === 'INR';
  const base = {
    role,
    amount: isInr ? amount : null,
    foreign: isInr ? null : { currency: item.currency, amount },
    splitAmount: isInr ? splitAmount : 0,
    date: item.date,
    notes: item.description,
  };

  if (role === 'payment') {
    const transferCategory =
      usable(categories, 'Transfer').find((c) =>
        /splitwise|settle|repay/i.test(c.name)
      )?.id || null;
    const youPaid = item.myPaid > 0;
    return {
      ...base,
      type: 'Transfer',
      sourceId: youPaid ? null : splitwiseId,
      destinationId: youPaid ? splitwiseId : null,
      categoryId: transferCategory,
    };
  }

  const expense = {
    ...base,
    type: 'Expense',
    sourceId: role === 'othersPaid' ? splitwiseId : null,
    destinationId: null,
  };
  const remembered = rememberedCategory(
    merchantCategories,
    'Expense',
    item.description,
    categories
  );
  if (remembered) {
    return { ...expense, categoryId: remembered, categoryRemembered: true };
  }
  const guessed = guessCategory(item, categories);
  return guessed
    ? { ...expense, categoryId: guessed, categoryGuessed: true }
    : { ...expense, categoryId: null };
};

/**
 * Pairs "you paid" Splitwise items with an Inbox email for the same rupee
 * amount within two days, each email used once, closest in time first.
 * `items` are Inbox items with `suggestion`s; returns Map of Splitwise
 * item id → email item id.
 */
export const pairWithAlerts = (items) => {
  const emails = items.filter(
    (i) =>
      i.source !== 'splitwise' &&
      i.suggestion?.type === 'Expense' &&
      i.suggestion.amount > 0
  );
  const candidates = [];
  for (const sw of items) {
    if (sw.source !== 'splitwise' || sw.suggestion?.role !== 'youPaid') {
      continue;
    }
    for (const email of emails) {
      const gap = Math.abs(
        email.suggestion.date.getTime() - sw.suggestion.date.getTime()
      );
      if (
        email.suggestion.amount === sw.suggestion.amount &&
        gap <= 2 * DAY_MS
      ) {
        candidates.push({ sw: sw.id, email: email.id, gap });
      }
    }
  }
  candidates.sort((a, b) => a.gap - b.gap);
  const pairs = new Map();
  const used = new Set();
  for (const { sw, email } of candidates) {
    if (pairs.has(sw) || used.has(email)) continue;
    pairs.set(sw, email);
    used.add(email);
  }
  return pairs;
};
