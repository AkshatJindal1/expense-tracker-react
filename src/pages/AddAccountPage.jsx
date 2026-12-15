import React, { useState } from 'react';
import { FormRow } from '../components/forms/FormRow';
import {
  IconButton,
  PageFab,
  TextField,
  TopAppBar,
} from '../components/m3.jsx';
import { useLocation } from 'react-router-dom';
import { useAppData } from '../context/appData.js';
import { parseLast4, parseSharePercent } from '../lib/transactions.js';

export const AddAccountPage = ({ onSave, onBack, onDelete, onSetClosed }) => {
  const { openSelectionSheet } = useAppData();
  const location = useLocation();
  const initialData = location.state?.initialData;
  const isEditing = !!initialData;

  const [name, setName] = useState(initialData?.name || '');
  const [type, setType] = useState(initialData?.type || '');
  const [initialBalance, setInitialBalance] = useState(
    initialData?.balance || '0'
  );
  const [isJoint, setIsJoint] = useState(false);
  const [sharePercent, setSharePercent] = useState('50');
  const [last4Text, setLast4Text] = useState(
    (initialData?.last4 || []).join(', ')
  );
  const [errors, setErrors] = useState({});

  const share = parseSharePercent(sharePercent);
  const isSplitwise = initialData?.type === 'Splitwise';
  // Bank alert emails name accounts and cards by their last 4 digits.
  const usesLast4 = type === 'Bank' || type === 'Credit Card';
  const last4 = parseLast4(usesLast4 ? last4Text : '');
  const canClose =
    isEditing && Math.round((initialData.balance || 0) * 100) === 0;

  const validate = () => {
    const newErrors = {};
    if (!name) newErrors.name = 'Account name is required.';
    if (!type) newErrors.type = 'Account type is required.';
    if (!isEditing && isJoint) {
      if (share.error) newErrors.share = share.error;
    }
    if (last4.error) newErrors.last4 = last4.error;
    return newErrors;
  };

  const handleSave = () => {
    const newErrors = validate();
    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    const accountData = {
      id: initialData?.id,
      name,
      type,
      last4: last4.last4,
    };
    // Balance and joint status are only set on creation. A joint account holds
    // its real balance; myShare is the user's part of its spending.
    if (!isEditing) {
      accountData.balance = parseFloat(initialBalance) || 0;
      if (isJoint) {
        accountData.myShare = share.myShare;
      }
    }
    onSave(accountData);
  };

  return (
    <div className="page active px-4 pb-24 text-on-surface">
      <TopAppBar
        title={isEditing ? 'Edit account' : 'Add account'}
        onBack={onBack}
      >
        {isEditing && !isSplitwise && (
          <IconButton
            icon="delete"
            label="Delete account"
            onClick={() => onDelete(initialData.id)}
            className="text-error"
          />
        )}
      </TopAppBar>
      <div className="space-y-3">
        <TextField
          icon="badge"
          label="Name"
          type="text"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (errors.name) setErrors({ ...errors, name: '' });
          }}
          placeholder="e.g. HDFC Savings"
          error={errors.name}
        />
        <FormRow
          icon="category"
          label="Type"
          value={type}
          placeholder="Select type"
          onClick={() => {
            // The app has one Splitwise account, found by its type, so the
            // type is never offered and that account's type can't change.
            if (isSplitwise) return;
            openSelectionSheet(
              'Account type',
              ['Bank', 'Credit Card', 'Wallet'],
              type,
              setType
            );
            if (errors.type) setErrors({ ...errors, type: '' });
          }}
          error={errors.type}
        />
        {errors.type && (
          <p className="text-error text-body-sm px-4 -mt-2">{errors.type}</p>
        )}
        {usesLast4 && (
          <TextField
            icon="pin"
            label="Last 4 digits (optional)"
            type="text"
            inputMode="numeric"
            value={last4Text}
            onChange={(e) => {
              setLast4Text(e.target.value);
              if (errors.last4) setErrors({ ...errors, last4: '' });
            }}
            placeholder="e.g. 1234, 5678"
            error={errors.last4}
          />
        )}
        {usesLast4 && !errors.last4 && (
          <p className="text-body-sm text-on-surface-variant px-4 -mt-1">
            Account and card numbers as they appear in bank alerts, to match
            imported emails.
          </p>
        )}
        {!isEditing && (
          <div className="flex items-center gap-4 px-4 py-3 rounded-m3-md bg-surface-container-low">
            <span className="material-symbols-outlined text-on-surface-variant">
              group
            </span>
            <span className="flex-grow">
              <span className="block text-body-lg">Joint account</span>
              <span className="block text-body-sm text-on-surface-variant">
                Shared with your partner. Enter the real balance.
              </span>
            </span>
            <label className="m3-switch shrink-0">
              <input
                type="checkbox"
                aria-label="Joint account"
                checked={isJoint}
                onChange={(e) => setIsJoint(e.target.checked)}
              />
              <span className="m3-slider"></span>
            </label>
          </div>
        )}
        {!isEditing && isJoint && (
          <TextField
            icon="percent"
            label="Your share"
            type="number"
            inputMode="decimal"
            min="1"
            max="99"
            value={sharePercent}
            onChange={(e) => {
              setSharePercent(e.target.value);
              if (errors.share) setErrors({ ...errors, share: '' });
            }}
            placeholder="50"
            error={errors.share}
          />
        )}
        {!isEditing && isJoint && share.myShare && (
          <p className="text-body-sm text-on-surface-variant px-4 -mt-1">
            Analytics count {Math.round(share.myShare * 10000) / 100}% of this
            account&apos;s spending and income. When either of you adds money,
            the other&apos;s part goes on Splitwise.
          </p>
        )}
        {!isEditing && (
          <TextField
            icon="currency_rupee"
            label="Opening balance"
            type="number"
            inputMode="decimal"
            value={initialBalance}
            onChange={(e) => setInitialBalance(e.target.value)}
            placeholder="0"
          />
        )}
      </div>
      {isEditing && !isSplitwise && (
        <div className="mt-6 rounded-m3-lg bg-surface-container-low px-4 py-3 flex items-center gap-4">
          <span className="material-symbols-outlined text-on-surface-variant">
            {initialData.closed ? 'unarchive' : 'archive'}
          </span>
          <span className="flex-grow">
            <span className="block text-body-lg">
              {initialData.closed ? 'Closed account' : 'Close account'}
            </span>
            <span className="block text-body-sm text-on-surface-variant">
              {initialData.closed
                ? 'Hidden from pickers and the home page. Reopen to use it again.'
                : canClose
                  ? 'Hide it from pickers and the home page. Its transactions stay.'
                  : 'Bring the balance to zero first (Adjust balances).'}
            </span>
          </span>
          <button
            type="button"
            disabled={!initialData.closed && !canClose}
            onClick={() => onSetClosed(initialData.id, !initialData.closed)}
            className="h-10 px-4 shrink-0 rounded-full bg-secondary-container text-on-secondary-container text-label-lg disabled:opacity-40"
          >
            {initialData.closed ? 'Reopen' : 'Close'}
          </button>
        </div>
      )}
      <PageFab icon="save" label="Save account" onClick={handleSave} />
    </div>
  );
};
