import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { NAV_ITEMS } from './navItems.js';

// Material 3 navigation rail for wide screens (lg: and up), in place of the
// bottom navigation bar. The Add button sits at its top.
export const NavigationRail = ({ onAddTransaction }) => {
  const location = useLocation();
  // While Add is open as a sheet, the page behind it stays the active tab.
  const path = location.state?.background?.pathname ?? location.pathname;

  return (
    <nav
      aria-label="Main"
      className="hidden lg:flex fixed inset-y-0 left-0 z-20 w-24 flex-col items-center gap-3 py-6 bg-surface-container-low"
    >
      <button
        type="button"
        onClick={onAddTransaction}
        aria-label="Add transaction"
        title="Add transaction"
        className="mb-6 w-14 h-14 rounded-m3-lg bg-primary-container text-on-primary-container shadow-m3-1 hover:shadow-m3-3 flex items-center justify-center active:scale-95 transition"
      >
        <span className="material-symbols-outlined">add</span>
      </button>
      {NAV_ITEMS.map(({ icon, label, to }) => {
        const isActive = path === to;
        return (
          <Link
            key={to}
            to={to}
            aria-current={isActive ? 'page' : undefined}
            className="group flex flex-col items-center gap-1"
          >
            <span
              className={`flex items-center justify-center w-14 h-8 rounded-full transition-colors ${
                isActive
                  ? 'bg-secondary-container text-on-secondary-container'
                  : 'text-on-surface-variant group-hover:bg-on-surface/10'
              }`}
            >
              <span
                className={`material-symbols-outlined ${isActive ? 'icon-filled' : ''}`}
              >
                {icon}
              </span>
            </span>
            <span
              className={`text-label-md ${
                isActive ? 'text-on-surface' : 'text-on-surface-variant'
              }`}
            >
              {label}
            </span>
          </Link>
        );
      })}
    </nav>
  );
};
