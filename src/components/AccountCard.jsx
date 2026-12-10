import React from 'react';
import { isJointAccount, myShareOfBalance } from '../lib/transactions.js';
import { ListItemCard } from './m3.jsx';

const formatINR = (value) =>
  (value || 0).toLocaleString('en-IN', { style: 'currency', currency: 'INR' });

const accountTypeIcons = {
  Bank: 'account_balance',
  'Credit Card': 'credit_card',
  Wallet: 'account_balance_wallet',
  Splitwise: 'receipt_long',
};

export const AccountCard = ({ account, isSelecting, isSelected, onClick }) => {
  const isJoint = isJointAccount(account);
  const balance = account.balance || 0;
  return (
    <ListItemCard
      icon={accountTypeIcons[account.type] || 'credit_score'}
      headline={account.name}
      supporting={`${account.type}${isJoint ? ' · Joint' : ''}`}
      isSelecting={isSelecting}
      isSelected={isSelected}
      onClick={() => onClick(account)}
      trailing={
        <>
          <p
            className={`text-title-sm tabular-nums ${balance < 0 ? 'text-error' : 'text-on-surface'}`}
          >
            {formatINR(balance)}
          </p>
          {isJoint && (
            <p className="text-label-sm text-on-surface-variant">
              Your share {formatINR(myShareOfBalance(account))}
            </p>
          )}
        </>
      }
    />
  );
};
