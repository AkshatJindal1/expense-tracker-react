import React from 'react';

// It's good practice to define this map outside the component
const accountTypeIcons = {
  Bank: 'account_balance',
  'Credit Card': 'credit_card',
  Wallet: 'account_balance_wallet',
  Splitwise: 'receipt_long',
  Default: 'credit_score', // Fallback icon
};

export const TransactionCard = ({
  transaction,
  isSelecting,
  isSelected,
  onClick,
  // Make sure to pass the accounts array as a prop
  accounts = [],
}) => {
  const tx = transaction;

  // Determine amount color and sign
  const amountColor =
    tx.type === 'Income'
      ? 'text-green-600 dark:text-green-400'
      : tx.type === 'Transfer'
        ? 'text-gray-500 dark:text-gray-400'
        : 'text-red-600 dark:text-red-400';
  const sign = tx.type === 'Income' ? '+' : tx.type === 'Transfer' ? '' : '-';

  // Determine the primary account name and icon
  const accountName = tx.source || tx.destination;
  const account = accounts.find((acc) => acc.name === accountName);
  const icon = account
    ? accountTypeIcons[account.type] || accountTypeIcons.Default
    : accountTypeIcons.Default;

  // Determine the detail string (Source → Destination, etc.)
  let detailString = '';
  if (tx.type === 'Transfer') {
    detailString = `${tx.source} → ${tx.destination}`;
  } else if (tx.type === 'Expense') {
    detailString = tx.source;
  } else {
    detailString = tx.destination;
  }

  // Determine background color for selection mode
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
      <div className="flex-grow text-gray-800 dark:text-gray-200">
        <p className="font-normal">{tx.category || 'Transaction'}</p>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {detailString}
        </p>
        {tx.notes && (
          <p className="text-xs text-gray-400 dark:text-gray-500 italic mt-1 truncate">
            "{tx.notes}"
          </p>
        )}
      </div>

      {/* Amount Column */}
      <div className="text-right ml-2 flex-shrink-0">
        <p className={`font-bold text-lg ${amountColor}`}>
          {sign}{' '}
          {tx.amount.toLocaleString('en-IN', {
            style: 'currency',
            currency: 'INR',
          })}
        </p>
        {tx.splitAmount > 0 && (
          <p className="font-bold text-xs text-gray-500 dark:text-gray-400">
            (Split:{' '}
            {tx.splitAmount.toLocaleString('en-IN', {
              style: 'currency',
              currency: 'INR',
            })}
            )
          </p>
        )}
      </div>
    </div>
  );
};
