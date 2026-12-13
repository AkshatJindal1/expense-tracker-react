import React from 'react';

// Material 3 modal side sheet for wide screens: slides over the page from
// the right, behind a scrim that closes it.
export const SideSheet = ({ label, onClose, children }) => (
  <div className="fixed inset-0 z-40" role="presentation">
    <button
      type="button"
      aria-label="Close"
      onClick={onClose}
      className="absolute inset-0 w-full h-full bg-scrim/30 cursor-default"
    />
    <div
      role="dialog"
      aria-modal="true"
      aria-label={label}
      className="side-sheet absolute inset-y-0 right-0 w-[440px] max-w-full overflow-y-auto rounded-l-m3-xl bg-surface-container-low shadow-m3-3"
    >
      {children}
    </div>
  </div>
);
