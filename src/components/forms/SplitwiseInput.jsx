import React from 'react';

export const SplitwiseInput = ({
  isSplit,
  onToggle,
  splitAmount,
  onAmountChange,
}) => {
  return (
    <div className="rounded-m3-md bg-surface-container-low px-4 py-3 space-y-3">
      <div className="flex items-center gap-4">
        <span className="material-symbols-outlined text-on-surface-variant">
          group
        </span>
        <span className="text-body-lg text-on-surface flex-grow">
          Add to Splitwise
        </span>
        <label className="m3-switch">
          <input
            type="checkbox"
            aria-label="Add to Splitwise"
            checked={isSplit}
            onChange={(e) => onToggle(e.target.checked)}
          />
          <span className="m3-slider"></span>
        </label>
      </div>
      {isSplit && (
        <input
          type="number"
          inputMode="decimal"
          step="0.01"
          value={splitAmount}
          onChange={(e) => onAmountChange(e.target.value)}
          className="w-full bg-transparent px-4 py-3 rounded-m3-xs border border-outline text-body-lg text-on-surface placeholder:text-on-surface-variant outline-none focus:border-primary focus:ring-1 focus:ring-primary"
          placeholder="Amount for others (on Splitwise)"
        />
      )}
    </div>
  );
};
