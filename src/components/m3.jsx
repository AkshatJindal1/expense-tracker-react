import React from 'react';

// Small Material 3 building blocks shared by the pages.

export const IconButton = ({
  icon,
  label,
  onClick,
  disabled,
  className = 'text-on-surface-variant',
}) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    aria-label={label}
    title={label}
    className={`w-12 h-12 shrink-0 rounded-full flex items-center justify-center hover:bg-on-surface/10 disabled:opacity-40 ${className}`}
  >
    <span className="material-symbols-outlined">{icon}</span>
  </button>
);

/** Small top app bar: optional back button, title, trailing actions. */
export const TopAppBar = ({ title, onBack, children }) => (
  <header className="flex items-center h-16 -mx-2">
    {onBack ? (
      <IconButton
        icon="arrow_back"
        label="Back"
        onClick={onBack}
        className="text-on-surface"
      />
    ) : (
      <span className="w-2" />
    )}
    <h1 className="text-title-lg ml-1 flex-grow truncate">{title}</h1>
    {children}
  </header>
);

/** Contextual top app bar shown while selecting items. */
export const SelectionAppBar = ({ count, onCancel, onDelete }) => (
  <header className="flex items-center h-16 -mx-2 text-on-secondary-container">
    <IconButton
      icon="close"
      label="Cancel selection"
      onClick={onCancel}
      className="text-on-secondary-container"
    />
    <span className="text-title-lg ml-1 flex-grow">{count} selected</span>
    <IconButton
      icon="delete"
      label="Delete selected"
      onClick={onDelete}
      disabled={count === 0}
      className="text-error"
    />
  </header>
);

/** Sticky page header that tints while selecting. */
export const StickyHeader = ({ selecting, children }) => (
  <div
    className={`sticky top-0 z-10 px-4 transition-colors ${
      selecting ? 'bg-secondary-container' : 'bg-surface'
    }`}
  >
    {children}
  </div>
);

export const SectionHeading = ({ children }) => (
  <h2 className="text-label-lg text-on-surface-variant mt-4 mb-2 px-1">
    {children}
  </h2>
);

/**
 * A tappable row on a tonal surface: leading icon in a circle (a check
 * while selecting), headline, supporting text and a trailing slot.
 */
export const ListItemCard = ({
  icon,
  headline,
  supporting,
  trailing,
  isSelecting,
  isSelected,
  onClick,
}) => (
  <div
    onClick={onClick}
    className={`flex items-center gap-3 px-4 py-3 rounded-m3-md cursor-pointer transition-colors ${
      isSelected
        ? 'bg-secondary-container ring-2 ring-primary'
        : 'bg-surface-container-low active:bg-surface-container'
    }`}
  >
    <span
      className={`w-10 h-10 shrink-0 rounded-full flex items-center justify-center ${
        isSelected
          ? 'bg-primary text-on-primary'
          : 'bg-secondary-container text-on-secondary-container'
      }`}
    >
      <span className="material-symbols-outlined text-[20px]">
        {isSelecting ? (isSelected ? 'check' : 'radio_button_unchecked') : icon}
      </span>
    </span>
    <div className="flex-grow min-w-0">
      <p className="text-body-lg text-on-surface break-words">{headline}</p>
      {supporting && (
        <p className="text-body-sm text-on-surface-variant">{supporting}</p>
      )}
    </div>
    {trailing && <div className="text-right shrink-0">{trailing}</div>}
  </div>
);

/** Tonal text field with a label above the input, matching the form rows. */
export const TextField = ({ icon, label, error, className = '', ...input }) => (
  <div>
    <label
      className={`flex items-center gap-4 px-4 py-2 min-h-14 rounded-m3-md bg-surface-container-low ${
        error
          ? 'ring-2 ring-error'
          : 'focus-within:ring-2 focus-within:ring-primary'
      } ${className}`}
    >
      {icon && (
        <span className="material-symbols-outlined text-on-surface-variant">
          {icon}
        </span>
      )}
      <span className="flex-grow min-w-0">
        <span className="block text-label-md text-on-surface-variant">
          {label}
        </span>
        <input
          {...input}
          className="w-full bg-transparent outline-none text-body-lg text-on-surface placeholder:text-on-surface-variant/60"
        />
      </span>
    </label>
    {error && <p className="text-error text-body-sm px-4 mt-1">{error}</p>}
  </div>
);

/** Floating save/add button for pages without the navigation bar. */
export const PageFab = ({ icon, label, onClick }) => (
  <button onClick={onClick} aria-label={label} className="fab save-fab">
    <span className="material-symbols-outlined">{icon}</span>
  </button>
);

export const EmptyState = ({ icon, children }) => (
  <div className="mt-8 rounded-m3-lg bg-surface-container-low py-10 text-center text-on-surface-variant">
    <span className="material-symbols-outlined text-[32px]">{icon}</span>
    <p className="text-body-md mt-1">{children}</p>
  </div>
);
