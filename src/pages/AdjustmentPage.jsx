import React, { useState } from 'react';
import { FormRow } from '../components/forms/FormRow';
import { TextField, TopAppBar } from '../components/m3.jsx';
import { useAppData } from '../context/appData.js';

export const AdjustmentPage = ({ onBack, onSave }) => {
  const { accounts, openSelectionSheet } = useAppData();
  const [selectedAccount, setSelectedAccount] = useState(null);
  const [actualBalance, setActualBalance] = useState('');
  const [errors, setErrors] = useState({});

  const appBalance = selectedAccount ? selectedAccount.balance || 0 : 0;
  const difference =
    actualBalance !== '' ? parseFloat(actualBalance) - appBalance : 0;

  const validate = () => {
    const newErrors = {};
    if (!selectedAccount) newErrors.account = 'Please select an account.';
    if (actualBalance === '')
      newErrors.actualBalance = 'Please enter the actual balance.';
    return newErrors;
  };

  const handleAccountSelect = () => {
    const items = accounts.map((a) => ({
      value: a.id,
      label: a.name,
      subtext: a.type,
    }));
    openSelectionSheet(
      'Select Account',
      items,
      selectedAccount?.id,
      (value) => {
        const account = accounts.find((a) => a.id === value);
        setSelectedAccount(account);
        setActualBalance(''); // Reset input when a new account is selected
        if (errors.account) setErrors({ ...errors, account: '' });
      }
    );
  };

  const handleSave = () => {
    const newErrors = validate();
    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    if (difference === 0) return;
    onSave(selectedAccount.id, difference);
  };

  const formatINR = (value) =>
    value.toLocaleString('en-IN', { style: 'currency', currency: 'INR' });

  return (
    <div className="page active px-4 pb-8 text-on-surface min-h-screen">
      <TopAppBar title="Adjust balance" onBack={onBack} />
      <p className="text-body-md text-on-surface-variant px-1 mb-4">
        Enter what the account really holds. The difference is saved as an
        Income or Expense adjustment.
      </p>
      <div className="space-y-3">
        <FormRow
          icon="account_balance_wallet"
          label="Account"
          value={selectedAccount?.name}
          placeholder="Select account"
          onClick={handleAccountSelect}
          error={errors.account}
        />
        {errors.account && (
          <p className="text-error text-body-sm px-4 -mt-2">{errors.account}</p>
        )}

        {selectedAccount && (
          <>
            <div className="flex justify-between items-baseline px-4 py-3 rounded-m3-md bg-surface-container-low">
              <span className="text-body-md text-on-surface-variant">
                Balance in app
              </span>
              <span className="text-title-md tabular-nums">
                {formatINR(appBalance)}
              </span>
            </div>
            <TextField
              id="adj-actual-balance"
              icon="currency_rupee"
              label="Actual balance"
              type="number"
              inputMode="decimal"
              value={actualBalance}
              onChange={(e) => {
                setActualBalance(e.target.value);
                if (errors.actualBalance)
                  setErrors({ ...errors, actualBalance: '' });
              }}
              placeholder="Enter actual balance"
              error={errors.actualBalance}
            />
            <div className="flex justify-between items-baseline px-4 py-3 rounded-m3-md bg-secondary-container text-on-secondary-container">
              <span className="text-body-md">
                {difference > 0
                  ? 'Saved as income'
                  : difference < 0
                    ? 'Saved as expense'
                    : 'Difference'}
              </span>
              <span
                className={`text-title-md tabular-nums ${
                  difference > 0
                    ? 'text-green-700 dark:text-green-400'
                    : difference < 0
                      ? 'text-error'
                      : ''
                }`}
              >
                {formatINR(difference)}
              </span>
            </div>
          </>
        )}

        <button
          onClick={handleSave}
          disabled={!selectedAccount || difference === 0}
          className="w-full h-12 mt-2 rounded-full bg-primary text-on-primary text-label-lg disabled:bg-on-surface/10 disabled:text-on-surface/40"
        >
          Save adjustment
        </button>
      </div>
    </div>
  );
};
