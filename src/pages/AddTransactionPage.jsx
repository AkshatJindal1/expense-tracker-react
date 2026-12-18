import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { AmountInput } from '../components/forms/AmountInput';
import { DateTimeInputs } from '../components/forms/DatetimeInput';
import { FormRow } from '../components/forms/FormRow';
import { SplitwiseInput } from '../components/forms/SplitwiseInput';
import { ButtonSpinner } from '../components/ButtonSpinner.jsx';
import {
  PARTNER,
  computeSplitwiseAmount,
  isJointAccount,
  roundMoney,
} from '../lib/transactions.js';
import { useAppData } from '../context/appData.js';

const TOP_N = 5;

function getTopItems(transactions, field, filterFn) {
  const counts = {};
  transactions.forEach((tx) => {
    if (filterFn && !filterFn(tx)) return;
    const val = tx[field];
    if (val) counts[val] = (counts[val] || 0) + 1;
  });
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, TOP_N)
    .map(([val]) => val);
}

function buildOrderedItems(allItems, topKeys) {
  if (!topKeys.length) return allItems;
  const topSet = new Set(topKeys);
  const topItems = topKeys
    .filter((k) => allItems.find((i) => i.value === k))
    .map((k) => allItems.find((i) => i.value === k));
  const rest = allItems.filter((i) => !topSet.has(i.value));
  if (!topItems.length) return allItems;
  return [
    { value: 'Recent', disabled: true },
    ...topItems,
    { value: 'Others', disabled: true },
    ...rest,
  ];
}

/**
 * The add/edit form. As a page (phones), the transaction to edit comes in
 * the route state. `embedded` (wide screens: a side sheet or History's
 * details pane) takes it as `initialData`, shows Cancel/Save in place of
 * the floating button, and saves with Ctrl/Cmd+Enter, closes with Esc.
 * `prefill` (route state or prop) starts a new transaction from an imported
 * email (InboxPage): its fields, a JS `date`, and `pendingId`, which saving
 * passes on so the email is marked added.
 */
