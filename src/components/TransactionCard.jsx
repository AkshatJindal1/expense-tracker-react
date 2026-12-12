import React from 'react';
import { PARTNER, describeTransactionExtras } from '../lib/transactions.js';

// It's good practice to define this map outside the component
const accountTypeIcons = {
  Bank: 'account_balance',
  'Credit Card': 'credit_card',
  Wallet: 'account_balance_wallet',
  Splitwise: 'receipt_long',
  Default: 'credit_score',
};

export const TransactionCard = ({
  transaction,
  isSelecting,
  isSelected,
  onClick,
  accounts = [],
}) => {
  const tx = transaction;

  const amountColor =
    tx.type === 'Income'
      ? 'text-green-700 dark:text-green-400'
      : tx.type === 'Transfer'
        ? 'text-on-surface-variant'
        : 'text-error';
  const sign = tx.type === 'Income' ? '+' : tx.type === 'Transfer' ? '' : '-';

  // Names (tx.source, ...) are joined in by the caller (joinTransaction).
  const accountId = tx.sourceId || tx.destinationId;
  const account = accounts.find((acc) => acc.id === accountId);
  const icon = account
    ? accountTypeIcons[account.type] || accountTypeIcons.Default
    : accountTypeIcons.Default;

  let detailString = '';
  if (tx.type === 'Transfer') {
    detailString = `${tx.source ?? PARTNER} → ${tx.destination ?? PARTNER}`;
  } else if (tx.type === 'Expense') {
    detailString = tx.source;
  } else {
    detailString = tx.destination;
  }
  const amount = tx.amount;

  const formatINR = (value) =>
    value.toLocaleString('en-IN', { style: 'currency', currency: 'INR' });

  return (
    <div
      onClick={() => onClick(tx)}
      className={`transaction-card flex items-center gap-3 px-4 py-3 rounded-m3-md transition-colors ${
        isSelected
          ? 'bg-secondary-container ring-2 ring-primary'
          : 'bg-surface-container-low active:bg-surface-container'
      }`}
    >
      {/* Leading icon; a check mark while selecting */}
      <span
        className={`w-10 h-10 shrink-0 rounded-full flex items-center justify-center ${
          isSelected
            ? 'bg-primary text-on-primary'
            : 'bg-secondary-container text-on-secondary-container'
        }`}
      >
        <span className="material-symbols-outlined text-[20px]">
          {isSelecting
            ? isSelected
              ? 'check'
              : 'radio_button_unchecked'
            : icon}
        </span>
      </span>

      <div className="flex-grow min-w-0">
        <p className="text-body-lg text-on-surface break-words">
          {tx.category || 'Transaction'}
        </p>
        <p className="text-body-sm text-on-surface-variant break-words">
          {detailString}
        </p>
        {tx.archived ? (
          <p className="text-body-sm text-on-surface-variant mt-0.5 flex items-center gap-1">
            <span className="material-symbols-outlined text-[16px]">
              inventory_2
            </span>
            {tx.notes}
          </p>
        ) : (
          tx.notes && (
            <p className="text-body-sm text-on-surface-variant italic mt-0.5 break-words">
              {tx.notes}
            </p>
          )
        )}
      </div>

      <div className="text-right shrink-0 max-w-[40%]">
        <p
          className={`text-title-md tabular-nums whitespace-nowrap ${amountColor}`}
        >
          {sign}
          {sign && ' '}
          {formatINR(amount)}
        </p>
        {describeTransactionExtras(tx).map(({ label, amount: value }) => (
          <p key={label} className="text-label-sm text-on-surface-variant">
            {label}: {formatINR(value)}
          </p>
        ))}
      </div>
    </div>
  );
};
