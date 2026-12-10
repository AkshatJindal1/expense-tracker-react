import React, { useState, useEffect, useMemo } from 'react';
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

export const AddTransactionPage = ({ onBack, onSave, onDelete }) => {
  const {
    accounts,
    categories,
    recentTransactions: transactions,
    openSelectionSheet,
  } = useAppData();
  const location = useLocation();
  const initialData = location.state?.initialData;
  const isEditing = !!initialData;

  const [txType, setTxType] = useState('Expense');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('');
  const [source, setSource] = useState('');
  const [destination, setDestination] = useState('');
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
        'category',
        (tx) => tx.type === 'Expense'
      ),
      Income: getTopItems(
        transactions,
        'category',
        (tx) => tx.type === 'Income'
      ),
      Transfer: getTopItems(
        transactions,
        'category',
        (tx) => tx.type === 'Transfer'
      ),
    };
  }, [transactions]);

  // Precompute top source accounts (from expenses/transfers)
  const topSources = useMemo(() => {
    return getTopItems(
      transactions,
      'source',
      (tx) => tx.type === 'Expense' || tx.type === 'Transfer'
    );
  }, [transactions]);

  // Precompute top destination accounts (from income/transfers)
  const topDestinations = useMemo(() => {
    return getTopItems(
      transactions,
      'destination',
      (tx) => tx.type === 'Income' || tx.type === 'Transfer'
    );
  }, [transactions]);

  useEffect(() => {
    if (initialData) {
      const isTransfer = initialData.type === 'Transfer';
      setTxType(initialData.type || 'Expense');
      setAmount(initialData.amount || '');
      setCategory(initialData.category || '');
      // On a Transfer, a missing side is the partner.
      setSource(initialData.source || (isTransfer ? PARTNER : ''));
      setDestination(initialData.destination || (isTransfer ? PARTNER : ''));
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
  }, [initialData]);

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
      if (other && !isJointAccount(accounts.find((a) => a.name === other))) {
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
      category,
      source: txType === 'Income' ? null : source,
      destination: txType === 'Expense' ? null : destination,
      date: new Date(`${date}T${time}`),
      notes,
      splitAmount: isSplit && !isJointSource ? parseFloat(splitAmount) || 0 : 0,
    };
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
      .map((c) => ({ value: c.name }))
      .sort((a, b) => a.value.localeCompare(b.value));

    const ordered = buildOrderedItems(allItems, topCategories[txType] || []);

    openSelectionSheet('Select Category', ordered, category, (value) => {
      setCategory(value);
      if (errors.category) setErrors({ ...errors, category: '' });
    });
  };

  const isJointSource =
    txType === 'Expense' &&
    isJointAccount(accounts.find((a) => a.name === source));
  const hasJointAccount = accounts.some(isJointAccount);
  const splitwisePreview =
    txType === 'Transfer'
      ? roundMoney(
          computeSplitwiseAmount(
            {
              type: txType,
              amount: parseFloat(amount) || 0,
              source,
              destination,
            },
            accounts
          )
        )
      : 0;

  const handleAccountSelect = (setter, currentValue, fieldName, isSource) => {
    const topKeys = isSource ? topSources : topDestinations;

    const accountItems = accounts
      .map((a) => ({
        value: a.name,
        subtext: isJointAccount(a) ? 'Joint Account' : '',
        subtextLeft: a.type,
        subtextRight: (a.balance || 0).toLocaleString('en-IN', {
          style: 'currency',
          currency: 'INR',
        }),
      }))
      .sort((a, b) => a.value.localeCompare(b.value));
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

  return (
    <div className="page p-4 active text-gray-800 dark:text-gray-200">
      <div className="flex justify-between items-center mb-4">
        <div className="flex items-center">
          <button onClick={onBack} className="material-symbols-outlined mr-2">
            arrow_back
          </button>
          <h1 className="text-2xl font-medium">
            {isEditing ? 'Edit Transaction' : 'Add Transaction'}
          </h1>
        </div>
        {isEditing && (
          <button
            onClick={() => onDelete(initialData.id)}
            className="text-red-600 dark:text-red-400 material-symbols-outlined"
          >
            delete
          </button>
        )}
      </div>

      <div className="flex justify-around border-b border-gray-200 dark:border-slate-700 mb-4">
        {['Expense', 'Income', 'Transfer'].map((type) => (
          <button
            key={type}
            onClick={() => handleTxTypeChange(type)}
            className={`tx-type-tab flex-1 pb-2 font-normal transition-colors ${
              txType === type
                ? 'active text-blue-600 dark:text-blue-400 border-b-2 border-blue-600 dark:border-blue-400'
                : 'text-gray-500 dark:text-gray-400'
            }`}
          >
            {type}
          </button>
        ))}
      </div>

      <div className="space-y-4">
        <AmountInput
          value={amount}
          onChange={(value) => {
            setAmount(value);
            if (errors.amount) setErrors({ ...errors, amount: '' });
          }}
          error={errors.amount}
        />
        {errors.amount && (
          <p className="text-red-600 dark:text-red-400 text-sm">
            {errors.amount}
          </p>
        )}

        <FormRow
          icon="category"
          label="Category"
          value={category}
          placeholder="Select Category"
          onClick={handleCategorySelect}
          error={errors.category}
        />
        {errors.category && (
          <p className="text-red-600 dark:text-red-400 text-sm">
            {errors.category}
          </p>
        )}

        {txType !== 'Income' && (
          <>
            <FormRow
              icon="call_made"
              label="Source"
              value={source}
              placeholder="Select Source"
              onClick={() =>
                handleAccountSelect(setSource, source, 'source', true)
              }
              error={errors.source}
            />
            {errors.source && (
              <p className="text-red-600 dark:text-red-400 text-sm">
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
              value={destination}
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
              <p className="text-red-600 dark:text-red-400 text-sm">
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
            <p className="text-red-600 dark:text-red-400 text-sm">
              {errors.date}
            </p>
          )}
          {errors.time && (
            <p className="text-red-600 dark:text-red-400 text-sm">
              {errors.time}
            </p>
          )}
        </div>

        <div>
          <label className="text-sm font-normal text-gray-700 dark:text-gray-300 mb-1 px-1">
            Notes
          </label>
          <div className="form-row p-0 bg-white dark:bg-slate-800 rounded-lg flex items-center">
            <span className="material-symbols-outlined p-3 text-gray-500 dark:text-gray-400">
              edit_note
            </span>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full bg-transparent p-3 outline-none placeholder-gray-500 dark:placeholder-gray-400"
              placeholder="Add a note..."
            ></textarea>
          </div>
        </div>
        {splitwisePreview !== 0 && (
          <div className="bg-white dark:bg-slate-800 p-3 rounded-lg flex items-center text-sm">
            <span className="material-symbols-outlined mr-3 text-gray-500 dark:text-gray-400">
              receipt_long
            </span>
            <span className="flex-grow">
              Splitwise{' '}
              {splitwisePreview > 0
                ? 'partner owes you'
                : 'you owe your partner'}
            </span>
            <span
              className={
                splitwisePreview > 0
                  ? 'text-green-600 dark:text-green-400'
                  : 'text-red-600 dark:text-red-400'
              }
            >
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

      <button
        onClick={handleSave}
        disabled={isSaving}
        className="fab save-fab bg-blue-600 dark:bg-blue-500 text-white"
      >
        {isSaving ? (
          <ButtonSpinner />
        ) : (
          <span className="material-symbols-outlined">save</span>
        )}
      </button>
    </div>
  );
};
