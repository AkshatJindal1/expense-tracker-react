import React from 'react';
import { NavLink, useLocation } from 'react-router-dom';

// Material 3 navigation bar with a floating action button above it.
const NavButton = ({ icon, label, to }) => {
  const location = useLocation();
  const isActive = location.pathname === to;

  return (
    <NavLink
      to={to}
      aria-current={isActive ? 'page' : undefined}
      className="flex-1 flex flex-col items-center gap-1 pt-3 pb-4"
    >
      <span
        className={`flex items-center justify-center w-16 h-8 rounded-full transition-colors ${
          isActive
            ? 'bg-secondary-container text-on-secondary-container'
            : 'text-on-surface-variant'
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
    </NavLink>
  );
};

export const BottomNav = ({ onAddTransaction }) => {
  const navItems = [
    { icon: 'home', label: 'Home', to: '/' },
    { icon: 'receipt_long', label: 'History', to: '/transactions' },
    { icon: 'analytics', label: 'Analytics', to: '/analytics' },
    { icon: 'more_horiz', label: 'More', to: '/more' },
  ];

  return (
    <>
      <button
        onClick={onAddTransaction}
        aria-label="Add transaction"
        className="fixed right-4 bottom-24 z-30 w-14 h-14 rounded-m3-lg bg-primary-container text-on-primary-container shadow-m3-3 flex items-center justify-center active:scale-95 transition-transform"
      >
        <span className="material-symbols-outlined">add</span>
      </button>
      <nav className="fixed bottom-0 left-0 right-0 z-20 h-20 bg-surface-container flex max-w-lg mx-auto">
        {navItems.map((item) => (
          <NavButton key={item.to} {...item} />
        ))}
      </nav>
    </>
  );
};
