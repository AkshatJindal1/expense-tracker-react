import React, { useEffect, useState } from 'react';
import { onSnapshot } from 'firebase/firestore';
import { SectionHeading, TextField } from './m3.jsx';
import { useAppData } from '../context/appData.js';
import { db, functions } from '../firebase.js';
import { APP_TIME_ZONE, toJsDate } from '../lib/transactions.js';
import {
  linkSplitwise,
  parseApiKey,
  splitwiseStatusRef,
  syncSplitwiseNow,
  unlinkSplitwise,
} from '../lib/splitwiseLink.js';

const formatWhen = (value) =>
  toJsDate(value).toLocaleString('en-IN', {
    timeZone: APP_TIME_ZONE,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

const Button = ({ children, filled, ...props }) => (
  <button
    type="button"
    {...props}
    className={`h-10 px-6 rounded-full text-label-lg disabled:opacity-40 ${
      filled ? 'bg-primary text-on-primary' : 'text-primary hover:bg-primary/10'
    }`}
  >
    {children}
  </button>
);

/** What a sync found, in words. */
const describeCounts = (counts = {}) => {
  const found = (counts.created || 0) + (counts.changed || 0);
  return found === 0
    ? 'Synced. Nothing new.'
    : `Synced. ${found} new in the Inbox.`;
};

/**
 * Links a Splitwise account so its activity shows up in the Inbox
 * (functions/src/splitwiseSync.js). The key is write-only from here.
 */
export const SplitwiseSection = () => {
  const { user, showConfirmation, showError } = useAppData();
  const [status, setStatus] = useState(undefined);
  const [apiKey, setApiKey] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(
    () =>
      onSnapshot(
        splitwiseStatusRef(db, user.uid),
        (snap) => setStatus(snap.exists() ? snap.data() : null),
        (err) => {
          console.error('Splitwise status failed: ', err);
          setStatus(null);
        }
      ),
    [user.uid]
  );

  const sync = async () => {
    setWorking(true);
    setMessage('');
    try {
      const result = await syncSplitwiseNow(functions);
      setMessage(result.error || describeCounts(result.counts));
    } catch (err) {
      console.error('Splitwise sync failed: ', err);
      setMessage('Could not sync. Please try again.');
    } finally {
      setWorking(false);
    }
  };

  const handleLink = async () => {
    const parsed = parseApiKey(apiKey);
    if (parsed.error) {
      setError(parsed.error);
      return;
    }
    setWorking(true);
    try {
      await linkSplitwise(db, user.uid, parsed.apiKey);
      setApiKey('');
    } catch (err) {
      console.error('Linking Splitwise failed: ', err);
      setError('Could not save the key. Please try again.');
      setWorking(false);
      return;
    }
    await sync();
  };

  const handleUnlink = () =>
    showConfirmation({
      title: 'Unlink Splitwise?',
      message:
        'The app stops checking Splitwise and forgets the key. Transactions already added stay.',
      confirmText: 'Unlink',
      onConfirm: async () => {
        try {
          await unlinkSplitwise(db, user.uid);
          setMessage('');
        } catch (err) {
          console.error('Unlinking Splitwise failed: ', err);
          showError('Could not unlink. Please try again.');
        }
      },
    });

  const linked = !!status?.linked;

  return (
    <section>
      <h2 className="text-title-lg mt-2 mb-1 px-1 flex items-center gap-2">
        <span className="material-symbols-outlined text-on-surface-variant">
          group
        </span>
        Splitwise
      </h2>

      <p className="text-body-md text-on-surface-variant px-1 mb-4">
        Expenses and settle-ups on Splitwise come to your Inbox to review, every
        15 minutes. When you paid, the split goes onto your bank or card
        transaction. Edits and deletions on Splitwise are flagged too.
      </p>

      {status === undefined ? (
        <p className="text-body-md text-on-surface-variant px-1">Loading…</p>
      ) : linked ? (
        <>
          <SectionHeading>Linked</SectionHeading>
          <div className="rounded-m3-lg bg-surface-container-low p-4 space-y-2">
            <p className="text-body-lg">
              {status.name ? `Splitwise account: ${status.name}` : 'Linked'}
            </p>
            <p className="text-body-md text-on-surface-variant">
              {status.lastSyncAt
                ? `Last synced ${formatWhen(status.lastSyncAt)}`
                : 'Not synced yet'}
            </p>
            {status.lastError && (
              <p className="text-body-md text-error">{status.lastError}</p>
            )}
            {message && <p className="text-body-md">{message}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <Button onClick={handleUnlink} disabled={working}>
                Unlink
              </Button>
              <Button filled onClick={sync} disabled={working}>
                {working ? 'Syncing…' : 'Sync now'}
              </Button>
            </div>
          </div>
        </>
      ) : (
        message && <p className="text-body-md px-1 mb-2">{message}</p>
      )}

      <SectionHeading>
        {linked ? 'Replace the key' : 'Link Splitwise'}
      </SectionHeading>
      <ol className="list-decimal pl-6 pr-1 space-y-1 text-body-md text-on-surface-variant mb-4">
        <li>
          Open secure.splitwise.com/apps on a computer and sign in to Splitwise.
        </li>
        <li>
          Register your application: any name (e.g. &quot;Expense
          tracker&quot;), description and homepage URL.
        </li>
        <li>On the app&apos;s page, create an API key and copy it here.</li>
      </ol>
      <div className="space-y-3">
        <TextField
          icon="key"
          label="Splitwise API key"
          type="password"
          autoCapitalize="none"
          autoComplete="off"
          value={apiKey}
          onChange={(e) => {
            setApiKey(e.target.value);
            setError('');
          }}
          error={error}
        />
        <p className="text-body-sm text-on-surface-variant px-4">
          The key is kept where only the server can read it; this app can&apos;t
          show it again.
        </p>
        <div className="flex justify-end">
          <Button filled onClick={handleLink} disabled={working || !apiKey}>
            {working ? 'Checking…' : linked ? 'Replace key' : 'Link'}
          </Button>
        </div>
      </div>
    </section>
  );
};
