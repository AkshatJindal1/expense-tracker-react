// Linking a Splitwise account (functions/src/splitwiseSync.js). The API key
// goes to splitwiseLinks/{uid}, which rules let the owner write but nobody
// read; the server's sync status is readable at users/{uid}/settings/
// splitwise.
import { deleteDoc, doc, setDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';

/** The key to store, or { error }. */
export const parseApiKey = (input) => {
  const apiKey = String(input || '').trim();
  if (!apiKey) return { error: 'Paste your Splitwise API key.' };
  if (/\s/.test(apiKey) || apiKey.length < 10 || apiKey.length > 200) {
    return { error: 'That does not look like a Splitwise API key.' };
  }
  return { apiKey };
};

export const splitwiseStatusRef = (db, uid) =>
  doc(db, 'users', uid, 'settings', 'splitwise');

/** Saves a new key; replacing the doc also restarts the sync. */
export const linkSplitwise = async (db, uid, apiKey) => {
  await setDoc(doc(db, 'splitwiseLinks', uid), { apiKey });
};

export const unlinkSplitwise = async (db, uid) => {
  await deleteDoc(doc(db, 'splitwiseLinks', uid));
  await deleteDoc(splitwiseStatusRef(db, uid));
};

/** Runs a sync now. Returns { counts } or { error }. */
export const syncSplitwiseNow = async (functions) =>
  (await httpsCallable(functions, 'syncSplitwiseNow')()).data;
