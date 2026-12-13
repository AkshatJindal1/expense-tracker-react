import { useSyncExternalStore } from 'react';

// Wide screens (large tablets in landscape, laptops, desktops) get the
// navigation rail and side-by-side panes. Matches Tailwind's `lg:` prefix,
// so CSS and JS switch at the same width. Phones, in either orientation,
// stay below it.
export const WIDE_QUERY = '(min-width: 1024px)';

const subscribe = (onChange) => {
  const query = window.matchMedia(WIDE_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};

/** True on wide screens; follows window resizes. */
export const useIsWide = () =>
  useSyncExternalStore(
    subscribe,
    () => window.matchMedia(WIDE_QUERY).matches,
    () => false
  );
