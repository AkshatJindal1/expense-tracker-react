// Reads bank alert emails (users/{uid}/pending, queued by the importEmail
// function) into suggested transactions. Pure: no Firestore or React.
//
// Two steps, tested separately against tests/fixtures/emails:
//   parseAlert(email)          -> what the email says (amount, card/account
//                                 ending, merchant, time), per bank pattern
//   suggestTransaction(alert)  -> form fields for the add page (type,
//                                 accounts, category), using the user's
//                                 accounts (`last4`) and categories
// Emails no pattern recognises come back as { kind: 'unrecognised' } so the
// user can still add them by hand.

// India has no daylight saving: IST is always UTC+05:30.
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MONTHS = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];

/** An instant from an IST wall-clock time. */
const istDate = (year, month, day, h = 0, m = 0, s = 0) =>
  new Date(Date.UTC(year, month - 1, day, h, m, s) - IST_OFFSET_MS);

const fullYear = (y) => (y < 100 ? 2000 + y : y);
const monthNumber = (name) =>
  MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

/**
 * An IST date in the formats banks use: 05-09-2026, 24-07-26, 10/12/26,
 * 05-Dec-2026, 14 Dec, 2026, Dec 11, 2026. Day first for numeric dates.
 * @returns {{ year: number, month: number, day: number } | null}
 */
export const parseDay = (text) => {
  let match = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2}|\d{4})$/.exec(text);
  if (match) {
    return {
      day: Number(match[1]),
      month: Number(match[2]),
      year: fullYear(Number(match[3])),
    };
  }
  match = /^(\d{1,2})[- ]([A-Za-z]{3,9}),?[- ](\d{2}|\d{4})$/.exec(text);
  if (match && monthNumber(match[2]) > 0) {
    return {
      day: Number(match[1]),
      month: monthNumber(match[2]),
      year: fullYear(Number(match[3])),
    };
  }
  match = /^([A-Za-z]{3,9}) (\d{1,2}),? (\d{4})$/.exec(text);
  if (match && monthNumber(match[1]) > 0) {
    return {
      day: Number(match[2]),
      month: monthNumber(match[1]),
      year: Number(match[3]),
    };
  }
  return null;
};

/** IST day (and optional hh:mm:ss) to an instant, or null. */
const toInstant = (dayText, timeText) => {
  const day = parseDay(dayText.trim());
  if (!day) return null;
  const [h, m, s] = (timeText || '0:0:0').split(':').map(Number);
  return istDate(day.year, day.month, day.day, h, m, s || 0);
};

/** "1,23,456.78" -> 123456.78 */
const parseAmount = (text) => Number(text.replace(/,/g, ''));

const clean = (text) =>
  text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.\s]+$/, '');

/**
 * Bank patterns, tried in order on the email with all whitespace collapsed
 * to single spaces (banks wrap lines anywhere). Each returns the alert's
 * fields or null. `instrument` is 'card' or 'account'; `direction` is
 * 'debit' (money out of it) or 'credit' (money into it).
 */
/**
 * The other party in a payment reference like UPI/P2A/123/NAME or
 * IMPS/P2A/123/NAME/BANK: its fourth part. Anything else as it is.
 */
const partyOf = (reference) => {
  const parts = reference.split('/');
  return /^(UPI|IMPS|NEFT|RTGS)$/i.test(parts[0]) && parts[3]
    ? clean(parts[3])
    : reference;
};

/**
 * The bank's transaction id in a payment reference: the UPI/IMPS reference
 * number or NEFT UTR, e.g. 612345678901 in IMPS/P2A/612345678901/NAME.
 * Null when there is none.
 */
export const txnIdOf = (reference) =>
  String(reference || '')
    .split('/')
    .find((part) => /^[A-Z0-9]{8,}$/i.test(part) && /\d/.test(part)) ?? null;