export const AddTransactionPage = ({
  onBack,
  onSave,
  onDelete,
  embedded = false,
  initialData: initialDataProp,
  prefill: prefillProp,
}) => {
  // Form state holds ids. Pickers offer open accounts and visible
  // categories; lookups use all, since an old transaction being edited may
  // refer to a closed account or hidden category.
  const {
    accounts: openAccounts,
    allAccounts: accounts,
    accountsById,
    categories,
    categoriesById,
    recentTransactions: transactions,
    openSelectionSheet,
  } = useAppData();
  const location = useLocation();
  const initialData = embedded ? initialDataProp : location.state?.initialData;
  const prefill = embedded ? prefillProp : location.state?.prefill;
  const isEditing = !!initialData;

  const [txType, setTxType] = useState('Expense');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState(''); // category id
  const [source, setSource] = useState(''); // account id or PARTNER
  const [destination, setDestination] = useState(''); // account id or PARTNER
  const accountName = (id) =>
    id === PARTNER ? PARTNER : (accountsById[id]?.name ?? '');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [notes, setNotes] = useState('');
  const [isSplit, setIsSplit] = useState(false);
  const [splitAmount, setSplitAmount] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [errors, setErrors] = useState({});

  // Precompute top categories per type
  const topCategories = useMemo(() => {
    return {
      Expense: getTopItems(
        transactions,
        'categoryId',
        (tx) => tx.type === 'Expense'
      ),
      Income: getTopItems(
        transactions,
        'categoryId',
        (tx) => tx.type === 'Income'
      ),
      Transfer: getTopItems(
        transactions,
        'categoryId',
        (tx) => tx.type === 'Transfer'
      ),
    };
  }, [transactions]);

  // Precompute top source accounts (from expenses/transfers)
  const topSources = useMemo(() => {
    return getTopItems(
      transactions,
      'sourceId',
      (tx) => tx.type === 'Expense' || tx.type === 'Transfer'
    );
  }, [transactions]);

  // Precompute top destination accounts (from income/transfers)
  const topDestinations = useMemo(() => {
    return getTopItems(
      transactions,
      'destinationId',
      (tx) => tx.type === 'Income' || tx.type === 'Transfer'
    );
  }, [transactions]);

  useEffect(() => {
    if (initialData) {
      const isTransfer = initialData.type === 'Transfer';
      setTxType(initialData.type || 'Expense');
      setAmount(initialData.amount || '');
      setCategory(initialData.categoryId || '');
      // On a Transfer, a missing side is the partner.
      setSource(initialData.sourceId || (isTransfer ? PARTNER : ''));
      setDestination(initialData.destinationId || (isTransfer ? PARTNER : ''));
      setNotes(initialData.notes || '');
      const d =
        initialData.date && initialData.date.seconds
          ? new Date(initialData.date.seconds * 1000)
          : new Date();
      setDate(d.toLocaleDateString('en-CA'));
      setTime(d.toTimeString().slice(0, 5));
      setIsSplit(initialData.splitAmount > 0);
      setSplitAmount(
        initialData.splitAmount > 0 ? initialData.splitAmount : ''
      );
    } else if (prefill) {
      // Sides the email couldn't tell are left for the user to pick.
      const d = prefill.date instanceof Date ? prefill.date : new Date();
      setTxType(prefill.type || 'Expense');
      setAmount(prefill.amount ?? '');
      setCategory(prefill.categoryId || '');
      setSource(prefill.sourceId || '');
      setDestination(prefill.destinationId || '');
      setNotes(prefill.notes || '');
      setDate(d.toLocaleDateString('en-CA'));
      setTime(d.toTimeString().slice(0, 5));
      setIsSplit(prefill.splitAmount > 0);
      setSplitAmount(prefill.splitAmount > 0 ? prefill.splitAmount : '');
    } else {
      const now = new Date();
      setTxType('Expense');
      setAmount('');
      setCategory('');
      setSource('');
      setDestination('');
      setNotes('');
      setDate(now.toLocaleDateString('en-CA'));
      setTime(now.toTimeString().slice(0, 5));
      setIsSplit(false);
      setSplitAmount('');
    }
  }, [initialData, prefill]);

  const validate = () => {
    const newErrors = {};
    if (!amount) newErrors.amount = 'Amount is required.';
    if (!date) newErrors.date = 'Date is required.';
    if (!time) newErrors.time = 'Time is required.';
    if (!category) newErrors.category = 'Category is required.';
    if (txType !== 'Income' && !source)
      newErrors.source = 'Source account is required.';
    if (txType !== 'Expense' && !destination)
      newErrors.destination = 'Destination account is required.';
    if (
      txType === 'Transfer' &&
      (source === PARTNER || destination === PARTNER)
    ) {
      const other = source === PARTNER ? destination : source;
      if (other && !isJointAccount(accountsById[other])) {
        newErrors[source === PARTNER ? 'destination' : 'source'] =
          'Partner transfers must go to or from a joint account.';
      }
    }
    return newErrors;
  };

  const handleTxTypeChange = (newType) => {
    if (newType === txType) return;
    setTxType(newType);
    setCategory('');
    setSource('');
    setDestination('');
    setIsSplit(false);
    setSplitAmount('');
  };

  const handleSave = async () => {
    const newErrors = validate();
    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    setIsSaving(true);
    // myShare and the Splitwise amount for joint accounts are derived when
    // saving (prepareTransaction), from the same rules as the preview below.
    const transactionData = {
      id: initialData?.id,
      type: txType,
      amount: parseFloat(amount),
      categoryId: category,
      sourceId: txType === 'Income' ? null : source,
      destinationId: txType === 'Expense' ? null : destination,
      date: new Date(`${date}T${time}`),
      notes,
      splitAmount: isSplit && !isJointSource ? parseFloat(splitAmount) || 0 : 0,
      // Kept through edits: tells this transaction's bank alert apart.
      txnRef: initialData ? initialData.txnRef : prefill?.txnRef,
    };
    if (!initialData && prefill?.pendingId) {
      transactionData.pendingId = prefill.pendingId;
      transactionData.rememberMerchant = prefill.rememberMerchant;
      transactionData.alsoPendingIds = prefill.alsoPendingIds;
    }
    try {
      await onSave(transactionData);
    } catch (error) {
      console.error('Error saving transaction:', error);
    } finally {
      setIsSaving(false);
    }
  };

  const handleCategorySelect = () => {
    const allItems = categories
      .filter((c) => c.transactionType === txType)
      .map((c) => ({ value: c.id, label: c.name }))
      .sort((a, b) => a.label.localeCompare(b.label));

    const ordered = buildOrderedItems(allItems, topCategories[txType] || []);

    openSelectionSheet('Select Category', ordered, category, (value) => {
      setCategory(value);
      if (errors.category) setErrors({ ...errors, category: '' });
    });
  };

  const isJointSource =
    txType === 'Expense' && isJointAccount(accountsById[source]);
  const hasJointAccount = accounts.some(isJointAccount);
  const splitwisePreview =
    txType === 'Transfer'
      ? roundMoney(
          computeSplitwiseAmount(
            {
              type: txType,
              amount: parseFloat(amount) || 0,
              sourceId: source,
              destinationId: destination,
            },
            accounts
          )
        )
      : 0;

  const handleAccountSelect = (setter, currentValue, fieldName, isSource) => {
    const topKeys = isSource ? topSources : topDestinations;

    const accountItems = openAccounts
      .map((a) => ({
        value: a.id,
        label: a.name,
        subtext: isJointAccount(a) ? 'Joint Account' : '',
        subtextLeft: a.type,
        subtextRight: (a.balance || 0).toLocaleString('en-IN', {
          style: 'currency',
          currency: 'INR',
        }),
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
    // The partner's own money can fund (or receive from) a joint account.
    const allItems =
      txType === 'Transfer' && hasJointAccount
        ? [
            { value: PARTNER, subtext: 'Money from or to your partner' },
            ...accountItems,
          ]
        : accountItems;

    const ordered = buildOrderedItems(allItems, topKeys);

    openSelectionSheet('Select Account', ordered, currentValue, (value) => {
      setter(value);
      if (errors[fieldName]) setErrors({ ...errors, [fieldName]: '' });
    });
  };

  // Embedded: Esc closes, Ctrl/Cmd+Enter saves, wherever the focus is,
  // unless a picker or dialog is open over the form.
  const keyHandler = useRef();
  keyHandler.current = (e) => {
    if (document.querySelector('.modal-overlay.visible')) return;
    if (e.key === 'Escape') onBack();
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !isSaving) {
      e.preventDefault();
      handleSave();
    }
  };
  useEffect(() => {
    if (!embedded) return undefined;
    const onKeyDown = (e) => keyHandler.current(e);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [embedded]);

  return (
    <div
      className={`page active px-4 pb-4 text-on-surface ${embedded ? 'lg:px-6' : ''}`}
    >
      {/* Material 3 small top app bar */}
      <header className="flex items-center h-16 -mx-2 mb-2">
        {embedded ? (
          <span className="w-2" />
        ) : (
          <button
            onClick={onBack}
            aria-label="Back"
            className="w-12 h-12 rounded-full flex items-center justify-center text-on-surface hover:bg-on-surface/10"
          >
            <span className="material-symbols-outlined">arrow_back</span>
          </button>
        )}
        <h1 className="text-title-lg ml-1 flex-grow">
          {isEditing ? 'Edit transaction' : 'Add transaction'}
        </h1>
        {isEditing && (
          <button
            onClick={() => onDelete(initialData.id)}
            aria-label="Delete transaction"
            className="w-12 h-12 rounded-full flex items-center justify-center text-error hover:bg-error/10"
          >
            <span className="material-symbols-outlined">delete</span>
          </button>
        )}
        {embedded && (
          <button
            onClick={onBack}
            aria-label="Close"
            title="Close (Esc)"
            className="w-12 h-12 rounded-full flex items-center justify-center text-on-surface-variant hover:bg-on-surface/10"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        )}
      </header>

      {/* Material 3 segmented button */}
      <div
        role="radiogroup"
        aria-label="Transaction type"
        className="flex h-10 mb-4 rounded-full border border-outline overflow-hidden"
      >
        {['Expense', 'Income', 'Transfer'].map((type, index) => {
          const selected = txType === type;
          return (
            <button
              key={type}
              role="radio"
              aria-checked={selected}
              onClick={() => handleTxTypeChange(type)}
              className={`flex-1 flex items-center justify-center gap-2 text-label-lg transition-colors ${
                index > 0 ? 'border-l border-outline' : ''
              } ${
                selected
                  ? 'bg-secondary-container text-on-secondary-container'
                  : 'text-on-surface hover:bg-on-surface/5'
              }`}
            >
              {selected && (
                <span className="material-symbols-outlined text-[18px]">
                  check
                </span>
              )}
              {type}
            </button>
          );
        })}
      </div>

      <div className="space-y-3">
        <AmountInput
          value={amount}
          onChange={(value) => {
            setAmount(value);
            if (errors.amount) setErrors({ ...errors, amount: '' });
          }}
          error={errors.amount}
        />
        {errors.amount && (
          <p className="text-error text-body-sm px-4 -mt-2">{errors.amount}</p>
        )}

        <FormRow
          icon="category"
          label="Category"
          value={categoriesById[category]?.name ?? ''}
          placeholder="Select Category"
          onClick={handleCategorySelect}
          error={errors.category}
        />
        {errors.category && (
          <p className="text-error text-body-sm px-4 -mt-2">
            {errors.category}
          </p>
        )}

        {txType !== 'Income' && (
          <>
            <FormRow
              icon="call_made"
              label="Source"
              value={accountName(source)}
              placeholder="Select Source"
              onClick={() =>
                handleAccountSelect(setSource, source, 'source', true)
              }
              error={errors.source}
            />
            {errors.source && (
              <p className="text-error text-body-sm px-4 -mt-2">
                {errors.source}
              </p>
            )}
          </>
        )}

        {txType !== 'Expense' && (
          <>
            <FormRow
              icon="call_received"
              label="Destination"
              value={accountName(destination)}
              placeholder="Select Destination"
              onClick={() =>
                handleAccountSelect(
                  setDestination,
                  destination,
                  'destination',
                  false
                )
              }
              error={errors.destination}
            />
            {errors.destination && (
              <p className="text-error text-body-sm px-4 -mt-2">
                {errors.destination}
              </p>
            )}
          </>
        )}

        <DateTimeInputs
          date={date}
          time={time}
          onDateChange={(value) => {
            setDate(value);
            if (errors.date) setErrors({ ...errors, date: '' });
          }}
          onTimeChange={(value) => {
            setTime(value);
            if (errors.time) setErrors({ ...errors, time: '' });
          }}
          dateError={errors.date}
          timeError={errors.time}
        />
        <div className="grid grid-cols-2 gap-4">
          {errors.date && (
            <p className="text-error text-body-sm px-4 -mt-2">{errors.date}</p>
          )}
          {errors.time && (
            <p className="text-error text-body-sm px-4 -mt-2">{errors.time}</p>
          )}
        </div>

        <div>
          <label className="flex items-start gap-4 px-4 py-3 rounded-m3-md bg-surface-container-low focus-within:ring-2 focus-within:ring-primary">
            <span className="material-symbols-outlined text-on-surface-variant mt-0.5">
              edit_note
            </span>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              aria-label="Notes"
              rows={2}
              className="w-full bg-transparent outline-none resize-none text-body-lg text-on-surface placeholder:text-on-surface-variant"
              placeholder="Add a note"
            ></textarea>
          </label>
        </div>
        {splitwisePreview !== 0 && (
          <div className="rounded-m3-md bg-secondary-container text-on-secondary-container px-4 py-3 flex items-center gap-4 text-body-md">
            <span className="material-symbols-outlined">receipt_long</span>
            <span className="flex-grow">
              Splitwise{' '}
              {splitwisePreview > 0
                ? 'partner owes you'
                : 'you owe your partner'}
            </span>
            <span className="text-label-lg">
              {Math.abs(splitwisePreview).toLocaleString('en-IN', {
                style: 'currency',
                currency: 'INR',
              })}
            </span>
          </div>
        )}
        {txType === 'Expense' && !isJointSource && (
          <SplitwiseInput
            isSplit={isSplit}
            onToggle={setIsSplit}
            splitAmount={splitAmount}
            onAmountChange={setSplitAmount}
          />
        )}
      </div>

      {embedded ? (
        <div className="flex items-center justify-end gap-2 mt-6">
          <span className="mr-auto text-body-sm text-on-surface-variant">
            Ctrl + Enter saves · Esc closes
          </span>
          <button
            onClick={onBack}
            className="h-10 px-5 rounded-full border border-outline text-label-lg text-primary hover:bg-primary/10"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={isSaving}
            className="h-10 px-6 rounded-full bg-primary text-on-primary text-label-lg hover:shadow-m3-1 disabled:opacity-60 flex items-center gap-2"
          >
            {isSaving && <ButtonSpinner />}
            Save
          </button>
        </div>
      ) : (
        <button
          onClick={handleSave}
          disabled={isSaving}
          aria-label="Save transaction"
          className="fab save-fab"
        >
          {isSaving ? (
            <ButtonSpinner />
          ) : (
            <span className="material-symbols-outlined">save</span>
          )}
        </button>
      )}
    </div>
  );
};
