import React from 'react';

// Material 3 basic dialog.
export const ConfirmationModal = ({ config, onConfirm, onCancel }) => {
  if (!config.isOpen) return null;

  return (
    <div className="modal-overlay visible z-50" onClick={onCancel}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        onClick={(e) => e.stopPropagation()}
        className="bg-surface-container-high text-on-surface rounded-m3-xl p-6 w-11/12 max-w-sm shadow-m3-3"
      >
        <h3 id="confirm-title" className="text-headline-sm mb-4">
          {config.title}
        </h3>
        <p className="text-body-md text-on-surface-variant mb-6">
          {config.message}
        </p>
        <div className="flex justify-end gap-2">
          <button
            onClick={onCancel}
            className="h-10 px-3 rounded-full text-label-lg text-primary hover:bg-primary/10"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className="h-10 px-6 rounded-full text-label-lg bg-error text-on-error hover:shadow-m3-1"
          >
            {config.confirmText || 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  );
};