const PATTERNS = [
  // Axis credit card, subject "INR 1234 spent on credit card no. XX5555".
  {
    bank: 'Axis',
    match: ({ subject, flat }) => {
      const head =
        /^(\w{3}) ([\d,.]+) spent on credit card no\. XX(\d{4})/.exec(subject);
      if (!head) return null;
      const merchant = /Merchant Name: (.+?) Axis Bank Credit Card No\./.exec(
        flat
      );
      const when = /Date & Time: (\S+), (\d{2}:\d{2}:\d{2}) IST/.exec(flat);
      return {
        instrument: 'card',
        direction: 'debit',
        currency: head[1],
        amount: parseAmount(head[2]),
        last4: head[3],
        merchant: merchant ? clean(merchant[1]) : null,
        date: when ? toInstant(when[1], when[2]) : null,
      };
    },
  },
  // Axis credit card, newer one-paragraph layout.
  {
    bank: 'Axis',
    match: ({ flat }) => {
      const m =
        /Transaction amount \(\w{3}\): (\w{3}) ([\d,.]+) Merchant name: (.+?) Axis Bank Credit Card No\.: XX(\d{4}) Date and time: (\S+) (\d{2}:\d{2}:\d{2}) IST/.exec(
          flat
        );
      if (!m) return null;
      return {
        instrument: 'card',
        direction: 'debit',
        currency: m[1],
        amount: parseAmount(m[2]),
        merchant: clean(m[3]),
        last4: m[4],
        date: toInstant(m[5], m[6]),
      };
    },
  },
  // Axis account debit/credit ("Burgundy" and "Dear Customer" layouts).
  {
    bank: 'Axis',
    match: ({ flat }) => {
      const m =
        /A\/c no\. XX(\d{4}) has been (debited|credited) with (\w{3}) ([\d,.]+) on (\S+) (?:at )?(\d{2}:\d{2}:\d{2}) IST by (.+?)\. (?:To check|Please|For details)/.exec(
          flat
        );
      if (!m) return null;
      const by = clean(m[7]);
      const cardPayment = /^CreditCard Payment XX ?(\d{4})$/i.exec(by);
      return {
        instrument: 'account',
        direction: m[2] === 'debited' ? 'debit' : 'credit',
        last4: m[1],
        currency: m[3],
        amount: parseAmount(m[4]),
        date: toInstant(m[5], m[6]),
        merchant: cardPayment ? null : by,
        reference: cardPayment ? null : by,
        txnId: cardPayment ? null : txnIdOf(by),
        cardPaymentTo: cardPayment ? cardPayment[1] : null,
      };
    },
  },
  // Axis account, "summary of your transaction" layout (subjects "INR 100.00
  // was debited from your A/c no. XX3333." / "... was credited to your A/c.").
  {
    bank: 'Axis',
    match: ({ flat }) => {
      const m =
        /Amount (Debited|Credited): (\w{3}) ([\d,.]+) Account Number: XX(\d{4}) Date & Time: (\S+), (\d{2}:\d{2}:\d{2}) IST Transaction Info: (.+?) (?:If this|Feel free|Call us|Always open|Regards)/.exec(
          flat
        );
      if (!m) return null;
      const info = clean(m[7]);
      return {
        instrument: 'account',
        direction: m[1] === 'Debited' ? 'debit' : 'credit',
        currency: m[2],
        amount: parseAmount(m[3]),
        last4: m[4],
        date: toInstant(m[5], m[6]),
        merchant: partyOf(info),
        reference: info,
        txnId: txnIdOf(info),
      };
    },
  },
  // Axis "Credit notification".
  {
    bank: 'Axis',
    match: ({ flat }) => {
      const m =
        /(\w{3}) ([\d,.]+) has been credited to A\/c no\. XX(\d{4}) on (\S+) at (\d{2}:\d{2}:\d{2}) IST\. Reference no\. - (\S+)/.exec(
          flat
        );
      if (!m) return null;
      return {
        instrument: 'account',
        direction: 'credit',
        currency: m[1],
        amount: parseAmount(m[2]),
        last4: m[3],
        date: toInstant(m[4], m[5]),
        merchant: m[6],
        reference: m[6],
        txnId: m[6],
      };
    },
  },
  // HDFC savings account ("Account update for your HDFC Bank A/c").
  {
    bank: 'HDFC',
    match: ({ flat }) => {
      const m =
        /Rs\.? ?([\d,.]+) has been (debited|credited) (?:from|to) HDFC Bank Account Number X*(\d{4}) (?:towards|from|by) (.+?) on (\d{1,2}-[A-Za-z]{3}-\d{4})/.exec(
          flat
        );
      if (!m) return null;
      const umrn = / with UMRN (\S+)$/.exec(m[4]);
      const party = umrn ? m[4].slice(0, umrn.index) : m[4];
      return {
        instrument: 'account',
        direction: m[2] === 'debited' ? 'debit' : 'credit',
        currency: 'INR',
        amount: parseAmount(m[1]),
        last4: m[3],
        merchant: clean(party.split('/')[0]),
        reference: umrn ? umrn[1] : clean(party),
        // A mandate's UMRN repeats every month: not a transaction id.
        txnId: umrn ? null : txnIdOf(clean(party)),
        date: toInstant(m[5]),
        dateOnly: true,
      };
    },
  },
  // HDFC savings account UPI payment ("You have done a UPI txn").
  {
    bank: 'HDFC',
    match: ({ flat }) => {
      const m =
        /Rs\.? ?([\d,.]+) is debited from your account ending (\d{4}) towards VPA (\S+)(?: \((.+?)\))? on (\d{1,2}-\d{1,2}-\d{2,4})\. UPI transaction reference no\.: ?(\w+)/.exec(
          flat
        );
      if (!m) return null;
      return {
        instrument: 'account',
        direction: 'debit',
        currency: 'INR',
        amount: parseAmount(m[1]),
        last4: m[2],
        merchant: clean(m[4] || m[3]),
        reference: `UPI/${m[6]}/${clean(m[4] || m[3])}`,
        txnId: m[6],
        date: toInstant(m[5]),
        dateOnly: true,
      };
    },
  },
  // HDFC savings account UPI credit ("Account update for your HDFC Bank A/c").
  {
    bank: 'HDFC',
    match: ({ flat }) => {
      const m =
        /Rs\.? ?([\d,.]+) has been successfully credited to your HDFC Bank account ending in (\d{4})\. Transaction Details: a\. Date: (\S+) b\. Sender: (.+?)(?: \(VPA: [^)]*\))? c\. UPI Reference No\.: ?(\w+)/.exec(
          flat
        );
      if (!m) return null;
      return {
        instrument: 'account',
        direction: 'credit',
        currency: 'INR',
        amount: parseAmount(m[1]),
        last4: m[2],
        merchant: clean(m[4]),
        reference: `UPI/${m[5]}/${clean(m[4])}`,
        txnId: m[5],
        date: toInstant(m[3]),
        dateOnly: true,
      };
    },
  },
  // HDFC credit card.
  {
    bank: 'HDFC',
    match: ({ flat }) => {
      const m =
        /Rs\.? ?([\d,.]+) has been debited from your HDFC Bank Credit Card ending (\d{4}) towards (.+?) on (\d{1,2} [A-Za-z]{3}, \d{4}) at (\d{2}:\d{2}:\d{2})/.exec(
          flat
        );
      if (!m) return null;
      return {
        instrument: 'card',
        direction: 'debit',
        currency: 'INR',
        amount: parseAmount(m[1]),
        last4: m[2],
        merchant: clean(m[3]),
        date: toInstant(m[4], m[5]),
      };
    },
  },
  // HSBC credit card.
  {
    bank: 'HSBC',
    match: ({ flat }) => {
      const m =
        /HSBC Credit Card xx(\d{4}) was used for a transaction of (\w{3}) ([\d,.]+) at (.+?) on (\d{2}\/\d{2}\/\d{2,4})\./i.exec(
          flat
        );
      if (!m) return null;
      return {
        instrument: 'card',
        direction: 'debit',
        last4: m[1],
        currency: m[2],
        amount: parseAmount(m[3]),
        merchant: clean(m[4]),
        date: toInstant(m[5]),
        dateOnly: true,
      };
    },
  },
  // ICICI credit card spend.
  {
    bank: 'ICICI',
    match: ({ flat }) => {
      const m =
        /ICICI Bank Credit Card XX(\d{4}) has been used for a transaction of (\w{3}) ([\d,.]+) on ([A-Za-z]{3,9} \d{1,2}, \d{4}) at (\d{2}:\d{2}:\d{2})\. Info: (.+?)\. The Available/.exec(
          flat
        );
      if (!m) return null;
      return {
        instrument: 'card',
        direction: 'debit',
        last4: m[1],
        currency: m[2],
        amount: parseAmount(m[3]),
        date: toInstant(m[4], m[5]),
        merchant: clean(m[6]),
      };
    },
  },
  // ICICI credit card reversal (refund).
  {
    bank: 'ICICI',
    match: ({ flat }) => {
      const m =
        /reversal of (\w{3}) ([\d,.]+) has been done on your ICICI Bank Credit Card XX(\d{4}) on ([A-Za-z]{3,9} \d{1,2}, \d{4})/.exec(
          flat
        );
      if (!m) return null;
      return {
        instrument: 'card',
        direction: 'credit',
        refund: true,
        currency: m[1],
        amount: parseAmount(m[2]),
        last4: m[3],
        date: toInstant(m[4]),
        dateOnly: true,
      };
    },
  },
  // ICICI credit card bill payment received.
  {
    bank: 'ICICI',
    match: ({ flat }) => {
      const m =
        /received payment of (\w{3}) ([\d,.]+) on your ICICI Bank Credit Card account [\dX ]*?(\d{4}) on (\d{1,2}-[A-Za-z]{3}-\d{4})/.exec(
          flat
        );
      if (!m) return null;
      return {
        instrument: 'card',
        direction: 'credit',
        cardBillPayment: true,
        currency: m[1],
        amount: parseAmount(m[2]),
        last4: m[3],
        date: toInstant(m[4]),
        dateOnly: true,
      };
    },
  },
];

