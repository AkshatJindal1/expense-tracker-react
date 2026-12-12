import React, { useCallback, useEffect, useState } from 'react';
import { SectionHeading, TopAppBar } from '../components/m3.jsx';
import { useAppData } from '../context/appData.js';
import { db } from '../firebase.js';
import {
  applyArchivePlan,
  loadArchivePlan,
  loadInactiveAccounts,
  setAccountClosed,
} from '../lib/transactionStore.js';
import { buildArchiveBackup, formatMonth } from '../lib/archive.js';
import { fromPaise } from '../lib/money.js';

const formatINR = (value) =>
  (value || 0).toLocaleString('en-IN', { style: 'currency', currency: 'INR' });
const formatCount = (n) => n.toLocaleString('en-IN');

const Button = ({ children, filled, ...props }) => (
  <button
    type="button"
    {...props}
    className={`h-10 px-5 rounded-full text-label-lg disabled:opacity-40 ${
      filled
        ? 'bg-primary text-on-primary'
        : 'bg-secondary-container text-on-secondary-container'
    }`}
  >
    {children}
  </button>
);

const Card = ({ children }) => (
  <div className="rounded-m3-lg bg-surface-container-low p-4 space-y-3">
    {children}
  </div>
);

const Loading = () => (
  <p className="text-body-md text-on-surface-variant px-1">Checking…</p>
);

