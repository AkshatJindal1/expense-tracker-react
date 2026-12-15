// The allowlist of Gmail accounts that may send emails to a user's pending
// queue: importSenders/{email} -> { uid, audience }. Checked by the importEmail
// function (functions/src/importEmail.js); firestore.rules lets each user
// claim only unclaimed addresses and see or change only their own.
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  query,
  setDoc,
  where,
} from 'firebase/firestore';

export const SENDER_TAKEN =
  'This address is already linked to an account. Remove it there first.';

/**
 * A Gmail address and the "audience" its Apps Script logged, checked and
 * normalised (addresses are stored lower-case).
 * @returns {{ email: string, audience: string } | { error: string }}
 */
export const parseImportSender = (email, audience) => {
  const address = String(email ?? '')
    .trim()
    .toLowerCase();
  const aud = String(audience ?? '').trim();
  if (!/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(address)) {
    return { error: 'Enter the Gmail address the script runs in.' };
  }
  if (!aud || /\s/.test(aud)) {
    return { error: 'Paste the audience that setup() logged.' };
  }
  return { email: address, audience: aud };
};

/** The user's allowed addresses, sorted. */
export const listImportSenders = async (db, uid) => {
  const snap = await getDocs(
    query(collection(db, 'importSenders'), where('uid', '==', uid))
  );
  return snap.docs
    .map((d) => ({ email: d.id, audience: d.data().audience || '' }))
    .sort((a, b) => a.email.localeCompare(b.email));
};

/**
 * Adds an address, or updates the audience of one the user already has.
 * Rejects with SENDER_TAKEN when another user has the address.
 */
export const saveImportSender = async (db, uid, { email, audience }) => {
  try {
    await setDoc(doc(db, 'importSenders', email), { uid, audience });
  } catch (error) {
    if (error?.code === 'permission-denied') throw new Error(SENDER_TAKEN);
    throw error;
  }
};

export const removeImportSender = (db, email) =>
  deleteDoc(doc(db, 'importSenders', email));
