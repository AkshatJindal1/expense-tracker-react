import { describe, expect, it } from 'vitest';
import {
  currentPeriod,
  describeStatus,
  loungeStatus,
  maskNumber,
  spendStatus,
  spendWindow,
  parseLounge,
} from '../../src/lib/lounges.js';
import { suggestLounges } from '../../src/lib/loungeCatalog.js';

/** An IST wall-clock time as an instant. */
const ist = (isoLocal) => new Date(`${isoLocal}+05:30`);

describe('currentPeriod (IST)', () => {
  const now = ist('2026-12-18T10:00:00');

  it('calendar quarter', () => {
    expect(currentPeriod('quarter', now)).toEqual({
      start: ist('2026-10-01T00:00:00'),
      end: ist('2027-01-01T00:00:00'),
    });
  });

  it('calendar year', () => {
    expect(currentPeriod('year', now)).toEqual({
      start: ist('2026-01-01T00:00:00'),
      end: ist('2027-01-01T00:00:00'),
    });
  });

  it('card year from a start month, before and after it in the calendar', () => {
    expect(currentPeriod('cardYear', now, 4)).toEqual({
      start: ist('2026-04-01T00:00:00'),
      end: ist('2027-04-01T00:00:00'),
    });
    expect(currentPeriod('cardYear', ist('2026-02-10T10:00:00'), 4)).toEqual({
      start: ist('2025-04-01T00:00:00'),
      end: ist('2026-04-01T00:00:00'),
    });
  });

  it('goes by the date in India, not UTC', () => {
    // 1 Jan 00:30 IST is still 31 Dec in UTC: already the new quarter.
    expect(currentPeriod('quarter', ist('2027-01-01T00:30:00')).start).toEqual(
      ist('2027-01-01T00:00:00')
    );
  });

  it('no period for a total allowance', () => {
    expect(currentPeriod('total', now)).toEqual({ start: null, end: null });
  });
});

describe('loungeStatus', () => {
  const now = ist('2026-12-18T10:00:00');
  const visits = [
    ist('2026-09-30T23:00:00'), // last quarter
    ist('2026-10-05T08:00:00'),
    ist('2026-12-01T21:00:00'),
  ];

  it('counts only this period’s visits', () => {
    const status = loungeStatus(
      { kind: 'counted', allowance: 4, period: 'quarter', visits },
      now
    );
    expect(status).toEqual({
      unlimited: false,
      allowance: 4,
      used: 2,
      remaining: 2,
      resetsOn: ist('2027-01-01T00:00:00'),
      lastVisit: ist('2026-12-01T21:00:00'),
    });
    expect(describeStatus(status, 'quarter')).toBe('2 of 4 left this quarter');
  });

  it('counts every visit for a total allowance, never below zero', () => {
    const status = loungeStatus(
      { kind: 'counted', allowance: 2, period: 'total', visits },
      now
    );
    expect(status).toMatchObject({ used: 3, remaining: 0, resetsOn: null });
  });

  it('unlimited', () => {
    const status = loungeStatus({ kind: 'unlimited', visits: [] }, now);
    expect(status).toEqual({ unlimited: true, lastVisit: null });
    expect(describeStatus(status)).toBe('Unlimited');
  });
});

describe('parseLounge', () => {
  const base = { cardId: 'c1', program: 'Priority Pass', notes: ' intl only ' };

  it('keeps what each kind needs', () => {
    expect(parseLounge({ ...base, kind: 'unlimited', allowance: '4' })).toEqual(
      {
        lounge: {
          cardId: 'c1',
          program: 'Priority Pass',
          kind: 'unlimited',
          notes: 'intl only',
        },
      }
    );
    expect(
      parseLounge({
        ...base,
        kind: 'counted',
        allowance: '4',
        period: 'cardYear',
        startMonth: 4,
      })
    ).toEqual({
      lounge: {
        cardId: 'c1',
        program: 'Priority Pass',
        kind: 'counted',
        allowance: 4,
        period: 'cardYear',
        startMonth: 4,
        notes: 'intl only',
      },
    });
  });

  it('explains what is missing', () => {
    expect(parseLounge({ ...base, cardId: '' }).error).toMatch(/card/);
    expect(
      parseLounge({ ...base, program: 'X', kind: 'unlimited' }).error
    ).toMatch(/program/);
    expect(
      parseLounge({ ...base, kind: 'counted', allowance: '0', period: 'year' })
        .error
    ).toMatch(/visits/);
    expect(
      parseLounge({
        ...base,
        kind: 'counted',
        allowance: '2.5',
        period: 'year',
      }).error
    ).toMatch(/visits/);
    expect(
      parseLounge({
        ...base,
        kind: 'counted',
        allowance: '4',
        period: 'cardYear',
      }).error
    ).toMatch(/month/);
  });
});