// Emails from bank alert addresses that are not transactions.
const NOT_TRANSACTIONS = [
  /successfully updated your (?:email|mobile|address)/i,
  /\bOTP\b.*\b(?:valid|do not share)/i,
  /statement (?:for|of) your .* is (?:ready|generated)/i,
];

/**
 * What an alert email says.
 * @param {{ from: string, subject: string, text: string }} email
 * @returns {{ kind: 'transaction', bank: string, instrument: 'card'|'account',
 *   direction: 'debit'|'credit', currency: string, amount: number,
 *   last4: string, merchant: string|null, reference: string|null,
 *   txnId: string|null (the bank's transaction id, when the alert has one),
 *   date: Date|null, dateOnly?: boolean, refund?: boolean,
 *   cardBillPayment?: boolean, cardPaymentTo?: string|null }
 *   | { kind: 'ignored' } | { kind: 'unrecognised' }}
 */
export const parseAlert = ({ subject = '', text = '' }) => {
  const flat = text.replace(/\s+/g, ' ');
  for (const pattern of PATTERNS) {
    const fields = pattern.match({ subject: subject.trim(), flat });
    if (fields) {
      return {
        kind: 'transaction',
        bank: pattern.bank,
        merchant: null,
        reference: null,
        txnId: null,
        ...fields,
      };
    }
  }
  if (NOT_TRANSACTIONS.some((re) => re.test(flat))) return { kind: 'ignored' };
  return { kind: 'unrecognised' };
};

