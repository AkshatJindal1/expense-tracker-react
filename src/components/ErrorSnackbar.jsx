import React, { useEffect } from 'react';

// Material 3 snackbar, above the navigation bar.
export const ErrorSnackbar = ({ message, onClear }) => {
  useEffect(() => {
    if (message) {
      const timer = setTimeout(() => {
        onClear();
      }, 4000);
      return () => clearTimeout(timer);
    }
  }, [message, onClear]);

  return (
    <div
      id="error-snackbar"
      role="alert"
      className={`fixed bottom-24 left-4 right-4 max-w-md mx-auto flex items-center gap-3 bg-inverse-surface text-inverse-on-surface pl-4 pr-2 py-2 min-h-12 rounded-m3-xs shadow-m3-3 transition-all duration-300 ${
        message
          ? 'translate-y-0 opacity-100'
          : 'translate-y-4 opacity-0 pointer-events-none'
      }`}
    >
      <span className="material-symbols-outlined text-[20px] text-inverse-primary">
        error
      </span>
      <span className="text-body-md flex-grow py-1">{message}</span>
      <button
        onClick={onClear}
        aria-label="Dismiss"
        className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-inverse-on-surface/10"
      >
        <span className="material-symbols-outlined text-[20px]">close</span>
      </button>
    </div>
  );
};
