import React, { useState, useEffect } from 'react';
import { BottomSheetHandle } from './BottomSheetHandle';
import { EMPTY_FILTERS } from '../lib/transactions.js';

// Material 3 filter chip: outlined, tonal with a check when selected.
export const FilterChip = ({ selected, onClick, children }) => (
  <button
    type="button"
    aria-pressed={selected}
    onClick={onClick}
    className={`h-8 px-3 inline-flex items-center gap-2 rounded-m3-sm text-label-lg border transition-colors ${
      selected
        ? 'bg-secondary-container text-on-secondary-container border-transparent'
        : 'border-outline text-on-surface-variant hover:bg-on-surface/5'
    }`}
  >
    {selected && (
      <span className="material-symbols-outlined text-[18px] -ml-1">check</span>
    )}
    {children}
  </button>
);

const DateField = ({ label, value, onChange }) => (
  <label className="block">
    <span className="text-label-md text-on-surface-variant">{label}</span>
    <input
      type="date"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="mt-1 w-full min-w-0 h-12 px-3 rounded-m3-xs border border-outline bg-transparent text-body-lg text-on-surface outline-none focus:border-primary focus:ring-1 focus:ring-primary [color-scheme:light] dark:[color-scheme:dark]"
    />
  </label>
);

export const FilterSheet = ({
  isOpen,
  onClose,
  filters,
  setFilters,
  accounts,
}) => {
  const [accountChipsExpanded, setAccountChipsExpanded] = useState(false);
  const [localFilters, setLocalFilters] = useState(filters);

  useEffect(() => {
    if (isOpen) {
      setLocalFilters(filters);
    } else {
      setAccountChipsExpanded(false);
    }
  }, [isOpen, filters]);

  if (!isOpen) return null;

  const handleApply = () => {
    setFilters(localFilters);
    onClose();
  };

  const handleReset = () => {
    setLocalFilters(EMPTY_FILTERS);
    setFilters(EMPTY_FILTERS);
    onClose();
  };

  const toggle = (key, value) =>
    setLocalFilters((prev) => ({
      ...prev,
      [key]: prev[key].includes(value)
        ? prev[key].filter((v) => v !== value)
        : [...prev[key], value],
    }));

  const accountsToShow =
    accountChipsExpanded || accounts.length <= 6
      ? accounts
      : accounts.slice(0, 6);

  return (
    <div className="modal-overlay visible z-50" onClick={onClose}>
      <div className="bottom-sheet" onClick={(e) => e.stopPropagation()}>
        <BottomSheetHandle />
        <h3 className="text-title-lg text-center mb-4">Filters</h3>

        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3">
            <DateField
              label="From"
              value={localFilters.startDate}
              onChange={(v) => setLocalFilters((p) => ({ ...p, startDate: v }))}
            />
            <DateField
              label="To"
              value={localFilters.endDate}
              onChange={(v) => setLocalFilters((p) => ({ ...p, endDate: v }))}
            />
          </div>

          <div>
            <p className="text-title-sm mb-2">Type</p>
            <div className="flex flex-wrap gap-2">
              {['Expense', 'Income', 'Transfer'].map((type) => (
                <FilterChip
                  key={type}
                  selected={localFilters.type.includes(type)}
                  onClick={() => toggle('type', type)}
                >
                  {type}
                </FilterChip>
              ))}
            </div>
          </div>

          <div>
            <p className="text-title-sm mb-2">Account</p>
            <div className="flex flex-wrap gap-2">
              {accountsToShow.map((acc) => (
                <FilterChip
                  key={acc.id}
                  selected={localFilters.account.includes(acc.name)}
                  onClick={() => toggle('account', acc.name)}
                >
                  {acc.name}
                </FilterChip>
              ))}
              {!accountChipsExpanded && accounts.length > 6 && (
                <button
                  type="button"
                  onClick={() => setAccountChipsExpanded(true)}
                  className="h-8 px-3 rounded-full text-label-lg text-primary hover:bg-primary/10"
                >
                  {accounts.length - 6} more
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 mt-6">
          <button
            onClick={handleReset}
            className="h-10 px-4 rounded-full text-label-lg text-primary hover:bg-primary/10"
          >
            Reset
          </button>
          <button
            onClick={handleApply}
            className="h-10 px-6 rounded-full text-label-lg bg-primary text-on-primary hover:shadow-m3-1"
          >
            Apply
          </button>
        </div>
      </div>
    </div>
  );
};