/**
 * True when a payment reference names the user, e.g. IMPS/P2A/123/TESTUSER
 * for "Test User": a transfer between their own accounts. Banks cut the
 * name to a few letters, so a prefix of 5+ letters counts.
 */
export const isOwnName = (reference, ownerName) => {
  const owner = String(ownerName || '')
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
  if (!reference || owner.length < 5) return false;
  return String(reference)
    .split('/')
    .map((part) => part.toUpperCase().replace(/[^A-Z]/g, ''))
    .some(
      (part) =>
        part.length >= 5 && (owner.startsWith(part) || part.startsWith(owner))
    );
};

/** The one open account with this ending (cards first for card alerts), or null. */
export const findAccountByLast4 = (accounts, last4, instrument) => {
  if (!last4) return null;
  const matches = accounts.filter(
    (a) => !a.closed && (a.last4 || []).includes(last4)
  );
  if (matches.length <= 1) return matches[0] || null;
  const preferred = matches.filter((a) =>
    instrument === 'card' ? a.type === 'Credit Card' : a.type !== 'Credit Card'
  );
  return preferred.length === 1 ? preferred[0] : null;
};

/** A visible category of `type` whose name matches, or null. */
const findCategory = (categories, type, nameRe) =>
  categories.find(
    (c) =>
      c.transactionType === type &&
      !c.hidden &&
      !c.adjustment &&
      nameRe.test(c.name)
  ) || null;