describe('membership card number', () => {
  const base = { cardId: 'c1', program: 'Priority Pass', kind: 'unlimited' };

  it('is optional, trimmed, and kept when given', () => {
    expect(parseLounge(base).lounge).not.toHaveProperty('membershipNumber');
    expect(
      parseLounge({ ...base, membershipNumber: '  1234  5678 9012 ' }).lounge
        .membershipNumber
    ).toBe('1234 5678 9012');
  });

  it('refuses anything that is not a card number', () => {
    expect(parseLounge({ ...base, membershipNumber: '12' }).error).toMatch(
      /4 to 30/
    );
    expect(
      parseLounge({ ...base, membershipNumber: '1234<script>' }).error
    ).toMatch(/4 to 30/);
  });

  it('is masked to its last four', () => {
    expect(maskNumber('1234 5678 9012')).toBe('···· 9012');
    expect(maskNumber('')).toBe('');
  });
});

describe('spend condition', () => {
  const now = ist('2026-12-18T10:00:00');

  it('previous calendar quarter and previous 3 months (IST)', () => {
    expect(spendWindow('previousQuarter', now)).toEqual({
      start: ist('2026-07-01T00:00:00'),
      end: ist('2026-10-01T00:00:00'),
    });
    expect(spendWindow('last3Months', now)).toEqual({
      start: ist('2026-09-01T00:00:00'),
      end: ist('2026-12-01T00:00:00'),
    });
    expect(spendWindow('previousQuarter', ist('2027-02-01T10:00:00'))).toEqual({
      start: ist('2026-10-01T00:00:00'),
      end: ist('2027-01-01T00:00:00'),
    });
  });

  it('met or short', () => {
    expect(spendStatus(80000, 75000)).toEqual({
      met: true,
      spent: 80000,
      needed: 75000,
      short: 0,
    });
    expect(spendStatus(60000, 75000)).toMatchObject({
      met: false,
      short: 15000,
    });
  });

  it('is stored with its window', () => {
    const base = { cardId: 'c1', program: 'Visa', kind: 'unlimited' };
    expect(
      parseLounge({
        ...base,
        spendNeeded: '75,000',
        spendWindow: 'previousQuarter',
      }).lounge
    ).toMatchObject({ spendNeeded: 75000, spendWindow: 'previousQuarter' });
    expect(
      parseLounge({
        ...base,
        spendNeeded: 'abc',
        spendWindow: 'previousQuarter',
      }).error
    ).toMatch(/spend/);
    expect(parseLounge(base).lounge).not.toHaveProperty('spendNeeded');
  });
});

describe('suggestLounges', () => {
  const cards = [
    { id: 'a', name: 'Magnus Burgundy' },
    { id: 'b', name: 'HSBC Travel One CC' },
    { id: 'c', name: 'Swiggy CC' },
  ];

  it('suggests what known cards give, minus what is added or skipped', () => {
    const all = suggestLounges(cards, []);
    expect(all.map((s) => s.key)).toEqual([
      'a|Priority Pass',
      'a|Card itself',
      'b|Card itself',
      'b|LoungeKey',
    ]);
    expect(all[2].lounge).toMatchObject({
      cardId: 'b',
      kind: 'counted',
      allowance: 6,
    });
    // Every suggestion is a valid entry as it stands.
    for (const s of all) expect(parseLounge(s.lounge).error).toBeUndefined();

    const left = suggestLounges(
      cards,
      [{ cardId: 'a', program: 'Priority Pass' }],
      new Set(['b|LoungeKey'])
    );
    expect(left.map((s) => s.key)).toEqual(['a|Card itself', 'b|Card itself']);
  });
});
