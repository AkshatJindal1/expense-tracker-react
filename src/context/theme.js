// Theme context and hook, kept apart from ThemeProvider so that
// ThemeContext.jsx exports only components (needed for fast refresh).
import { createContext, useContext, useEffect, useState } from 'react';

export const ThemeContext = createContext();

/**
 * A custom hook to access the theme state.
 * @returns {{
 * theme: 'light' | 'dark' | 'system',
 * setTheme: (theme: 'light' | 'dark' | 'system') => void,
 * resolvedTheme: 'light' | 'dark'
 * }}
 */
export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }

  const { theme, setTheme } = context;

  // This state will hold the actual theme ('light' or 'dark')
  const [resolvedTheme, setResolvedTheme] = useState('light');

  useEffect(() => {
    const resolveAndSetTheme = () => {
      if (theme === 'system') {
        setResolvedTheme(
          window.matchMedia('(prefers-color-scheme: dark)').matches
            ? 'dark'
            : 'light'
        );
      } else {
        setResolvedTheme(theme);
      }
    };

    resolveAndSetTheme(); // Set on initial render and when theme preference changes

    // Also listen for OS theme changes to update the resolved theme in real-time
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    mediaQuery.addEventListener('change', resolveAndSetTheme);
    return () => mediaQuery.removeEventListener('change', resolveAndSetTheme);
  }, [theme]);

  return { theme, setTheme, resolvedTheme };
};
