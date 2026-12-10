// Money is stored in Firestore as whole paise, in fields named *Paise, so no
// floating-point drift builds up in running totals. The UI works in rupees.
// Converters translate at the boundary: reads give rupee fields with the
// familiar names (amount, balance, ...); writes go through transactionStore.

/** Rupees (number, may have decimals) -> whole paise. */
export const toPaise = (rupees) => Math.round((Number(rupees) || 0) * 100);

/** Whole paise -> rupees. */
export const fromPaise = (paise) => (paise || 0) / 100;

/** Stored field -> rupee field, per document kind. */
export const TRANSACTION_MONEY_FIELDS = {
  amountPaise: 'amount',
  splitAmountPaise: 'splitAmount',
  splitwiseAmountPaise: 'splitwiseAmount',
};
export const ACCOUNT_MONEY_FIELDS = { balancePaise: 'balance' };

/** Pre-paise field names. Firestore rules reject writes containing them. */
export const LEGACY_MONEY_FIELDS = [
  'amount',
  'splitAmount',
  'splitwiseAmount',
  'balance',
];

/** Analytics live here (paise); the old `monthly`/`daily` are read-only. */
export const MONTHLY_ANALYTICS = 'monthlyPaise';
export const DAILY_ANALYTICS = 'dailyPaise';

const renameToRupees = (data, fields) => {
  const result = { ...data };
  for (const [stored, rupeeName] of Object.entries(fields)) {
    if (stored in result) {
      result[rupeeName] = fromPaise(result[stored]);
      delete result[stored];
    }
  }
  return result;
};

/** Stored transaction -> rupee fields (amount, splitAmount, splitwiseAmount). */
export const transactionFromStored = (data) =>
  renameToRupees(data, TRANSACTION_MONEY_FIELDS);

/** Stored account -> rupee balance. */
export const accountFromStored = (data) =>
  renameToRupees(data, ACCOUNT_MONEY_FIELDS);

/**
 * Stored analytics -> rupees. Every number is paise except counters
 * (num*Transactions); nested category maps are converted too.
 */
export const analyticsFromStored = (data) =>
  Object.fromEntries(
    Object.entries(data).map(([key, value]) => {
      if (key.startsWith('num')) return [key, value];
      if (typeof value === 'number') return [key, fromPaise(value)];
      if (value && typeof value === 'object')
        return [key, analyticsFromStored(value)];
      return [key, value];
    })
  );

// Firestore converters for reads (`collection(...).withConverter(...)`).
// Writes never go through them: they would hide which fields are stored.
const readOnlyConverter = (fromStored) => ({
  toFirestore: () => {
    throw new Error(
      'Write money documents through src/lib/transactionStore.js'
    );
  },
  fromFirestore: (snapshot, options) => ({
    id: snapshot.id,
    ...fromStored(snapshot.data(options)),
  }),
});

export const transactionConverter = readOnlyConverter(transactionFromStored);
export const accountConverter = readOnlyConverter(accountFromStored);
export const analyticsConverter = readOnlyConverter(analyticsFromStored);
