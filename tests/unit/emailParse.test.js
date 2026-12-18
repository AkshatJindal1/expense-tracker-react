import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  findAccountByLast4,
  groupCopies,
  isOwnName,
  txnIdOf,
  merchantKey,
  parseAlert,
  parseDay,
  possibleDuplicates,
  suggestTransaction,
} from '../../src/lib/emailParse.js';

/** A fixture as the app gets it: header lines, a blank line, the body. */
const fixture = (name) => {
  const raw = readFileSync(
    new URL(`../fixtures/emails/${name}.txt`, import.meta.url),
    'utf8'
  );
  const [head, ...body] = raw.split('\n\n');
  const header = (key) =>
    new RegExp(`^${key}: (.*)$`, 'm').exec(head)?.[1] ?? '';
  return {
    from: header('From'),
    subject: header('Subject'),
    date: new Date(header('Date')),
    text: body.join('\n\n'),
  };
};

/** An IST wall-clock time as an instant. */
const ist = (isoLocal) => new Date(`${isoLocal}+05:30`);

describe('parseAlert: one test per sample email', () => {
  const cases = {
    'axis-card-spend-inr': {
      bank: 'Axis',
      instrument: 'card',
      direction: 'debit',
      currency: 'INR',
      amount: 1234,
      last4: '5555',
      merchant: 'CITY CAFE A',
      date: ist('2026-09-05T15:37:03'),
    },
    'axis-card-spend-usd': {
      currency: 'USD',
      amount: 24.5,
      last4: '5555',
      merchant: 'WWW*TRAVELB',
      date: ist('2026-09-26T08:58:19'),
    },
    'axis-card-spend-new-format': {
      instrument: 'card',
      direction: 'debit',
      currency: 'INR',
      amount: 4500,
      last4: '5555',
      merchant: 'CITY GYM CL',
      date: ist('2026-11-17T10:50:10'),
    },
    'axis-account-debit-card-payment': {
      instrument: 'account',
      direction: 'debit',
      amount: 25000,
      last4: '3333',
      cardPaymentTo: '5555',
      date: ist('2026-11-20T17:51:12'),
    },
    'axis-account-credit-neft': {
      instrument: 'account',
      direction: 'credit',
      amount: 85000,
      last4: '3333',
      reference: 'NEFT/CITIN12345678901/ACME',
      txnId: 'CITIN12345678901',
      date: ist('2026-11-27T02:02:30'),
    },
    'axis-account-debit-imps': {
      direction: 'debit',
      amount: 15000,
      last4: '3333',
      reference: 'IMPS/P2A/612345678901/TESTUSER',
      date: ist('2026-07-24T08:08:21'),
    },
    'axis-credit-notification-imps': {
      direction: 'credit',
      amount: 12000,
      last4: '3333',
      reference: 'IMPS/P2A/698765432109/TESTUSER',
      date: ist('2026-10-27T06:50:36'),
    },
    'hdfc-account-debit-mandate': {
      bank: 'HDFC',
      instrument: 'account',
      direction: 'debit',
      amount: 5000,
      last4: '7777',
      merchant: 'STATE BANK OF INDIA',
      reference: 'HDFC0000000012345678',
      date: ist('2026-12-05T00:00:00'),
      dateOnly: true,
    },
    'hdfc-card-spend': {
      bank: 'HDFC',
      instrument: 'card',
      amount: 349,
      last4: '8888',
      merchant: 'GROCERY MART PRIVATE',
      date: ist('2026-12-14T12:47:41'),
    },
    'hsbc-card-spend': {
      bank: 'HSBC',
      instrument: 'card',
      amount: 249.5,
      last4: '9999',
      merchant: 'ACME TECHNOLOGIES P',
      date: ist('2026-12-10T00:00:00'),
      dateOnly: true,
    },
    'icici-card-spend': {
      bank: 'ICICI',
      instrument: 'card',
      direction: 'debit',
      amount: 99,
      last4: '4444',
      merchant: 'ACME DIGITAL LABS PRI',
      date: ist('2026-12-11T07:56:30'),
    },
    'icici-card-reversal': {
      direction: 'credit',
      refund: true,
      amount: 1499.82,
      last4: '4444',
      date: ist('2026-05-18T00:00:00'),
    },
    'axis-account-debit-summary': {
      bank: 'Axis',
      instrument: 'account',
      direction: 'debit',
      currency: 'INR',
      amount: 100,
      last4: '3333',
      merchant: 'TEST FRIEND',
      reference: 'UPI/P2A/333300003333/TEST FRIEND',
      txnId: '333300003333',
      date: ist('2026-12-17T20:09:24'),
    },
    'axis-account-credit-summary': {
      bank: 'Axis',
      instrument: 'account',
      direction: 'credit',
      amount: 100,
      last4: '3333',
      merchant: 'TESTFRIEND',
      reference: 'UPI/P2A/444400004444/TESTFRIEND/HDFC/UPI',
      txnId: '444400004444',
      date: ist('2026-12-17T20:27:36'),
    },
    'hdfc-account-upi-debit': {
      bank: 'HDFC',
      instrument: 'account',
      direction: 'debit',
      currency: 'INR',
      amount: 100,
      last4: '7777',
      merchant: 'TEST FRIEND',
      reference: 'UPI/111100001111/TEST FRIEND',
      txnId: '111100001111',
      date: ist('2026-12-17T00:00:00'),
      dateOnly: true,
    },
    'hdfc-account-upi-credit': {
      bank: 'HDFC',
      instrument: 'account',
      direction: 'credit',
      amount: 1000,
      last4: '7777',
      merchant: 'TEST FRIEND',
      reference: 'UPI/222200002222/TEST FRIEND',
      txnId: '222200002222',
      date: ist('2026-12-17T00:00:00'),
      dateOnly: true,
    },
    'icici-card-payment-received': {
      direction: 'credit',
      cardBillPayment: true,
      amount: 7654.32,
      last4: '4000',
      date: ist('2026-10-21T00:00:00'),
    },
  };

  for (const [name, expected] of Object.entries(cases)) {
    it(name, () => {
      const alert = parseAlert(fixture(name));
      expect(alert.kind).toBe('transaction');
      expect(alert).toMatchObject(expected);
    });
  }

  it('ignores an alert that is not a transaction', () => {
    expect(
      parseAlert(fixture('hdfc-account-update-not-a-transaction'))
    ).toEqual({ kind: 'ignored' });
  });

  it('reports anything else as unrecognised', () => {
    expect(
      parseAlert({ subject: 'Hello', text: 'Your order has shipped.' })
    ).toEqual({ kind: 'unrecognised' });
  });
});

