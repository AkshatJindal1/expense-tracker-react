import React from 'react';

// A tappable row that opens a picker (category, account, ...).
export const FormRow = ({
  icon,
  label,
  value,
  placeholder,
  onClick,
  error,
}) => (
  <button
    type="button"
    onClick={onClick}
    className={`w-full min-h-14 flex items-center gap-4 px-4 py-3 rounded-m3-md bg-surface-container-low text-left active:bg-surface-container ${
      error ? 'ring-2 ring-error' : ''
    }`}
  >
    <span className="material-symbols-outlined text-on-surface-variant">
      {icon}
    </span>
    <span className="text-body-lg text-on-surface">{label}</span>
    <span
      className={`ml-auto text-body-md truncate ${
        value ? 'text-on-surface' : 'text-on-surface-variant'
      }`}
    >
      {value || placeholder}
    </span>
    <span className="material-symbols-outlined text-on-surface-variant -mr-1">
      chevron_right
    </span>
  </button>
);
