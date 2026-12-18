import React, { useEffect, useState } from 'react';
import { onSnapshot } from 'firebase/firestore';
import {
  EmptyState,
  PageFab,
  TextField,
  TopAppBar,
} from '../components/m3.jsx';
import { useAppData } from '../context/appData.js';
import { db } from '../firebase.js';
import {
  LOUNGE_PERIODS,
  LOUNGE_PROGRAMS,
  MONTH_NAMES,
  describeStatus,
  loungeStatus,
  maskNumber,
  parseLounge,
} from '../lib/lounges.js';
import {
  deleteLounge,
  logVisit,
  loungeFromSnapshot,
  loungesRef,
  saveLounge,
  undoLastVisit,
} from '../lib/loungeStore.js';
import { APP_TIME_ZONE } from '../lib/transactions.js';

const formatDay = (date) =>
  date.toLocaleDateString('en-IN', {
    timeZone: APP_TIME_ZONE,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

const Button = ({ children, filled, ...props }) => (
  <button
    type="button"
    {...props}
    className={`h-10 px-4 rounded-full text-label-lg disabled:opacity-40 ${
      filled ? 'bg-primary text-on-primary' : 'text-primary hover:bg-primary/10'
    }`}
  >
    {children}
  </button>
);

/** A field of the form; tap to pick a value. */
const PickRow = ({ icon, label, value, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="w-full flex items-center gap-4 px-4 min-h-14 rounded-m3-md bg-surface-container-low text-left"
  >
    <span className="material-symbols-outlined text-on-surface-variant">
      {icon}
    </span>
    <span className="flex-grow min-w-0">
      <span className="block text-label-md text-on-surface-variant">
        {label}
      </span>
      <span
        className={`block text-body-lg truncate ${value ? '' : 'text-primary'}`}
      >
        {value || 'Choose'}
      </span>
    </span>
  </button>
);

const emptyForm = {
  cardId: '',
  program: 'Priority Pass',
  kind: 'counted',
  allowance: '',
  period: 'quarter',
  startMonth: '',
  membershipNumber: '',
  notes: '',
};

/**
 * Airport lounge access that comes with each credit card: which card gives
 * what, and how many visits are left this period (src/lib/lounges.js).
 */
export const LoungesPage = ({ onBack }) => {
  const {
    user,
    accounts,
    accountsById,
    openSelectionSheet,
    showConfirmation,
    showError,
  } = useAppData();
  const [lounges, setLounges] = useState(null);
  const [editing, setEditing] = useState(null); // null | 'new' | lounge
  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState({}); // id -> full number shown

  useEffect(
    () =>
      onSnapshot(
        loungesRef(db, user.uid),
        (snap) => setLounges(snap.docs.map(loungeFromSnapshot)),
        (err) => {
          console.error('Lounges failed: ', err);
          showError('Could not load lounge access.');
          setLounges([]);
        }
      ),
    [user.uid, showError]
  );

  const cards = accounts.filter((a) => a.type === 'Credit Card');
  const cardName = (id) => accountsById[id]?.name || 'Card removed';

  // Grouped by card, cards in name order.
  const sorted = (lounges || [])
    .map((l) => ({ ...l, status: loungeStatus(l) }))
    .sort(
      (a, b) =>
        cardName(a.cardId).localeCompare(cardName(b.cardId)) ||
        a.program.localeCompare(b.program)
    );

  const set = (field) => (value) => {
    setForm((f) => ({ ...f, [field]: value }));
    setError('');
  };

  const openForm = (lounge) => {
    setEditing(lounge || 'new');
    setForm(
      lounge
        ? {
            ...emptyForm,
            ...lounge,
            allowance: lounge.allowance ? String(lounge.allowance) : '',
            startMonth: lounge.startMonth || '',
            membershipNumber: lounge.membershipNumber || '',
            notes: lounge.notes || '',
          }
        : emptyForm
    );
    setError('');
  };

  const closeForm = () => setEditing(null);

  const handleSave = async () => {
    const parsed = parseLounge(form);
    if (parsed.error) {
      setError(parsed.error);
      return;
    }
    setBusy(true);
    try {
      await saveLounge(
        db,
        user.uid,
        parsed.lounge,
        editing === 'new' ? null : editing
      );
      closeForm();
    } catch (err) {
      console.error('Saving lounge failed: ', err);
      setError('Could not save. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = (lounge) =>
    showConfirmation({
      title: 'Remove this lounge access?',
      message: `${lounge.program} on ${cardName(lounge.cardId)}, with its visit history.`,
      confirmText: 'Remove',
      onConfirm: async () => {
        try {
          await deleteLounge(db, user.uid, lounge.id);
          closeForm();
        } catch (err) {
          console.error('Deleting lounge failed: ', err);
          showError('Could not remove it. Please try again.');
        }
      },
    });

  const act = async (action, message) => {
    try {
      await action();
    } catch (err) {
      console.error(message, err);
      showError(message);
    }
  };

  const renderForm = () => (
    <div className="rounded-m3-lg bg-surface-container p-3 space-y-3 mb-4">
      <p className="text-title-md px-1">
        {editing === 'new' ? 'Add lounge access' : 'Edit lounge access'}
      </p>
      <PickRow
        icon="credit_card"
        label="Card"
        value={form.cardId && cardName(form.cardId)}
        onClick={() =>
          openSelectionSheet(
            'Card',
            cards.map((c) => ({ value: c.id, label: c.name })),
            form.cardId,
            set('cardId')
          )
        }
      />
      <PickRow
        icon="flight"
        label="Program"
        value={form.program}
        onClick={() =>
          openSelectionSheet(
            'Program',
            LOUNGE_PROGRAMS.map((p) => ({ value: p })),
            form.program,
            set('program')
          )
        }
      />
      <div className="flex gap-2 px-1">
        {[
          ['counted', 'Counted visits'],
          ['unlimited', 'Unlimited'],
        ].map(([kind, label]) => (
          <button
            key={kind}
            type="button"
            onClick={() => set('kind')(kind)}
            className={`h-9 px-4 rounded-m3-sm border text-label-lg ${
              form.kind === kind
                ? 'bg-secondary-container text-on-secondary-container border-transparent'
                : 'border-outline text-on-surface-variant'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {form.kind === 'counted' && (
        <>
          <TextField
            icon="tag"
            label="Visits allowed"
            type="number"
            inputMode="numeric"
            min="1"
            value={form.allowance}
            onChange={(e) => set('allowance')(e.target.value)}
            placeholder="e.g. 4"
          />
          <PickRow
            icon="event_repeat"
            label="Resets"
            value={LOUNGE_PERIODS[form.period]}
            onClick={() =>
              openSelectionSheet(
                'Visits allowed',
                Object.entries(LOUNGE_PERIODS).map(([value, label]) => ({
                  value,
                  label,
                })),
                form.period,
                set('period')
              )
            }
          />
          {form.period === 'cardYear' && (
            <PickRow
              icon="calendar_month"
              label="Card year starts in"
              value={form.startMonth && MONTH_NAMES[form.startMonth - 1]}
              onClick={() =>
                openSelectionSheet(
                  'Card year starts in',
                  MONTH_NAMES.map((name, i) => ({
                    value: String(i + 1),
                    label: name,
                  })),
                  String(form.startMonth || ''),
                  (value) => set('startMonth')(Number(value))
                )
              }
            />
          )}
        </>
      )}
      <TextField
        icon="badge"
        label={`${form.program === 'Other' ? 'Lounge' : form.program} card number (optional)`}
        autoCapitalize="none"
        autoComplete="off"
        value={form.membershipNumber}
        onChange={(e) => set('membershipNumber')(e.target.value)}
        placeholder="The number on the membership card"
      />
      <TextField
        icon="notes"
        label="Notes (optional)"
        value={form.notes}
        onChange={(e) => set('notes')(e.target.value)}
        placeholder="e.g. international only, needs ₹50k spend last quarter"
      />
      {error && <p className="text-error text-body-sm px-4">{error}</p>}
      <div className="flex items-center justify-between">
        <span>
          {editing !== 'new' && (
            <Button onClick={() => handleDelete(editing)}>Remove</Button>
          )}
        </span>
        <span className="flex gap-1">
          <Button onClick={closeForm}>Cancel</Button>
          <Button filled onClick={handleSave} disabled={busy}>
            Save
          </Button>
        </span>
      </div>
    </div>
  );

  const renderLounge = (lounge) => {
    const { status } = lounge;
    const out = !status.unlimited && status.remaining === 0;
    return (
      <div
        key={lounge.id}
        className="rounded-m3-lg bg-surface-container-low p-4 space-y-1"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-title-md truncate">{cardName(lounge.cardId)}</p>
            <p className="text-body-md text-on-surface-variant">
              {lounge.program}
            </p>
          </div>
          <span
            className={`shrink-0 rounded-full px-3 py-1 text-label-lg ${
              out
                ? 'bg-error-container text-on-error-container'
                : 'bg-secondary-container text-on-secondary-container'
            }`}
          >
            {describeStatus(status, lounge.period)}
          </span>
        </div>
        {lounge.membershipNumber && (
          <button
            type="button"
            onClick={() =>
              setShown((s) => ({ ...s, [lounge.id]: !s[lounge.id] }))
            }
            className="flex items-center gap-2 text-body-md text-on-surface"
            aria-label={
              shown[lounge.id] ? 'Hide card number' : 'Show card number'
            }
          >
            <span className="material-symbols-outlined text-[18px] text-on-surface-variant">
              badge
            </span>
            <span className="font-mono tracking-wide">
              {shown[lounge.id]
                ? lounge.membershipNumber
                : maskNumber(lounge.membershipNumber)}
            </span>
            <span className="material-symbols-outlined text-[18px] text-on-surface-variant">
              {shown[lounge.id] ? 'visibility_off' : 'visibility'}
            </span>
          </button>
        )}
        {lounge.notes && <p className="text-body-md">{lounge.notes}</p>}
        <p className="text-body-sm text-on-surface-variant">
          {[
            status.resetsOn && `Resets ${formatDay(status.resetsOn)}`,
            status.lastVisit && `Last visit ${formatDay(status.lastVisit)}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        <div className="flex items-center justify-between gap-2 pt-1">
          <Button onClick={() => openForm(lounge)}>Edit</Button>
          <span className="flex gap-1">
            {status.lastVisit && (
              <Button
                onClick={() =>
                  act(
                    () => undoLastVisit(db, user.uid, lounge),
                    'Could not undo. Please try again.'
                  )
                }
              >
                Undo visit
              </Button>
            )}
            <Button
              filled
              onClick={() =>
                act(
                  () => logVisit(db, user.uid, lounge.id),
                  'Could not log the visit. Please try again.'
                )
              }
            >
              Log visit
            </Button>
          </span>
        </div>
      </div>
    );
  };

  return (
    <div className="page active px-4 pb-24 text-on-surface">
      <TopAppBar title="Lounge access" onBack={onBack} />
      {editing && renderForm()}
      {lounges === null ? (
        <p className="text-body-md text-on-surface-variant px-1">Loading…</p>
      ) : sorted.length === 0 && !editing ? (
        <EmptyState icon="airline_seat_recline_extra">
          Add the lounge access each card gives, to see which card to use and
          how many visits are left.
        </EmptyState>
      ) : (
        <div className="space-y-3">{sorted.map(renderLounge)}</div>
      )}
      {!editing && (
        <PageFab
          icon="add"
          label="Add lounge access"
          onClick={() => openForm()}
        />
      )}
    </div>
  );
};
