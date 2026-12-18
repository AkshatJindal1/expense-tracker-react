// Airport lounge access that comes with credit cards (Priority Pass, Visa,
// Mastercard, ...): which card gives what, and how many visits are left.
// Pure: no Firestore or React. Stored in users/{uid}/lounges/{id} (see
// loungeStore.js); visits are kept as dates, so "remaining" is worked out
// for the current period and resets by itself.

export const LOUNGE_PROGRAMS = [
  'Priority Pass',
  'Visa',
  'Mastercard',
  'RuPay',
  'LoungeKey',
  'Dreamfolks',
  'Card itself',
  'Other',
];

/** Spend windows a lounge benefit can depend on. */
export const SPEND_WINDOWS = {
  previousQuarter: 'in the previous calendar quarter',
  last3Months: 'in the previous 3 calendar months',
};

export const LOUNGE_PERIODS = {
  quarter: 'per calendar quarter',
  year: 'per calendar year',
  cardYear: 'per card year',
  total: 'in total',
};

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

// Periods follow the calendar in India (IST), wherever the phone is.
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const istMidnight = (year, monthIndex) =>
  new Date(Date.UTC(year, monthIndex, 1) - IST_OFFSET_MS);

/**
 * When the current period started and when the next one starts (IST), or
 * nulls for 'total'. `startMonth` (1-12) is the card year's first month.
 */
export const currentPeriod = (period, now = new Date(), startMonth = 1) => {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth();
  switch (period) {
    case 'quarter': {
      const first = month - (month % 3);
      return {
        start: istMidnight(year, first),
        end: istMidnight(year, first + 3),
      };
    }
    case 'year':
      return { start: istMidnight(year, 0), end: istMidnight(year + 1, 0) };
    case 'cardYear': {
      const first = startMonth - 1;
      const from = month >= first ? year : year - 1;
      return {
        start: istMidnight(from, first),
        end: istMidnight(from + 1, first),
      };
    }
    default:
      return { start: null, end: null };
  }
};

/**
 * The spend window ending before `now` (IST): the previous calendar quarter,
 * or the 3 full calendar months before this one.
 */
export const spendWindow = (window, now = new Date()) => {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth();
  if (window === 'previousQuarter') {
    const first = month - (month % 3);
    return {
      start: istMidnight(year, first - 3),
      end: istMidnight(year, first),
    };
  }
  return { start: istMidnight(year, month - 3), end: istMidnight(year, month) };
};

/** Whether a spend condition is met: { met, spent, needed, short }. */
export const spendStatus = (spent, needed) => ({
  met: spent >= needed,
  spent,
  needed,
  short: Math.max(needed - spent, 0),
});

/**
 * Where a lounge benefit stands now: unlimited, or allowance, visits used
 * in the current period, remaining and when it resets (null for 'total').
 * `visits` are JS Dates.
 */
export const loungeStatus = (lounge, now = new Date()) => {
  const visits = lounge.visits || [];
  const last = visits.length
    ? new Date(Math.max(...visits.map((v) => v.getTime())))
    : null;
  if (lounge.kind === 'unlimited') {
    return { unlimited: true, lastVisit: last };
  }
  const { start, end } = currentPeriod(lounge.period, now, lounge.startMonth);
  const used = visits.filter(
    (v) => (!start || v >= start) && (!end || v < end)
  ).length;
  return {
    unlimited: false,
    allowance: lounge.allowance,
    used,
    remaining: Math.max(lounge.allowance - used, 0),
    resetsOn: end,
    lastVisit: last,
  };
};

/** One line for the list, e.g. "3 of 4 left this quarter". */
export const describeStatus = (status, period) => {
  if (status.unlimited) return 'Unlimited';
  const when = {
    quarter: 'this quarter',
    year: 'this year',
    cardYear: 'this card year',
    total: 'in total',
  }[period];
  return `${status.remaining} of ${status.allowance} left ${when}`;
};

/** "1234 5678 9012" → "···· 9012", to tell cards apart at a glance. */
export const maskNumber = (number) =>
  number ? `···· ${number.replace(/[\s-]/g, '').slice(-4)}` : '';

/**
 * The fields to store from the form, or { error }. `membershipNumber` is
 * the program's own card number (e.g. the Priority Pass card), optional.
 * @param {{ cardId: string, program: string, kind: string,
 *   allowance?: string|number, period?: string, startMonth?: string|number,
 *   membershipNumber?: string, notes?: string }} form
 */
export const parseLounge = (form) => {
  if (!form.cardId) return { error: 'Pick the card.' };
  if (!LOUNGE_PROGRAMS.includes(form.program)) {
    return { error: 'Pick the program.' };
  }
  const membershipNumber = String(form.membershipNumber || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (membershipNumber && !/^[A-Za-z0-9 -]{4,30}$/.test(membershipNumber)) {
    return { error: 'The card number should be 4 to 30 letters or digits.' };
  }
  const common = {
    cardId: form.cardId,
    program: form.program,
    notes: String(form.notes || '')
      .trim()
      .slice(0, 500),
    ...(membershipNumber ? { membershipNumber } : {}),
  };
  const spendNeeded = String(form.spendNeeded ?? '').trim();
  if (spendNeeded) {
    const amount = Number(spendNeeded.replace(/,/g, ''));
    if (!Number.isInteger(amount) || amount < 1 || amount > 100_000_000) {
      return { error: 'Enter the spend needed in whole rupees.' };
    }
    if (!(form.spendWindow in SPEND_WINDOWS)) {
      return { error: 'Pick when the spend counts.' };
    }
    common.spendNeeded = amount;
    common.spendWindow = form.spendWindow;
  }
  if (form.kind === 'unlimited') {
    return { lounge: { ...common, kind: 'unlimited' } };
  }
  if (form.kind !== 'counted') return { error: 'Pick unlimited or counted.' };
  const allowance = Number(form.allowance);
  if (!Number.isInteger(allowance) || allowance < 1 || allowance > 100) {
    return { error: 'Enter how many visits, 1 to 100.' };
  }
  if (!(form.period in LOUNGE_PERIODS)) return { error: 'Pick the period.' };
  const lounge = { ...common, kind: 'counted', allowance, period: form.period };
  if (form.period === 'cardYear') {
    const startMonth = Number(form.startMonth);
    if (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12) {
      return { error: 'Pick the month the card year starts.' };
    }
    lounge.startMonth = startMonth;
  }
  return { lounge };
};
