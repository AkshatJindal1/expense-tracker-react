import React from 'react';
import { useTheme } from '../context/theme.js';

const themeOptions = [
  { value: 'light', label: 'Light', icon: 'light_mode' },
  { value: 'dark', label: 'Dark', icon: 'dark_mode' },
  { value: 'system', label: 'System', icon: 'brightness_auto' },
];

// Material 3 segmented button for the app theme.
export const ThemeToggle = () => {
  const { theme, setTheme } = useTheme();

  return (
    <div
      role="radiogroup"
      aria-label="Appearance"
      className="flex h-10 rounded-full border border-outline overflow-hidden"
    >
      {themeOptions.map((option, index) => {
        const selected = theme === option.value;
        return (
          <button
            key={option.value}
            role="radio"
            aria-checked={selected}
            onClick={() => setTheme(option.value)}
            className={`flex-1 flex items-center justify-center gap-2 text-label-lg transition-colors ${
              index > 0 ? 'border-l border-outline' : ''
            } ${
              selected
                ? 'bg-secondary-container text-on-secondary-container'
                : 'text-on-surface hover:bg-on-surface/5'
            }`}
          >
            <span className="material-symbols-outlined text-[18px]">
              {selected ? 'check' : option.icon}
            </span>
            {option.label}
          </button>
        );
      })}
    </div>
  );
};
