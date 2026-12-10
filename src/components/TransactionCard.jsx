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
      ? 'text-green-600 dark:text-green-400'
      : tx.type === 'Transfer'
        ? 'text-gray-500 dark:text-gray-400'
        : 'text-red-600 dark:text-red-400';
  const sign = tx.type === 'Income' ? '+' : tx.type === 'Transfer' ? '' : '-';

  const accountName = tx.source || tx.destination;
  const account = accounts.find((acc) => acc.name === accountName);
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

  const bgColor = isSelected
    ? 'bg-blue-100 dark:bg-blue-900/50 border-blue-500 border'
    : 'bg-white dark:bg-slate-800';

  return (
    <div
      onClick={() => onClick(tx)}
      className={`transaction-card p-3 rounded-lg shadow-sm flex items-center transition-all ${isSelecting ? 'cursor-pointer' : ''} ${bgColor}`}
    >
      {isSelecting && (
        <span className="selection-indicator material-symbols-outlined mr-3 text-blue-600 dark:text-blue-400">
          {isSelected ? 'check_circle' : 'radio_button_unchecked'}
        </span>
      )}

      {/* Icon Column */}
      <div className="mr-3">
        <span className="material-symbols-outlined text-gray-500 dark:text-gray-400">
          {icon}
        </span>
      </div>

      {/* Details Column */}
      <div className="flex-grow min-w-0 text-gray-800 dark:text-gray-200">
        <p className="font-normal">{tx.category || 'Transaction'}</p>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {detailString}
        </p>
        {tx.notes && (
          <p className="text-xs text-gray-400 dark:text-gray-500 italic mt-1 break-words">
            "{tx.notes}"
          </p>
        )}
      </div>

      {/* Amount Column */}
      <div className="text-right ml-2 flex-shrink-0">
        <p className={`font-bold text-lg ${amountColor}`}>
          {sign}{' '}
          {amount.toLocaleString('en-IN', {
            style: 'currency',
            currency: 'INR',
          })}
        </p>
        {describeTransactionExtras(tx).map(({ label, amount: value }) => (
          <p
            key={label}
            className="font-bold text-xs text-gray-500 dark:text-gray-400"
          >
            ({label}:{' '}
            {value.toLocaleString('en-IN', {
              style: 'currency',
              currency: 'INR',
            })}
            )
          </p>
        ))}
      </div>
    </div>
  );
};
