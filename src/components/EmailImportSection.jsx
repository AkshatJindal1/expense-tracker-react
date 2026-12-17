import React, { useCallback, useEffect, useState } from 'react';
import { EmptyState, IconButton, SectionHeading, TextField } from './m3.jsx';
import { useAppData } from '../context/appData.js';
import { db } from '../firebase.js';
import {
  listImportSenders,
  parseImportSender,
  removeImportSender,
  saveImportSender,
} from '../lib/importSenders.js';

// The Gmail accounts allowed to send alert emails to this user's review queue
// (docs/email-import-setup.md). Each runs its own copy of the Apps Script;
// setup() there logs the email and audience to enter here.
export const EmailImportSection = () => {
  const { user, showError, showConfirmation } = useAppData();
  const [senders, setSenders] = useState(null);
  const [email, setEmail] = useState('');
  const [audience, setAudience] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setSenders(await listImportSenders(db, user.uid));
    } catch (err) {
      console.error('Loading import senders failed: ', err);
      showError('Could not load the email accounts.');
    }
  }, [user.uid, showError]);

  useEffect(() => {
    load();
  }, [load]);

  const handleAdd = async () => {
    const parsed = parseImportSender(email, audience);
    if (parsed.error) {
      setError(parsed.error);
      return;
    }
    setSaving(true);
    try {
      await saveImportSender(db, user.uid, parsed);
      setEmail('');
      setAudience('');
      setError('');
      await load();
    } catch (err) {
      console.error('Saving import sender failed: ', err);
      setError(err.message || 'Could not save. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = (address) =>
    showConfirmation({
      title: 'Stop importing from this account?',
      message: `Emails from ${address} will be refused. Its Apps Script keeps running until you delete its trigger.`,
      confirmText: 'Remove',
      onConfirm: async () => {
        try {
          await removeImportSender(db, address);
          await load();
        } catch (err) {
          console.error('Removing import sender failed: ', err);
          showError('Could not remove it. Please try again.');
        }
      },
    });

  return (
    <section>
      <h2 className="text-title-lg mt-2 mb-1 px-1 flex items-center gap-2">
        <span className="material-symbols-outlined text-on-surface-variant">
          forward_to_inbox
        </span>
        Email
      </h2>

      <p className="text-body-md text-on-surface-variant px-1 mb-4">
        Bank, card and wallet alert emails from these Gmail accounts are queued
        for you to review. Only emails your Gmail filter labels
        &quot;Transactions&quot; are sent.
      </p>

      <SectionHeading>Allowed accounts</SectionHeading>
      {senders === null ? (
        <p className="text-body-md text-on-surface-variant px-1">Loading…</p>
      ) : senders.length === 0 ? (
        <EmptyState icon="mail">No accounts yet.</EmptyState>
      ) : (
        <div className="rounded-m3-lg bg-surface-container-low overflow-hidden divide-y divide-outline-variant/60">
          {senders.map((sender) => (
            <div
              key={sender.email}
              className="flex items-center gap-4 px-4 py-3 min-h-14"
            >
              <span className="material-symbols-outlined text-on-surface-variant">
                mail
              </span>
              <span className="flex-grow min-w-0">
                <span className="block text-body-lg truncate">
                  {sender.email}
                </span>
                <span className="block text-body-sm text-on-surface-variant truncate">
                  {sender.audience || 'No audience: emails are refused'}
                </span>
              </span>
              <IconButton
                icon="delete"
                label={`Remove ${sender.email}`}
                onClick={() => handleRemove(sender.email)}
              />
            </div>
          ))}
        </div>
      )}

      <SectionHeading>Add an account</SectionHeading>
      <div className="space-y-3">
        <TextField
          icon="alternate_email"
          label="Gmail address"
          type="email"
          autoCapitalize="none"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setError('');
          }}
          placeholder="you.bank@gmail.com"
        />
        <TextField
          icon="key"
          label="Audience"
          type="text"
          autoCapitalize="none"
          value={audience}
          onChange={(e) => {
            setAudience(e.target.value);
            setError('');
          }}
          placeholder="…apps.googleusercontent.com"
          error={error}
        />
        <p className="text-body-sm text-on-surface-variant px-4">
          Run setup() in that account&apos;s Apps Script and copy the email and
          audience it logs. Adding an address again updates its audience.
        </p>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={handleAdd}
            disabled={saving}
            className="h-10 px-5 rounded-full bg-primary text-on-primary text-label-lg disabled:opacity-40"
          >
            {saving ? 'Saving…' : 'Add'}
          </button>
        </div>
      </div>
    </section>
  );
};
