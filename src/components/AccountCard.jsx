import React from 'react';
import { isJointAccount, myShareOfBalance } from '../lib/transactions.js';

const formatINR = (value) =>
  (value || 0).toLocaleString('en-IN', { style: 'currency', currency: 'INR' });

export const AccountCard = ({ account, isSelecting, isSelected, onClick }) => {
  const accountTypeIcons = {
    Bank: 'account_balance',
    'Credit Card': 'credit_card',
    Wallet: 'account_balance_wallet',
    Splitwise: 'receipt_long',
  };
  const isJoint = isJointAccount(account);
  const icon = accountTypeIcons[account.type] || 'credit_score';
  const bgColor = isSelected
    ? 'bg-blue-100 dark:bg-blue-900/50 border-blue-500 border'
    : 'bg-white dark:bg-slate-800';

  return (
    <div
      onClick={() => onClick(account)}
      className={`account-card p-3 rounded-lg shadow-sm flex items-center transition-all ${isSelecting ? 'cursor-pointer' : ''} ${bgColor}`}
    >
      {isSelecting && (
        <span className="selection-indicator material-symbols-outlined mr-3 text-blue-600 dark:text-blue-400">
          {isSelected ? 'check_circle' : 'radio_button_unchecked'}
        </span>
      )}
      <span className="material-symbols-outlined mr-3 text-gray-500 dark:text-gray-400">
        {icon}
      </span>
      <div className="flex-grow text-gray-800 dark:text-gray-200">
        <p className="font-normal">{account.name}</p>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {account.type}
          {isJoint && ' · Joint'}
        </p>
      </div>
      <div className="text-right ml-2">
        <p className="text-sm italic text-gray-500 dark:text-gray-400">
          {formatINR(account.balance)}
        </p>
        {isJoint && (
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Your share {formatINR(myShareOfBalance(account))}
          </p>
        )}
      </div>
    </div>
  );
};