/**
 * Form fields for an alert: type, amount (rupees; null for a foreign-currency
 * spend, whose rupee amount the bank posts later), date, sourceId,
 * destinationId, categoryId, notes. Missing pieces are null for the user to
 * fill in. `foreign` is set for non-INR amounts; `selfTransfer` when money
 * moved between the user's own accounts. When the rules give no category,
 * the one the user last chose for this merchant and type
 * (`merchantCategories`, see merchantKey) is used and `categoryRemembered`
 * is set.
 * @param {ReturnType<typeof parseAlert>} alert  a 'transaction' alert
 * @param {{ accounts: object[], categories: object[], ownerName?: string,
 *   emailDate: Date, merchantCategories?: Record<string, string> }} context
 */
export const suggestTransaction = (alert, context) => {
  const suggestion = suggestByRules(alert, context);
  if (suggestion.categoryId) return suggestion;
  const categoryId = rememberedCategory(
    context.merchantCategories,
    suggestion.type,
    alert.merchant,
    context.categories
  );
  return categoryId
    ? { ...suggestion, categoryId, categoryRemembered: true }
    : suggestion;
};

/** Suggestion from the alert's own content and the user's account endings. */
const suggestByRules = (alert, context) => {
  const { accounts, categories, ownerName, emailDate } = context;
  const account = findAccountByLast4(
    accounts,
    alert.last4,
    alert.instrument
  )?.id;
  const isInr = alert.currency === 'INR';
  const base = {
    amount: isInr ? alert.amount : null,
    foreign: isInr ? null : { currency: alert.currency, amount: alert.amount },
    date: suggestedDate(alert, emailDate),
    notes: alert.merchant || '',
    selfTransfer: false,
  };

  // Paying a card bill from a bank account: both sides are the user's.
  if (alert.cardPaymentTo) {
    const card = findAccountByLast4(accounts, alert.cardPaymentTo, 'card');
    return {
      ...base,
      type: 'Transfer',
      sourceId: account || null,
      destinationId: card?.id || null,
      categoryId:
        findCategory(categories, 'Transfer', /card|bill/i)?.id || null,
      notes: `Credit card payment XX${alert.cardPaymentTo}`,
    };
  }
  // The card side of a bill payment; the bank side comes in its own email.
  if (alert.cardBillPayment) {
    return {
      ...base,
      type: 'Transfer',
      sourceId: null,
      destinationId: account || null,
      categoryId:
        findCategory(categories, 'Transfer', /card|bill/i)?.id || null,
      notes: 'Credit card payment received',
    };
  }
  if (isOwnName(alert.reference, ownerName)) {
    const out = alert.direction === 'debit';
    return {
      ...base,
      type: 'Transfer',
      selfTransfer: true,
      sourceId: out ? account || null : null,
      destinationId: out ? null : account || null,
      categoryId:
        findCategory(categories, 'Transfer', /self|own|transfer/i)?.id || null,
      notes: alert.reference || '',
    };
  }
  if (alert.direction === 'credit') {
    return {
      ...base,
      type: 'Income',
      sourceId: null,
      destinationId: account || null,
      categoryId: alert.refund
        ? findCategory(categories, 'Income', /refund|reversal|cashback/i)?.id ||
          null
        : null,
      notes: alert.refund ? 'Refund' : base.notes,
    };
  }
  return {
    ...base,
    type: 'Expense',
    sourceId: account || null,
    destinationId: null,
    categoryId: null,
  };
};

/**
 * The transaction time: the alert's own time; for a date-only alert the
 * email's time when it was sent that IST day, else noon IST that day.
 */
const suggestedDate = (alert, emailDate) => {
  if (!alert.date) return emailDate;
  if (!alert.dateOnly) return alert.date;
  const dayStart = alert.date.getTime();
  const sent = emailDate?.getTime();
  if (sent >= dayStart && sent < dayStart + 24 * 60 * 60 * 1000) {
    return emailDate;
  }
  return new Date(dayStart + 12 * 60 * 60 * 1000);
};

