import { useEffect, useState } from 'react';

// Values kept while the app is open (not across reloads), so a page can
// come back as it was after navigating away, e.g. History's filters.
const store = new Map();

export const readSession = (key, fallback) =>
  store.has(key) ? store.get(key) : fallback;

export const writeSession = (key, value) => {
  store.set(key, value);
};

/** useState whose value survives the component unmounting. */
export const useSessionState = (key, initial) => {
  const [value, setValue] = useState(() => readSession(key, initial));
  useEffect(() => {
    writeSession(key, value);
  }, [key, value]);
  return [value, setValue];
};
