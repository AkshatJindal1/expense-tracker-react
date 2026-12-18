import React, { useEffect, useMemo, useState } from 'react';
import { onSnapshot } from 'firebase/firestore';
import { EmptyState, SectionHeading, TopAppBar } from '../components/m3.jsx';
import { useAppData } from '../context/appData.js';
import { db } from '../firebase.js';
import {
  groupCopies,
  parseAlert,
  possibleDuplicates,
  suggestTransaction,
} from '../lib/emailParse.js';
import {
  dismissPending,
  findSimilarTransaction,
  getLinkedTransaction,
  keepPending,
  merchantCategoriesRef,
  removePending,
} from '../lib/pendingStore.js';
import {
  pairWithAlerts,
  splitwiseAmounts,
  suggestFromSplitwise,
} from '../lib/splitwiseParse.js';
import {
  ARCHIVED_READ_ONLY,
  deleteTransactions,
  saveTransaction,
} from '../lib/transactionStore.js';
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

const isSplitwise = (item) => item.source === 'splitwise';

const formatMoney = (amount, currency) =>
  currency === 'INR' ? formatINR(amount) : `${currency} ${amount}`;

/** What Splitwise says about an item, in place of an email's text. */
const splitwiseDetails = (item) =>
  [
    item.description,
    `Total ${formatMoney(item.cost, item.currency)}`,
    `You paid ${formatMoney(item.myPaid, item.currency)}`,
    `Your share ${formatMoney(item.myOwed, item.currency)}`,
    item.others?.length ? `With ${item.others.join(', ')}` : null,
    item.category ? `Splitwise category: ${item.category}` : null,
  ]
    .filter(Boolean)
    .join('\n');

const EmailText = ({ item }) => (
  <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-m3-md bg-surface-container p-3 text-body-sm text-on-surface-variant font-sans">
    {isSplitwise(item)
      ? splitwiseDetails(item)
      : `From: ${item.from}\nSubject: ${item.subject}\n\n${item.text}`}
  </pre>
);

