// Data and helpers every page can use, provided by App.jsx, instead of
// passing them down as props. Page-specific callbacks (onSave, onBack, ...)
// stay props.
import { createContext, useContext } from 'react';

/**
 * @typedef {import('../lib/types.js').Account} Account
 * @typedef {import('../lib/types.js').Transaction} Transaction
 *
 * @typedef {object} AppData
 * @property {import('firebase/auth').User} user
 * @property {Account[]} accounts  open accounts, sorted by name (rupees)
 * @property {Account[]} allAccounts  also the closed ones; for screens that
 *   show old transactions (History) or manage accounts
 * @property {Record<string, Account>} accountsById  all accounts by id
 * @property {import('../lib/types.js').Category[]} categories  visible ones
 * @property {Record<string, import('../lib/types.js').Category>} categoriesById
 *   all categories by id, hidden ones included
 * @property {(tx: Transaction) => Transaction} join  adds display names
 *   (category, source, destination) to a transaction read from Firestore
 * @property {Transaction[]} recentTransactions  the 10 most recent (rupees),
 *   names joined in
 * @property {(message: string) => void} showError
 * @property {(title: string, items: any[], currentValue: any,
 *   onSelect: (value: any) => void) => void} openSelectionSheet
 * @property {(config: {title: string, message: string, confirmText: string,
 *   onConfirm: () => void}) => void} showConfirmation
 */

/** @type {import('react').Context<AppData | null>} */
export const AppDataContext = createContext(null);

/** @returns {AppData} */
export const useAppData = () => {
  const context = useContext(AppDataContext);
  if (!context) throw new Error('useAppData must be used inside App');
  return context;
};
