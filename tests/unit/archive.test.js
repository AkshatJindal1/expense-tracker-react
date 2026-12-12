import { describe, expect, it } from 'vitest';
import {
  archiveCutoff,
  buildArchiveBackup,
  findInactiveAccounts,
  formatMonth,
  planArchive,
} from '../../src/lib/archive.js';
import { computeTransactionEffects } from '../../src/lib/transactions.js';

const ist = (s) => new Date(`${s}+05:30`);
const expense = (id, date, amountPaise, extra = {}) => ({
  id,
  type: 'Expense',
  category: 'Food',
  source: 'HDFC',
  destination: null,
  sourceId: 'bank',
  destinationId: null,
  date: ist(date),
  notes: '',
  amountPaise,
  splitAmountPaise: 0,
  involvedAccounts: ['HDFC'],
  ...extra,
});

describe('archiveCutoff', () => {
  it('is the start of the month six months back, in India time', () => {
    const { cutoff, monthId } = archiveCutoff(ist('2026-12-12T10:00:00'));
    expect(monthId).toBe('2026-06');
    expect(cutoff.toISOString()).toBe('2026-05-31T18:30:00.000Z');
  });

  it('crosses years and uses the India date near midnight', () => {
    expect(archiveCutoff(ist('2027-03-01T00:30:00')).monthId).toBe('2026-09');
    // 28 Feb 20:00 UTC is already 1 March in India.
    expect(archiveCutoff(new Date('2027-02-28T20:00:00Z')).monthId).toBe(
      '2026-09'
    );
  });
});

describe('formatMonth', () => {
  it('names the month', () => {
    expect(formatMonth('2026-05')).toBe('May 2026');
  });
});

describe('planArchive', () => {
  it('sums one group per month, type, category and accounts', () => {
    const txs = [
      expense('a', '2026-04-03T10:00:00', 10000),
      expense('b', '2026-04-20T10:00:00', 2550, {
        splitAmountPaise: 1000,
        involvedAccounts: ['HDFC', 'Splitwise'],
      }),
      expense('c', '2026-05-01T09:00:00', 500), // next month
      expense('d', '2026-04-05T10:00:00', 700, { category: 'Travel' }),
      expense('e', '2026-04-06T10:00:00', 900, {
        source: 'Amex',
        sourceId: 'card',
        involvedAccounts: ['Amex'],
      }),
    ];
    const plan = planArchive(txs);
    expect(plan).toMatchObject({ before: 5, after: 4, transactions: 5 });
    expect(plan.months).toEqual(['2026-04', '2026-05']);

    const april = plan.groups.find((g) => g.deleteIds.includes('a'));
    expect(april.deleteIds).toEqual(['a', 'b']);
    expect(april.summary).toEqual({
      type: 'Expense',
      category: 'Food',
      source: 'HDFC',
      destination: null,
      sourceId: 'bank',
      destinationId: null,
      date: ist('2026-04-01T00:00:00'),
      notes: '2 transactions',
      amountPaise: 12550,
      splitAmountPaise: 1000,
      involvedAccounts: ['HDFC', 'Splitwise'],
      archived: true,
      archivedCount: 2,
    });
  });

  it('dates a month by India time', () => {
    // 31 May 20:00 UTC is 1 June in India.
    const plan = planArchive([{ ...expense('a', '2026-06-01T01:30:00', 100) }]);
    expect(plan.groups[0].summary.date).toEqual(ist('2026-06-01T00:00:00'));
  });

  it('keeps balance effects: the summary moves balances like its originals', () => {
    const accounts = [
      { id: 'bank', name: 'HDFC', type: 'Bank' },
      { id: 'joint', name: 'Joint', type: 'Bank', myShare: 0.5 },
      { id: 'sw', name: 'Splitwise', type: 'Splitwise' },
    ];
    const fund = (id, amountPaise, splitwiseAmountPaise) => ({
      id,
      type: 'Transfer',
      category: 'Funding',
      source: 'HDFC',
      destination: 'Joint',
      sourceId: 'bank',
      destinationId: 'joint',
      date: ist('2026-03-10T10:00:00'),
      amountPaise,
      splitAmountPaise: 0,
      splitwiseAmountPaise,
      involvedAccounts: ['HDFC', 'Joint', 'Splitwise'],
    });
    const txs = [fund('a', 1000, 500), fund('b', 3000, 1500)];
    const net = (list) => {
      const totals = {};
      for (const tx of list) {
        for (const { accountId, delta } of computeTransactionEffects(
          tx,
          1,
          accounts
        ).balanceDeltas) {
          totals[accountId] = (totals[accountId] || 0) + delta;
        }
      }
      return totals;
    };
    const { groups } = planArchive(txs);
    expect(groups).toHaveLength(1);
    expect(groups[0].summary.splitwiseAmountPaise).toBe(2000);
    expect(net([groups[0].summary])).toEqual(net(txs));
  });

  it('keeps joint shares apart and copies myShare on', () => {
    const plan = planArchive([
      expense('a', '2026-04-03T10:00:00', 100, { myShare: 0.5 }),
      expense('b', '2026-04-04T10:00:00', 100),
    ]);
    expect(plan.groups).toHaveLength(2);
    expect(plan.groups.map((g) => g.summary.myShare)).toContain(0.5);
  });

  it('leaves existing summaries alone and merges late additions into them', () => {
    const first = planArchive([
      expense('a', '2026-04-03T10:00:00', 100),
      expense('b', '2026-04-04T10:00:00', 200),
    ]);
    const summary = { id: 's', ...first.groups[0].summary };
    expect(planArchive([summary]).groups).toEqual([]);

    const again = planArchive([
      summary,
      expense('late', '2026-04-28T10:00:00', 50),
    ]);
    expect(again.groups).toHaveLength(1);
    expect(again.groups[0].deleteIds).toEqual(['s', 'late']);
    expect(again.groups[0].summary).toMatchObject({
      amountPaise: 350,
      archivedCount: 3,
      notes: '3 transactions',
    });
    expect(again.transactions).toBe(3);
  });
});