/**
 * Review queue for imported bank alert emails (docs/email-import-plan.md)
 * and Splitwise activity (functions/src/splitwiseSync.js). Each item is
 * read into a suggested transaction (src/lib/emailParse.js,
 * src/lib/splitwiseParse.js); missing pieces (category, an account) are
 * picked here or in the full form (Edit). Adding goes through
 * saveTransaction with `pendingId`, which marks the item added. When you
 * paid on Splitwise, the split goes onto the matching card alert in the
 * Inbox, or onto the transaction already added for it.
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
        if (isSplitwise(email)) {
          if (email.status === 'changed') {
            return { ...email, alert: { kind: 'changed' }, suggestion: null };
          }
          return {
            ...email,
            subject: email.description,
            alert: { kind: 'transaction', merchant: email.description },
            suggestion: suggestFromSplitwise(email, {
              accounts,
              categories,
              merchantCategories,
            }),
          };
        }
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
  // Emails with the same bank transaction id show as one card: first
  // email id → its copies. Others that only look alike are flagged.
  const copies = useMemo(
    () => groupCopies(items.filter((i) => !isSplitwise(i))),
    [items]
  );
  const isCopy = useMemo(() => new Set([...copies.values()].flat()), [copies]);
  const duplicates = useMemo(
    () =>
      possibleDuplicates(
        items.filter((i) => !isSplitwise(i) && !isCopy.has(i.id))
      ),
    [items, isCopy]
  );
  // Splitwise item id → email item id, and the reverse.
  const pairs = useMemo(() => pairWithAlerts(items), [items]);
  const pairedSplitwise = useMemo(
    () => new Map([...pairs].map(([sw, email]) => [email, sw])),
    [pairs]
  );
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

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
            txnRef: item.alert.txnId,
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

  const accountOptions = (item) =>
    accounts
      .filter((a) => isSplitwise(item) || a.type !== 'Splitwise')
      .map((a) => ({ value: a.id, label: a.name }));
  const categoryOptions = (type) =>
    categories
      .filter((c) => c.transactionType === type)
      .map((c) => ({ value: c.id, label: c.name }))
      .sort((a, b) => a.label.localeCompare(b.label));

  /** The Splitwise item whose split goes onto this email, if any. */
  const splitFor = (item) => byId.get(pairedSplitwise.get(item.id));

  const toTransaction = (item) => {
    const tx = withOverrides(item);
    const sw = splitFor(item);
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
      splitAmount: sw ? sw.suggestion.splitAmount : tx.splitAmount || 0,
      pendingId: item.id,
      alsoPendingIds: [...(copies.get(item.id) || []), sw?.id].filter(Boolean),
      txnRef: item.alert.txnId || undefined,
      rememberMerchant: item.alert.merchant,
    };
  };

  const run = async (item, action, message) => {
    setBusy((b) => ({ ...b, [item.id]: true }));
    try {
      await action();
    } catch (err) {
      console.error(message, err);
      showError(
        err?.message === ARCHIVED_READ_ONLY ? ARCHIVED_READ_ONLY : message
      );
    } finally {
      setBusy((b) => ({ ...b, [item.id]: false }));
    }
  };

  /** Saves a transaction already added with new amounts, marking `item`. */
  const updateLinked = (item, txId, changes) =>
    run(
      item,
      async () => {
        const tx = await getLinkedTransaction(db, user.uid, txId);
        if (!tx) throw new Error('The transaction no longer exists.');
        await saveTransaction(db, user.uid, {
          ...tx,
          ...changes,
          id: txId,
          pendingId: item.id,
        });
      },
      'Could not update the transaction. Please try again.'
    );

  /** "You paid": the split goes onto the transaction already added. */
  const handleAddSplit = (item) =>
    updateLinked(item, similar[item.id], {
      splitAmount: item.suggestion.splitAmount,
    });

  /** Changed on Splitwise: the linked transaction takes the new amounts. */
  const handleApplyChange = (item) => {
    const { amount, splitAmount } = splitwiseAmounts(item);
    return updateLinked(item, item.transactionId, {
      amount,
      ...(splitAmount > 0 || item.previous?.myPaid > 0 ? { splitAmount } : {}),
    });
  };

  const handleDeleteLinked = (item) =>
    run(
      item,
      async () => {
        await deleteTransactions(db, user.uid, [item.transactionId]);
        await removePending(db, user.uid, item.id);
      },
      'Could not delete the transaction. Please try again.'
    );

  const handleKeep = (item) =>
    run(
      item,
      () => keepPending(db, user.uid, item.id),
      'Could not update it. Please try again.'
    );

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
      for (const id of [item.id, ...(copies.get(item.id) || [])]) {
        await dismissPending(db, user.uid, id);
      }
    } catch (err) {
      console.error('Dismiss failed: ', err);
      showError('Could not dismiss it. Please try again.');
    }
  };

  // A paired Splitwise item shows on its email's card instead, and a copy
  // of an alert on the first email's card.
  const toReview = items.filter(
    (i) =>
      i.alert.kind === 'transaction' && !pairs.has(i.id) && !isCopy.has(i.id)
  );
  const changed = items.filter((i) => i.alert.kind === 'changed');
  const unrecognised = items.filter((i) => i.alert.kind === 'unrecognised');
  const ignored = items.filter((i) => i.alert.kind === 'ignored');

  const renderSuggestion = (item) => {
    const tx = withOverrides(item);
    const name = (id) => accountsById[id]?.name;
    const sw = splitFor(item);
    const split = sw ? sw.suggestion.splitAmount : tx.splitAmount || 0;
    // "You paid" on Splitwise, already added from the bank alert.
    const addSplit =
      isSplitwise(item) && tx.role === 'youPaid' && !!similar[item.id];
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
              {isSplitwise(item) && (
                <span className="font-medium text-primary">Splitwise · </span>
              )}
              {tx.notes || item.subject}
            </p>
          </div>
          <span className="shrink-0 text-body-sm text-on-surface-variant">
            {formatWhen(tx.date)}
          </span>
        </div>

        {(duplicates.has(item.id) ||
          copies.has(item.id) ||
          similar[item.id] ||
          tx.foreign ||
          sw) && (
          <div className="flex flex-wrap gap-2">
            {copies.has(item.id) && (
              <Badge icon="mail">
                Received in {copies.get(item.id).length + 1} emails (same
                transaction id)
              </Badge>
            )}
            {duplicates.has(item.id) && (
              <Badge icon="content_copy">
                Looks like the{' '}
                {formatWhen(
                  byId.get(duplicates.get(item.id))?.suggestion?.date ??
                    byId.get(duplicates.get(item.id))?.date
                )}{' '}
                alert: may be a duplicate
              </Badge>
            )}
            {sw && (
              <Badge icon="group">Split on Splitwise: {sw.description}</Badge>
            )}
            {similar[item.id] &&
              (addSplit ? (
                <Badge icon="history">
                  Matches a transaction already added
                </Badge>
              ) : (
                <Badge icon="history">Possibly already added</Badge>
              ))}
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
              onClick={() =>
                pick(item, 'sourceId', 'From', accountOptions(item))
              }
            />
          )}
          {tx.type !== 'Expense' && (
            <PickRow
              label={tx.type === 'Transfer' ? 'To' : 'Account'}
              value={name(tx.destinationId)}
              onClick={() =>
                pick(item, 'destinationId', 'To', accountOptions(item))
              }
            />
          )}
          <PickRow
            label={
              overrides[item.id]?.categoryId
                ? 'Category'
                : tx.categoryRemembered
                  ? 'Category (as last time)'
                  : tx.categoryGuessed
                    ? 'Category (guessed)'
                    : 'Category'
            }
            value={categoriesById[tx.categoryId]?.name}
            onClick={() =>
              pick(item, 'categoryId', 'Category', categoryOptions(tx.type))
            }
          />
          {split > 0 && (
            <div className="flex items-center justify-between gap-3 py-1.5">
              <span className="text-body-md text-on-surface-variant">
                Split (others' part)
              </span>
              <span className="text-body-md">{formatINR(split)}</span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <Button
            onClick={() =>
              setExpanded((e) => ({ ...e, [item.id]: !e[item.id] }))
            }
          >
            {expanded[item.id]
              ? 'Hide'
              : isSplitwise(item)
                ? 'Details'
                : 'Email'}
          </Button>
          <div className="flex gap-1">
            <Button onClick={() => handleDismiss(item)}>Dismiss</Button>
            <Button onClick={() => handleEdit(item)}>Edit</Button>
            {addSplit ? (
              <Button
                filled
                disabled={!tx.splitAmount || busy[item.id]}
                onClick={() => handleAddSplit(item)}
              >
                Add split to it
              </Button>
            ) : (
              <Button
                filled
                disabled={!isComplete(tx) || busy[item.id]}
                onClick={() => handleAdd(item)}
              >
                Add
              </Button>
            )}
          </div>
        </div>
        {expanded[item.id] && <EmailText item={item} />}
        {expanded[item.id] && sw && <EmailText item={sw} />}
      </div>
    );
  };

  /** An added Splitwise item edited or deleted on Splitwise since. */
  const renderChanged = (item) => {
    const before = item.previous
      ? splitwiseAmounts({ ...item, ...item.previous }).amount
      : null;
    const after = splitwiseAmounts(item).amount;
    const canApply = !item.deleted && item.currency === 'INR';
    return (
      <div
        key={item.id}
        className="rounded-m3-lg bg-surface-container-low p-4 space-y-1"
      >
        <div className="flex items-start justify-between gap-3">
          <p className="text-body-lg min-w-0 truncate">{item.description}</p>
          <span className="shrink-0 text-body-sm text-on-surface-variant">
            {formatWhen(item.date)}
          </span>
        </div>
        <p className="text-body-md text-on-surface-variant">
          {item.deleted
            ? 'Deleted on Splitwise. Your transaction is still there.'
            : `Now ${formatMoney(after, item.currency)}${
                before != null && before !== after
                  ? ` (was ${formatMoney(before, item.previous.currency || item.currency)})`
                  : ''
              }. Your transaction still has the old amounts.`}
        </p>
        <div className="flex items-center justify-between gap-2 pt-1">
          <Button
            onClick={() =>
              setExpanded((e) => ({ ...e, [item.id]: !e[item.id] }))
            }
          >
            {expanded[item.id] ? 'Hide' : 'Details'}
          </Button>
          <div className="flex gap-1">
            <Button disabled={busy[item.id]} onClick={() => handleKeep(item)}>
              Keep as is
            </Button>
            {item.deleted ? (
              <Button
                filled
                disabled={busy[item.id]}
                onClick={() => handleDeleteLinked(item)}
              >
                Delete it
              </Button>
            ) : (
              <Button
                filled
                disabled={!canApply || busy[item.id]}
                onClick={() => handleApplyChange(item)}
              >
                Update it
              </Button>
            )}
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
          Nothing to review. Imported bank alerts and Splitwise activity show up
          here.
        </EmptyState>
      )}

      {changed.length > 0 && (
        <>
          <SectionHeading>
            Changed on Splitwise ({changed.length})
          </SectionHeading>
          <div className="space-y-3">{changed.map(renderChanged)}</div>
        </>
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
