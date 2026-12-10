import React from 'react';

// Material 3 styled amount field: the amount is the main thing on the form,
// so it is shown large.
export const AmountInput = ({ value, onChange, error }) => (
  <div
    className={`rounded-m3-lg bg-surface-container-low px-4 pt-3 pb-2 ${
      error
        ? 'ring-2 ring-error'
        : 'focus-within:ring-2 focus-within:ring-primary'
    }`}
  >
    <label
      htmlFor="tx-amount"
      className="text-label-md text-on-surface-variant"
    >
      Amount
    </label>
    <div className="flex items-baseline gap-2">
      <span className="text-headline-md text-on-surface-variant">₹</span>
      <input
        id="tx-amount"
        type="number"
        inputMode="decimal"
        step="0.01"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full min-w-0 bg-transparent outline-none text-display-sm text-on-surface placeholder:text-on-surface-variant/40"
        placeholder="0"
        required
      />
    </div>
  </div>
);