describe('parseDay', () => {
  it('reads the date formats banks use, day first', () => {
    const day = { year: 2026, month: 12, day: 5 };
    for (const text of [
      '05-12-2026',
      '05-12-26',
      '05/12/26',
      '05-Dec-2026',
      '5 Dec, 2026',
      'Dec 5, 2026',
      'December 5, 2026',
    ]) {
      expect(parseDay(text)).toEqual(day);
    }
    expect(parseDay('yesterday')).toBeNull();
  });
});

describe('isOwnName', () => {
  it('spots the user’s own name, cut short, in a payment reference', () => {
    expect(isOwnName('IMPS/P2A/612345678901/TESTUSER', 'Test User')).toBe(true);
    expect(isOwnName('IMPS/P2A/612345678901/TESTU', 'Test User')).toBe(true);
    expect(isOwnName('NEFT/CITIN12345678901/ACME', 'Test User')).toBe(false);
    expect(isOwnName('IMPS/P2A/1/TEST', 'Test User')).toBe(false); // too short
    expect(isOwnName('IMPS/P2A/1/TESTUSER', '')).toBe(false);
  });
});

describe('findAccountByLast4', () => {
  const accounts = [
    { id: 'axis-sb', type: 'Bank', last4: ['3333'] },
    { id: 'axis-cc', type: 'Credit Card', last4: ['5555'] },
    { id: 'icici-cc', type: 'Credit Card', last4: ['4444', '4000'] },
    { id: 'both-bank', type: 'Bank', last4: ['1234'] },
    { id: 'both-card', type: 'Credit Card', last4: ['1234'] },
    { id: 'old', type: 'Bank', last4: ['9999'], closed: true },
  ];

  it('finds the account by any of its endings', () => {
    expect(findAccountByLast4(accounts, '4000', 'card').id).toBe('icici-cc');
    expect(findAccountByLast4(accounts, '3333', 'account').id).toBe('axis-sb');
  });

  it('breaks a tie by card or account, and skips closed accounts', () => {
    expect(findAccountByLast4(accounts, '1234', 'card').id).toBe('both-card');
    expect(findAccountByLast4(accounts, '1234', 'account').id).toBe(
      'both-bank'
    );
    expect(findAccountByLast4(accounts, '9999', 'card')).toBeNull();
    expect(findAccountByLast4(accounts, '0000', 'card')).toBeNull();
  });
});