describe('findInactiveAccounts', () => {
  const accounts = [
    { id: 'bank', name: 'HDFC', balancePaise: 5000 },
    { id: 'old', name: 'Old Wallet', balancePaise: 0 },
    { id: 'rich', name: 'Old Bank', balancePaise: 12345 },
    { id: 'gone', name: 'Gone', balancePaise: 0, closed: true },
    { id: 'sw', name: 'Splitwise', balancePaise: 0 },
    { id: 'sw2', name: 'Shared IOUs', type: 'Splitwise', balancePaise: 0 },
    { id: 'ui', name: 'UI Wallet', balance: 0 },
  ];
  it('splits unused open accounts by whether they hold money', () => {
    const recent = [
      expense('a', '2026-11-01T10:00:00', 100, {
        splitAmountPaise: 50,
        involvedAccounts: ['HDFC', 'Splitwise'],
      }),
    ];
    const { closable, withBalance } = findInactiveAccounts(accounts, recent);
    expect(closable.map((a) => a.id)).toEqual(['old', 'ui']);
    expect(withBalance.map((a) => a.id)).toEqual(['rich']);
  });

  it('counts an account used by id even if the name changed', () => {
    const recent = [
      expense('a', '2026-11-01T10:00:00', 100, {
        sourceId: 'old',
        involvedAccounts: ['Renamed'],
      }),
    ];
    const { closable } = findInactiveAccounts(accounts, recent);
    expect(closable.map((a) => a.id)).not.toContain('old');
  });
});

describe('buildArchiveBackup', () => {
  it('writes dates as ISO strings, Timestamps too', () => {
    const timestamp = { toDate: () => new Date('2026-01-02T03:04:05Z') };
    const json = JSON.parse(
      buildArchiveBackup(
        [{ id: 'a', date: timestamp, amountPaise: 1 }],
        new Date('2026-12-12T00:00:00Z')
      )
    );
    expect(json.exportedAt).toBe('2026-12-12T00:00:00.000Z');
    expect(json.transactions).toEqual([
      { id: 'a', date: '2026-01-02T03:04:05.000Z', amountPaise: 1 },
    ]);
  });
});
