import React, { useEffect, useMemo, useState } from 'react';
import { onSnapshot } from 'firebase/firestore';
import { EmptyState, SectionHeading, TopAppBar } from '../components/m3.jsx';
import { useAppData } from '../context/appData.js';
import { db } from '../firebase.js';
import {
  parseAlert,
  possibleDuplicates,
  suggestTransaction,
} from '../lib/emailParse.js';
import {
  dismissPending,
  findSimilarTransaction,
  merchantCategoriesRef,
} from '../lib/pendingStore.js';
import { APP_TIME_ZONE } from '../lib/transactions.js';

const formatINR = (value) =>
  value.toLocaleString('en-IN', { style: 'currency', currency: 'INR' });

const formatWhen = (date) =>
  date.toLocaleString('en-IN', {
    timeZone: APP_TIME_ZONE,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

/** True when the suggestion has everything a transaction needs. */
const isComplete = (tx) =>
  tx.amount > 0 &&
  !!tx.categoryId &&
  (tx.type === 'Income' || !!tx.sourceId) &&
  (tx.type === 'Expense' || !!tx.destinationId);

const Badge = ({ icon, children }) => (
  <span className="inline-flex items-center gap-1 rounded-full bg-tertiary-container text-on-tertiary-container px-2 py-0.5 text-label-md">
    <span className="material-symbols-outlined text-[16px]">{icon}</span>
    {children}
  </span>
);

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

/** A field of the suggestion; tap to pick a value. */
const PickRow = ({ label, value, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="w-full flex items-center justify-between gap-3 py-1.5 text-left"
  >
    <span className="text-body-md text-on-surface-variant">{label}</span>
    <span
      className={`text-body-md truncate ${value ? '' : 'text-primary font-medium'}`}
    >
      {value || 'Choose'}
    </span>
  </button>
);

const EmailText = ({ item }) => (
  <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-m3-md bg-surface-container p-3 text-body-sm text-on-surface-variant font-sans">
    {`From: ${item.from}\nSubject: ${item.subject}\n\n${item.text}`}
  </pre>
);

/**
 * Review queue for imported bank alert emails (docs/email-import-plan.md).
 * Each email is read with src/lib/emailParse.js into a suggested
 * transaction; missing pieces (category, an account the email can't name)
 * are picked here or in the full form (Edit). Adding goes through
 * saveTransaction with `pendingId`, which marks the email added.
 */
export const InboxPage = ({ onBack, onAdd, onEdit }) => {
  const {
    user,
    pending,
    accounts,
    accountsById,
    categories,
    categoriesById,
    openSelectionSheet,
    showError,
  } = useAppData();
  const [overrides, setOverrides] = useState({}); // id -> picked fields
  const [similar, setSimilar] = useState({}); // id -> existing tx id
  const [expanded, setExpanded] = useState({}); // id -> show email
  const [busy, setBusy] = useState({}); // id -> saving
  const [showIgnored, setShowIgnored] = useState(false);
  // Category last chosen per merchant; live, so adding one email updates
  // the suggestion for the next email from the same merchant.
  const [merchantCategories, setMerchantCategories] = useState({});

  useEffect(
    () =>
      onSnapshot(
        merchantCategoriesRef(db, user.uid),
        (snap) => setMerchantCategories(snap.data()?.categories || {}),
        (err) => console.error('Merchant categories failed: ', err)
      ),
    [user.uid]
  );

  const items = useMemo(
    () =>
      pending.map((email) => {
        const alert = parseAlert(email);
        const suggestion =
          alert.kind === 'transaction'
            ? suggestTransaction(alert, {
                accounts,
                categories,
                ownerName: user?.displayName,
                emailDate: email.date,
                merchantCategories,
              })
            : null;
        return { ...email, alert, suggestion };
      }),
    [pending, accounts, categories, user?.displayName, merchantCategories]
  );
  const duplicates = useMemo(() => possibleDuplicates(items), [items]);

  // Already added by hand? One query per email, by amount.
  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      const found = {};
      for (const item of items) {
        const s = item.suggestion;
        if (!s?.amount) continue;
        try {
          found[item.id] = await findSimilarTransaction(db, user.uid, {
            amount: s.amount,
            date: s.date,
            accountId: s.sourceId || s.destinationId,
          });
        } catch (err) {
          console.error('Duplicate check failed: ', err);
        }
      }
      if (!cancelled) setSimilar(found);
    };
    check();
    return () => {
      cancelled = true;
    };
  }, [items, user.uid]);

  const withOverrides = (item) => ({
    ...item.suggestion,
    ...overrides[item.id],
  });

  const pick = (item, field, title, options) =>
    openSelectionSheet(
      title,
      options,
      withOverrides(item)[field] || '',
      (value) =>
        setOverrides((all) => ({
          ...all,
          [item.id]: { ...all[item.id], [field]: value },
        }))
    );

  const accountOptions = accounts
    .filter((a) => a.type !== 'Splitwise')
    .map((a) => ({ value: a.id, label: a.name }));
  const categoryOptions = (type) =>
    categories
      .filter((c) => c.transactionType === type)
      .map((c) => ({ value: c.id, label: c.name }))
      .sort((a, b) => a.label.localeCompare(b.label));

  const toTransaction = (item) => {
    const tx = withOverrides(item);
    return {
      type: tx.type,
      amount: tx.amount,
      categoryId: tx.categoryId,
      sourceId: tx.type === 'Income' ? null : tx.sourceId,
      destinationId: tx.type === 'Expense' ? null : tx.destinationId,
      date: tx.date,
      notes: tx.foreign
        ? `${tx.notes} (${tx.foreign.currency} ${tx.foreign.amount})`.trim()
        : tx.notes,
      splitAmount: 0,
      pendingId: item.id,
      rememberMerchant: item.alert.merchant,
    };
  };

  const handleAdd = async (item) => {
    setBusy((b) => ({ ...b, [item.id]: true }));
    try {
      await onAdd(toTransaction(item));
    } catch {
      // onAdd already showed the error.
    } finally {
      setBusy((b) => ({ ...b, [item.id]: false }));
    }
  };

  /** Full form; for an email with no suggestion, just its date. */
  const handleEdit = (item) =>
    onEdit(
      item.suggestion
        ? toTransaction(item)
        : {
            type: 'Expense',
            date: item.date,
            notes: item.subject,
            pendingId: item.id,
          }
    );

  const handleDismiss = async (item) => {
    try {
      await dismissPending(db, user.uid, item.id);
    } catch (err) {
      console.error('Dismiss failed: ', err);
      showError('Could not dismiss it. Please try again.');
    }
  };

  const toReview = items.filter((i) => i.alert.kind === 'transaction');
  const unrecognised = items.filter((i) => i.alert.kind === 'unrecognised');
  const ignored = items.filter((i) => i.alert.kind === 'ignored');

  const renderSuggestion = (item) => {
    const tx = withOverrides(item);
    const name = (id) => accountsById[id]?.name;
    return (
      <div
        key={item.id}
        className="rounded-m3-lg bg-surface-container-low p-4 space-y-2"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-title-md">
              {tx.amount != null
                ? formatINR(tx.amount)
                : `${tx.foreign.currency} ${tx.foreign.amount}`}
              <span className="ml-2 text-body-md text-on-surface-variant">
                {tx.selfTransfer ? 'Own transfer' : tx.type}
              </span>
            </p>
            <p className="text-body-md text-on-surface-variant truncate">
              {tx.notes || item.subject}
            </p>
          </div>
          <span className="shrink-0 text-body-sm text-on-surface-variant">
            {formatWhen(tx.date)}
          </span>
        </div>

        {(duplicates.has(item.id) || similar[item.id] || tx.foreign) && (
          <div className="flex flex-wrap gap-2">
            {duplicates.has(item.id) && (
              <Badge icon="content_copy">Possible duplicate alert</Badge>
            )}
            {similar[item.id] && (
              <Badge icon="history">Possibly already added</Badge>
            )}
            {tx.foreign && (
              <Badge icon="currency_exchange">Enter the ₹ amount</Badge>
            )}
          </div>
        )}

        <div className="divide-y divide-outline-variant/40">
          {tx.type !== 'Income' && (
            <PickRow
              label={tx.type === 'Transfer' ? 'From' : 'Account'}
              value={name(tx.sourceId)}
              onClick={() => pick(item, 'sourceId', 'From', accountOptions)}
            />
          )}
          {tx.type !== 'Expense' && (
            <PickRow
              label={tx.type === 'Transfer' ? 'To' : 'Account'}
              value={name(tx.destinationId)}
              onClick={() => pick(item, 'destinationId', 'To', accountOptions)}
            />
          )}
          <PickRow
            label={
              tx.categoryRemembered && !overrides[item.id]?.categoryId
                ? 'Category (as last time)'
                : 'Category'
            }
            value={categoriesById[tx.categoryId]?.name}
            onClick={() =>
              pick(item, 'categoryId', 'Category', categoryOptions(tx.type))
            }
          />
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <Button
            onClick={() =>
              setExpanded((e) => ({ ...e, [item.id]: !e[item.id] }))
            }
          >
            {expanded[item.id] ? 'Hide email' : 'Email'}
          </Button>
          <div className="flex gap-1">
            <Button onClick={() => handleDismiss(item)}>Dismiss</Button>
            <Button onClick={() => handleEdit(item)}>Edit</Button>
            <Button
              filled
              disabled={!isComplete(tx) || busy[item.id]}
              onClick={() => handleAdd(item)}
            >
              Add
            </Button>
          </div>
        </div>
        {expanded[item.id] && <EmailText item={item} />}
      </div>
    );
  };

  const renderOther = (item) => (
    <div
      key={item.id}
      className="rounded-m3-lg bg-surface-container-low p-4 space-y-1"
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-body-lg min-w-0 truncate">{item.subject}</p>
        <span className="shrink-0 text-body-sm text-on-surface-variant">
          {formatWhen(item.date)}
        </span>
      </div>
      <p className="text-body-sm text-on-surface-variant truncate">
        {item.from}
      </p>
      <div className="flex items-center justify-between gap-2 pt-1">
        <Button
          onClick={() => setExpanded((e) => ({ ...e, [item.id]: !e[item.id] }))}
        >
          {expanded[item.id] ? 'Hide email' : 'Email'}
        </Button>
        <div className="flex gap-1">
          <Button onClick={() => handleDismiss(item)}>Dismiss</Button>
          <Button onClick={() => handleEdit(item)}>Add by hand</Button>
        </div>
      </div>
      {expanded[item.id] && <EmailText item={item} />}
    </div>
  );

  return (
    <div className="page active px-4 pb-24 text-on-surface">
      <TopAppBar title="Inbox" onBack={onBack} />

      {items.length === 0 && (
        <EmptyState icon="inbox">
          Nothing to review. Imported bank alerts show up here.
        </EmptyState>
      )}

      {toReview.length > 0 && (
        <>
          <SectionHeading>To review ({toReview.length})</SectionHeading>
          <div className="space-y-3">{toReview.map(renderSuggestion)}</div>
        </>
      )}

      {unrecognised.length > 0 && (
        <>
          <SectionHeading>
            Not recognised ({unrecognised.length})
          </SectionHeading>
          <div className="space-y-3">{unrecognised.map(renderOther)}</div>
        </>
      )}

      {ignored.length > 0 && (
        <>
          <button
            type="button"
            onClick={() => setShowIgnored((v) => !v)}
            className="w-full flex items-center justify-between mt-4 mb-2 px-1 text-label-lg text-on-surface-variant"
          >
            <span>Not transactions ({ignored.length})</span>
            <span className="material-symbols-outlined">
              {showIgnored ? 'expand_less' : 'expand_more'}
            </span>
          </button>
          {showIgnored && (
            <div className="space-y-3">{ignored.map(renderOther)}</div>
          )}
        </>
      )}
    </div>
  );
};