describe('suggestTransaction', () => {
  const accounts = [
    { id: 'axis-sb', type: 'Bank', last4: ['3333'] },
    { id: 'axis-cc', type: 'Credit Card', last4: ['5555'] },
    { id: 'hdfc-sb', type: 'Bank', last4: ['7777'] },
    { id: 'icici-cc', type: 'Credit Card', last4: ['4444', '4000'] },
  ];
  const categories = [
    { id: 'food', name: 'Food', transactionType: 'Expense' },
    { id: 'refund', name: 'Refunds', transactionType: 'Income' },
    { id: 'cc', name: 'Credit card bill', transactionType: 'Transfer' },
    { id: 'self', name: 'Self transfer', transactionType: 'Transfer' },
    {
      id: 'adj',
      name: 'Refund adjustment',
      transactionType: 'Income',
      adjustment: true,
    },
  ];
  const suggest = (name, extra = {}) => {
    const email = fixture(name);
    return suggestTransaction(parseAlert(email), {
      accounts,
      categories,
      ownerName: 'Test User',
      emailDate: email.date,
      ...extra,
    });
  };

  it('card spend: an Expense from the card, merchant in notes', () => {
    expect(suggest('axis-card-spend-inr')).toEqual({
      type: 'Expense',
      amount: 1234,
      foreign: null,
      date: ist('2026-09-05T15:37:03'),
      sourceId: 'axis-cc',
      destinationId: null,
      categoryId: null,
      notes: 'CITY CAFE A',
      selfTransfer: false,
    });
  });

  it('foreign spend: no rupee amount, the foreign amount shown instead', () => {
    expect(suggest('axis-card-spend-usd')).toMatchObject({
      type: 'Expense',
      amount: null,
      foreign: { currency: 'USD', amount: 24.5 },
      sourceId: 'axis-cc',
    });
  });

  it('card bill paid from a bank account: a Transfer between both', () => {
    expect(suggest('axis-account-debit-card-payment')).toMatchObject({
      type: 'Transfer',
      amount: 25000,
      sourceId: 'axis-sb',
      destinationId: 'axis-cc',
      categoryId: 'cc',
    });
  });

  it('card side of a bill payment: a Transfer into the card, source to pick', () => {
    expect(suggest('icici-card-payment-received')).toMatchObject({
      type: 'Transfer',
      sourceId: null,
      destinationId: 'icici-cc',
      categoryId: 'cc',
    });
  });

  it('money to or from the user’s own name: a Transfer, other side to pick', () => {
    expect(suggest('axis-account-debit-imps')).toMatchObject({
      type: 'Transfer',
      selfTransfer: true,
      sourceId: 'axis-sb',
      destinationId: null,
      categoryId: 'self',
    });
    expect(suggest('axis-credit-notification-imps')).toMatchObject({
      type: 'Transfer',
      selfTransfer: true,
      sourceId: null,
      destinationId: 'axis-sb',
    });
  });

  it('salary and other credits: Income to the account', () => {
    expect(suggest('axis-account-credit-neft')).toMatchObject({
      type: 'Income',
      amount: 85000,
      destinationId: 'axis-sb',
      categoryId: null,
      notes: 'NEFT/CITIN12345678901/ACME',
    });
  });

  it('refund: Income to the card under a refund category (never an adjustment one)', () => {
    expect(suggest('icici-card-reversal')).toMatchObject({
      type: 'Income',
      amount: 1499.82,
      destinationId: 'icici-cc',
      categoryId: 'refund',
    });
  });

  it('UPI payments: Expense from, or Income to, the bank account', () => {
    expect(suggest('hdfc-account-upi-debit')).toMatchObject({
      type: 'Expense',
      amount: 100,
      sourceId: 'hdfc-sb',
      notes: 'TEST FRIEND',
      selfTransfer: false,
    });
    expect(suggest('axis-account-debit-summary')).toMatchObject({
      type: 'Expense',
      amount: 100,
      sourceId: 'axis-sb',
      date: ist('2026-12-17T20:09:24'),
    });
    expect(suggest('hdfc-account-upi-credit')).toMatchObject({
      type: 'Income',
      amount: 1000,
      destinationId: 'hdfc-sb',
    });
    expect(suggest('axis-account-credit-summary')).toMatchObject({
      type: 'Income',
      amount: 100,
      destinationId: 'axis-sb',
    });
  });

  it('UPI to or from your own name: a Transfer', () => {
    expect(
      suggest('hdfc-account-upi-debit', { ownerName: 'Test Friend' })
    ).toMatchObject({
      type: 'Transfer',
      sourceId: 'hdfc-sb',
      selfTransfer: true,
    });
  });

  it('date-only alert: the email time that day, or noon IST otherwise', () => {
    // Sent 06 Dec 01:00 IST about a 05 Dec debit.
    expect(suggest('hdfc-account-debit-mandate').date).toEqual(
      ist('2026-12-05T12:00:00')
    );
    expect(
      suggest('hdfc-account-debit-mandate', {
        emailDate: ist('2026-12-05T21:15:00'),
      }).date
    ).toEqual(ist('2026-12-05T21:15:00'));
  });

  it('leaves the account empty when no ending matches', () => {
    expect(suggest('hsbc-card-spend')).toMatchObject({
      type: 'Expense',
      sourceId: null,
      amount: 249.5,
    });
  });
});