const DUPLICATE_WINDOW_MS = 15 * 60 * 1000;

const whenOf = (item) => (item.alert.date || item.date)?.getTime() ?? 0;

/**
 * Emails that are copies of the same transaction: the same bank transaction
 * id (e.g. an alert and a forwarded copy of it, or a bank sending it twice).
 * Returns Map of the first email's id → ids of its later copies.
 * @param {{ id: string, alert: ReturnType<typeof parseAlert>, date: Date }[]} items
 * @returns {Map<string, string[]>}
 */
export const groupCopies = (items) => {
  const byTxnId = new Map();
  for (const item of items) {
    if (item.alert.kind !== 'transaction' || !item.alert.txnId) continue;
    const key = item.alert.txnId;
    byTxnId.set(key, [...(byTxnId.get(key) || []), item]);
  }
  const copies = new Map();
  for (const group of byTxnId.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => whenOf(a) - whenOf(b));
    copies.set(
      group[0].id,
      group.slice(1).map((i) => i.id)
    );
  }
  return copies;
};

/**
 * Emails that may be the same transaction as another one, when that can't
 * be told by transaction id: same card/account ending, currency and amount
 * within 15 minutes (banks sometimes send an alert twice; it may also be a
 * real repeat charge, so the user decides). Alerts that both carry a
 * transaction id are never flagged: the id tells them apart (see
 * groupCopies for the same id).
 * Returns Map of email id → id of the email it looks like.
 * @param {{ id: string, alert: ReturnType<typeof parseAlert>, date: Date }[]} items
 * @returns {Map<string, string>}
 */
export const possibleDuplicates = (items) => {
  const found = new Map();
  const txs = items.filter((i) => i.alert.kind === 'transaction');
  txs.forEach((a, i) => {
    for (const b of txs.slice(i + 1)) {
      if (a.alert.txnId && b.alert.txnId) continue;
      if (
        a.alert.last4 === b.alert.last4 &&
        a.alert.currency === b.alert.currency &&
        a.alert.amount === b.alert.amount &&
        Math.abs(whenOf(a) - whenOf(b)) <= DUPLICATE_WINDOW_MS
      ) {
        if (!found.has(a.id)) found.set(a.id, b.id);
        if (!found.has(b.id)) found.set(b.id, a.id);
      }
    }
  });
  return found;
};

// Trailing words banks add or cut short: "SWIGGY INSTAMART PRIVA",
// "Swiggy Instamart Pvt Ltd" and "SWIGGY INSTAMART P" are one merchant.
const COMPANY_SUFFIXES = new Set([
  'P',
  'PV',
  'PVT',
  'PR',
  'PRI',
  'PRIV',
  'PRIVA',
  'PRIVAT',
  'PRIVATE',
  'L',
  'LT',
  'LTD',
  'LI',
  'LIM',
  'LIMI',
  'LIMIT',
  'LIMITE',
  'LIMITED',
  'CO',
  'COM',
  'INC',
  'LLP',
  'IN',
  'IND',
  'INDI',
  'INDIA',
]);

/**
 * A merchant name reduced to what stays the same across alerts: upper case,
 * words only (anything with a digit, like a reference number, dropped),
 * without a leading WWW or trailing company suffixes. Null when nothing is
 * left.
 */
export const merchantKey = (merchant) => {
  const words = String(merchant || '')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((w) => w && !/\d/.test(w));
  if (words[0] === 'WWW') words.shift();
  while (words.length > 1 && COMPANY_SUFFIXES.has(words.at(-1))) words.pop();
  return words.length ? words.join(' ') : null;
};

/** Where a choice is kept in the merchantCategories map. */
export const merchantCategoryField = (type, merchant) => {
  const key = merchantKey(merchant);
  return key ? `${type}|${key}` : null;
};

/**
 * The category last chosen for this merchant and type, if it is still a
 * visible category of that type.
 */
export const rememberedCategory = (map, type, merchant, categories) => {
  const field = merchantCategoryField(type, merchant);
  const id = field && map ? map[field] : null;
  const category = id && categories.find((c) => c.id === id);
  return category &&
    category.transactionType === type &&
    !category.hidden &&
    !category.adjustment
    ? id
    : null;
};