const downloadFile = (name, text) => {
  const url = URL.createObjectURL(
    new Blob([text], { type: 'application/json' })
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
};

// On-demand clean-up. Archiving replaces transactions older than
// ARCHIVE_AFTER_MONTHS with monthly summaries per category and account
// (src/lib/archive.js); balances and analytics don't change. Unused
// accounts with a zero balance can be closed (hidden, not deleted).
export const CleanUpPage = ({ onBack }) => {
  const { user, showError, showConfirmation } = useAppData();

  const [archive, setArchive] = useState(null); // loadArchivePlan result
  const [backedUp, setBackedUp] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [archiveResult, setArchiveResult] = useState(null);

  const [inactive, setInactive] = useState(null);
  const [selected, setSelected] = useState(new Set());
  const [closing, setClosing] = useState(false);

  const loadArchive = useCallback(async () => {
    try {
      setArchive(await loadArchivePlan(db, user.uid));
    } catch (error) {
      console.error('Archive preview failed: ', error);
      showError('Could not read old transactions.');
    }
  }, [user.uid, showError]);

  const loadAccounts = useCallback(async () => {
    try {
      const result = await loadInactiveAccounts(db, user.uid);
      setInactive(result);
      setSelected(new Set(result.closable.map((a) => a.id)));
    } catch (error) {
      console.error('Inactive accounts failed: ', error);
      showError('Could not check accounts.');
    }
  }, [user.uid, showError]);

  useEffect(() => {
    loadArchive();
    loadAccounts();
  }, [loadArchive, loadAccounts]);

  const plan = archive?.plan;
  const cutoffLabel = archive ? formatMonth(archive.monthId) : '';
  const toArchive = plan ? plan.groups.length > 0 : false;

  const handleBackup = () => {
    downloadFile(
      `transactions-before-${archive.monthId}.json`,
      buildArchiveBackup(archive.docs)
    );
    setBackedUp(true);
  };

  const handleArchive = () =>
    showConfirmation({
      title: 'Archive old transactions?',
      message: `${formatCount(plan.before)} documents from before ${cutoffLabel} become ${formatCount(plan.after)} monthly summaries. Summaries can't be edited. Balances and analytics stay the same.`,
      confirmText: 'Archive',
      onConfirm: async () => {
        setArchiving(true);
        try {
          setArchiveResult(await applyArchivePlan(db, user.uid, plan));
          setBackedUp(false);
          await Promise.all([loadArchive(), loadAccounts()]);
        } catch (error) {
          console.error('Archive failed: ', error);
          showError('Archiving stopped part-way. Run it again to finish.');
          await loadArchive();
        } finally {
          setArchiving(false);
        }
      },
    });

  const toggle = (id) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const handleClose = () =>
    showConfirmation({
      title: `Close ${selected.size} account(s)?`,
      message:
        'They are hidden from pickers and the home page. Transactions keep their names, and you can reopen them from Accounts.',
      confirmText: 'Close',
      onConfirm: async () => {
        setClosing(true);
        try {
          for (const id of selected) {
            await setAccountClosed(db, user.uid, id, true);
          }
        } catch (error) {
          console.error('Close failed: ', error);
          showError(error.message || 'Failed to close accounts.');
        } finally {
          setClosing(false);
          await loadAccounts();
        }
      },
    });

  return (
    <div className="page active px-4 pb-24 text-on-surface min-h-screen">
      <TopAppBar title="Clean up" onBack={onBack} />

      <SectionHeading>Archive old transactions</SectionHeading>
      {!archive ? (
        <Loading />
      ) : (
        <Card>
          {toArchive ? (
            <>
              <p className="text-body-md">
                {plan.months.length > 0 &&
                  `${formatMonth(plan.months[0])} – ${formatMonth(plan.months[plan.months.length - 1])}: `}
                <strong>{formatCount(plan.before)}</strong> documents (
                {formatCount(plan.transactions)} transactions) become{' '}
                <strong>{formatCount(plan.after)}</strong> monthly summaries,
                one per category and account.
              </p>
              <p className="text-body-sm text-on-surface-variant">
                Everything before {cutoffLabel} is archived. Balances and
                analytics don&apos;t change. Summaries are read-only. Download a
                backup of the originals first.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={handleBackup}>
                  {backedUp ? 'Backup downloaded' : 'Download backup'}
                </Button>
                <Button
                  filled
                  disabled={!backedUp || archiving}
                  onClick={handleArchive}
                >
                  {archiving ? 'Archiving…' : 'Archive'}
                </Button>
              </div>
            </>
          ) : (
            <p className="text-body-md text-on-surface-variant">
              Nothing to archive: everything before {cutoffLabel} is already
              summarised.
            </p>
          )}
          {archiveResult && (
            <p className="text-body-sm text-on-surface-variant">
              Archived {formatCount(archiveResult.archived)} groups
              {archiveResult.skipped > 0 &&
                `; ${archiveResult.skipped} changed meanwhile and were skipped (run again)`}
              .
            </p>
          )}
        </Card>
      )}

      <SectionHeading>Unused accounts</SectionHeading>
      {!inactive ? (
        <Loading />
      ) : (
        <Card>
          <p className="text-body-sm text-on-surface-variant">
            No transactions since {cutoffLabel}.
          </p>
          {inactive.closable.length === 0 ? (
            <p className="text-body-md">No accounts to close.</p>
          ) : (
            <>
              <div className="-mx-2">
                {inactive.closable.map((a) => (
                  <label
                    key={a.id}
                    className="flex items-center gap-3 px-2 py-2 rounded-m3-sm active:bg-surface-container"
                  >
                    <input
                      type="checkbox"
                      checked={selected.has(a.id)}
                      onChange={() => toggle(a.id)}
                      className="w-5 h-5 accent-primary"
                    />
                    <span className="flex-grow">
                      <span className="block text-body-lg">{a.name}</span>
                      <span className="block text-body-sm text-on-surface-variant">
                        {a.type}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              <Button
                filled
                disabled={selected.size === 0 || closing}
                onClick={handleClose}
              >
                {closing ? 'Closing…' : `Close ${selected.size} account(s)`}
              </Button>
            </>
          )}
          {inactive.withBalance.length > 0 && (
            <div>
              <p className="text-body-sm text-on-surface-variant mt-2">
                Unused but still holding money; adjust them to zero to close:
              </p>
              <ul className="mt-1">
                {inactive.withBalance.map((a) => (
                  <li
                    key={a.id}
                    className="flex justify-between text-body-md py-1"
                  >
                    <span>{a.name}</span>
                    <span className="tabular-nums">
                      {formatINR(fromPaise(a.balancePaise))}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      )}
    </div>
  );
};