describe('possibleDuplicates and groupCopies', () => {
  const item = (id, fields) => ({
    id,
    date: new Date('2026-11-12T19:10:00Z'),
    alert: {
      kind: 'transaction',
      last4: '5555',
      currency: 'INR',
      amount: 3279,
      date: new Date('2026-11-12T19:10:00Z'),
      txnId: null,
      ...fields,
    },
  });

  it('flags the same amount on the same card within 15 minutes, naming the other', () => {
    const items = [
      item('a'),
      item('b', { date: new Date('2026-11-12T19:12:00Z') }),
      item('c', { date: new Date('2026-11-12T20:00:00Z') }), // an hour later
      item('d', { amount: 3280 }),
      item('e', { last4: '4444' }),
      { id: 'f', date: new Date(), alert: { kind: 'ignored' } },
    ];
    expect([...possibleDuplicates(items)]).toEqual([
      ['a', 'b'],
      ['b', 'a'],
    ]);
  });

  it('never flags alerts that both carry a transaction id', () => {
    const items = [item('a', { txnId: '111' }), item('b', { txnId: '222' })];
    expect(possibleDuplicates(items).size).toBe(0);
  });

  it('groups emails with the same transaction id under the first one', () => {
    const items = [
      item('fwd', { txnId: '111', date: new Date('2026-11-12T20:00:00Z') }),
      item('alert', { txnId: '111' }),
      item('other', { txnId: '222' }),
      item('again', { txnId: '111', date: new Date('2026-11-12T21:00:00Z') }),
      item('noid'),
    ];
    expect([...groupCopies(items)]).toEqual([['alert', ['fwd', 'again']]]);
  });
});

describe('txnIdOf', () => {
  it('finds the reference number or UTR in a payment reference', () => {
    expect(txnIdOf('IMPS/P2A/612345678901/TESTUSER')).toBe('612345678901');
    expect(txnIdOf('UPI/P2A/333300003333/TEST FRIEND')).toBe('333300003333');
    expect(txnIdOf('NEFT/CITIN12345678901/ACME')).toBe('CITIN12345678901');
  });

  it('is null without one', () => {
    expect(txnIdOf('CITY CAFE')).toBeNull();
    expect(txnIdOf('UPI/P2A/TESTFRIEND')).toBeNull();
    expect(txnIdOf(null)).toBeNull();
  });
});

describe('merchantKey', () => {
  it('treats the variants banks send as one merchant', () => {
    for (const name of [
      'SWIGGY INSTAMART PRIVA',
      'Swiggy Instamart Pvt Ltd',
      'SWIGGY INSTAMART P',
      'swiggy  instamart private limited',
    ]) {
      expect(merchantKey(name)).toBe('SWIGGY INSTAMART');
    }
  });

  it('drops reference numbers and a leading WWW', () => {
    expect(merchantKey('NEFT/CITIN12345678901/ACME')).toBe('NEFT ACME');
    expect(merchantKey('WWW*TRAVELB')).toBe('TRAVELB');
  });

  it('keeps a one-word merchant and has no key for nothing', () => {
    expect(merchantKey('PVT')).toBe('PVT');
    expect(merchantKey('')).toBeNull();
    expect(merchantKey(null)).toBeNull();
    expect(merchantKey('12345')).toBeNull();
  });
});

describe('suggestTransaction with remembered categories', () => {
  const accounts = [{ id: 'hdfc-cc', type: 'Credit Card', last4: ['8888'] }];
  const categories = [
    { id: 'groceries', name: 'Groceries', transactionType: 'Expense' },
    { id: 'old', name: 'Old', transactionType: 'Expense', hidden: true },
    { id: 'salary', name: 'Salary', transactionType: 'Income' },
  ];
  const email = fixture('hdfc-card-spend'); // GROCERY MART PRIVATE
  const suggest = (merchantCategories) =>
    suggestTransaction(parseAlert(email), {
      accounts,
      categories,
      emailDate: email.date,
      merchantCategories,
    });

  it('uses the category last chosen for the merchant', () => {
    expect(suggest({ 'Expense|GROCERY MART': 'groceries' })).toMatchObject({
      categoryId: 'groceries',
      categoryRemembered: true,
    });
  });

  it('ignores a choice for another type, a hidden or a missing category', () => {
    for (const map of [
      { 'Income|GROCERY MART': 'salary' },
      { 'Expense|GROCERY MART': 'old' },
      { 'Expense|GROCERY MART': 'deleted' },
      { 'Expense|OTHER SHOP': 'groceries' },
      undefined,
    ]) {
      const s = suggest(map);
      expect(s.categoryId).toBeNull();
      expect(s).not.toHaveProperty('categoryRemembered');
    }
  });
});
