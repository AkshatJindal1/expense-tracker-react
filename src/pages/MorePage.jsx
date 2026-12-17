import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ThemeToggle } from '../components/ThemeToggle';
import { TopAppBar } from '../components/m3.jsx';
import { useAppData } from '../context/appData.js';

// Google profile photo from sign-in, or the first initial if there is none
// or it fails to load.
const Avatar = ({ photoURL, name }) => {
  const [failed, setFailed] = useState(false);
  if (photoURL && !failed) {
    return (
      <img
        src={photoURL}
        alt=""
        // Google's image host can refuse requests that send a referrer.
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-12 h-12 rounded-full object-cover bg-surface-container-high"
      />
    );
  }
  return (
    <span className="w-12 h-12 rounded-full bg-primary-container text-on-primary-container flex items-center justify-center text-title-lg">
      {name.charAt(0).toUpperCase()}
    </span>
  );
};

const Row = ({ icon, label, supporting, onClick, danger }) => (
  <button
    type="button"
    onClick={onClick}
    className={`w-full flex items-center gap-4 px-4 py-3 min-h-14 text-left active:bg-surface-container ${
      danger ? 'text-error' : 'text-on-surface'
    }`}
  >
    <span
      className={`material-symbols-outlined ${danger ? '' : 'text-on-surface-variant'}`}
    >
      {icon}
    </span>
    <span className="flex-grow">
      <span className="block text-body-lg">{label}</span>
      {supporting && (
        <span className="block text-body-sm text-on-surface-variant">
          {supporting}
        </span>
      )}
    </span>
    {!danger && (
      <span className="material-symbols-outlined text-on-surface-variant">
        chevron_right
      </span>
    )}
  </button>
);

export const MorePage = ({ onSignOut }) => {
  const navigate = useNavigate();
  const { user } = useAppData();
  const name = user?.displayName || user?.email?.split('@')[0] || '';

  return (
    <div className="page active px-4 pb-4 text-on-surface min-h-screen">
      <TopAppBar title="More" />

      {user && (
        <div className="flex items-center gap-4 px-1 mb-4">
          <Avatar photoURL={user.photoURL} name={name} />
          <span className="min-w-0">
            <span className="block text-title-md truncate">{name}</span>
            <span className="block text-body-sm text-on-surface-variant truncate">
              {user.email}
            </span>
          </span>
        </div>
      )}

      <div className="rounded-m3-lg bg-surface-container-low overflow-hidden divide-y divide-outline-variant/60">
        <Row
          icon="account_balance_wallet"
          label="Accounts"
          supporting="Add, rename or remove accounts"
          onClick={() => navigate('/accounts')}
        />
        <Row
          icon="category"
          label="Categories"
          supporting="Expense, income and transfer categories"
          onClick={() => navigate('/categories')}
        />
        <Row
          icon="tune"
          label="Adjust balances"
          supporting="Match an account to its real balance"
          onClick={() => navigate('/adjustment')}
        />
        <Row
          icon="inventory_2"
          label="Clean up"
          supporting="Archive old transactions, close unused accounts"
          onClick={() => navigate('/clean-up')}
        />
        <Row
          icon="inbox"
          label="Inbox"
          supporting="Imported bank alerts to review"
          onClick={() => navigate('/inbox')}
        />
        <Row
          icon="forward_to_inbox"
          label="Email import"
          supporting="Gmail accounts that send bank alerts"
          onClick={() => navigate('/email-import')}
        />
        <Row
          icon="group"
          label="Splitwise"
          supporting="Bring Splitwise expenses to the Inbox"
          onClick={() => navigate('/splitwise')}
        />
      </div>

      <h2 className="text-label-lg text-on-surface-variant mt-6 mb-2 px-1">
        Appearance
      </h2>
      <ThemeToggle />

      <div className="mt-6 rounded-m3-lg bg-surface-container-low overflow-hidden">
        <Row icon="logout" label="Sign out" onClick={onSignOut} danger />
      </div>
    </div>
  );
};
