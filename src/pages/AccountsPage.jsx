import React, { useState, useMemo } from 'react';
import {
  EmptyState,
  IconButton,
  PageFab,
  SectionHeading,
  SelectionAppBar,
  StickyHeader,
  TopAppBar,
} from '../components/m3.jsx';
import { AccountCard } from '../components/AccountCard';
import { useAppData } from '../context/appData.js';

export const AccountsPage = ({ onBack, onAddNew, onEdit, onDelete }) => {
  const { allAccounts } = useAppData();
  const accounts = useMemo(
    () => allAccounts.filter((a) => !a.closed),
    [allAccounts]
  );
  const closedAccounts = useMemo(
    () => allAccounts.filter((a) => a.closed),
    [allAccounts]
  );
  const [isSelecting, setIsSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState(new Set());

  const groupedAccounts = useMemo(() => {
    return accounts.reduce((acc, account) => {
      const { type } = account;
      if (!acc[type]) acc[type] = [];
      acc[type].push(account);
      return acc;
    }, {});
  }, [accounts]);

  const handleCardClick = (account) => {
    if (isSelecting) {
      // The Splitwise account can't be deleted: splits are recorded on it.
      if (account.type === 'Splitwise') return;
      const newSelectedIds = new Set(selectedIds);
      if (newSelectedIds.has(account.id)) {
        newSelectedIds.delete(account.id);
      } else {
        newSelectedIds.add(account.id);
      }
      setSelectedIds(newSelectedIds);
    } else {
      onEdit(account);
    }
  };

  const toggleSelectionMode = () => {
    if (isSelecting) {
      setSelectedIds(new Set());
    }
    setIsSelecting(!isSelecting);
  };

  const handleDeleteSelected = () => {
    onDelete(Array.from(selectedIds));
    toggleSelectionMode();
  };

  const groups = Object.entries(groupedAccounts).sort(([typeA], [typeB]) =>
    typeA.localeCompare(typeB)
  );

  return (
    <div className="page active text-on-surface min-h-screen">
      <StickyHeader selecting={isSelecting}>
        {isSelecting ? (
          <SelectionAppBar
            count={selectedIds.size}
            onCancel={toggleSelectionMode}
            onDelete={handleDeleteSelected}
          />
        ) : (
          <TopAppBar title="Accounts" onBack={onBack}>
            <IconButton
              icon="checklist"
              label="Select accounts"
              onClick={toggleSelectionMode}
            />
          </TopAppBar>
        )}
      </StickyHeader>

      <div className="px-4 pb-24">
        {groups.length === 0 && (
          <EmptyState icon="account_balance_wallet">No accounts yet</EmptyState>
        )}
        {groups.map(([type, items]) => (
          <section key={type}>
            <SectionHeading>{type}</SectionHeading>
            <div className="space-y-2">
              {items.map((acc) => (
                <AccountCard
                  key={acc.id}
                  account={acc}
                  isSelecting={isSelecting}
                  isSelected={selectedIds.has(acc.id)}
                  onClick={handleCardClick}
                />
              ))}
            </div>
          </section>
        ))}
        {closedAccounts.length > 0 && (
          <section>
            <SectionHeading>Closed</SectionHeading>
            <div className="space-y-2 opacity-70">
              {closedAccounts.map((acc) => (
                <AccountCard
                  key={acc.id}
                  account={acc}
                  isSelecting={isSelecting}
                  isSelected={selectedIds.has(acc.id)}
                  onClick={handleCardClick}
                />
              ))}
            </div>
          </section>
        )}
      </div>

      {!isSelecting && (
        <PageFab icon="add" label="Add account" onClick={onAddNew} />
      )}
    </div>
  );
};
