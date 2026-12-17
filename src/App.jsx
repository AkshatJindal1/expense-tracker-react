import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Routes, Route, useNavigate, useLocation } from 'react-router-dom';
import { auth, db } from './firebase.js';
import {
  onAuthStateChanged,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
} from 'firebase/auth';
import {
  collection,
  onSnapshot,
  query,
  orderBy,
  limit,
} from 'firebase/firestore';
import {
  ARCHIVED_READ_ONLY,
  deleteAccounts,
  ensureAdjustmentCategories,
  hideCategories,
  saveAccount,
  saveCategory,
  saveTransaction,
  deleteTransactions,
  setAccountClosed,
} from './lib/transactionStore.js';
import { accountConverter, transactionConverter } from './lib/money.js';
import { newPendingQuery, pendingFromSnapshot } from './lib/pendingStore.js';
import { AppDataContext } from './context/appData.js';
import {
  buildAdjustmentTransaction,
  indexById,
  joinTransaction,
} from './lib/transactions.js';

// Component Imports
import { LoginPage } from './pages/LoginPage.jsx';
import { HomePage } from './pages/HomePage.jsx';
import { BottomNav } from './components/BottomNav.jsx';
import { NavigationRail } from './components/NavigationRail.jsx';
import { SideSheet } from './components/SideSheet.jsx';
import { useIsWide } from './hooks/useIsWide.js';
import { AddTransactionPage } from './pages/AddTransactionPage.jsx';
import { SelectionSheet } from './components/SelectionSheet.jsx';
import { AllTransactionsPage } from './pages/AllTransactionsPage.jsx';
import { AnalyticsPage } from './pages/AnalyticsPage.jsx';
import { MorePage } from './pages/MorePage.jsx';
import { AdjustmentPage } from './pages/AdjustmentPage.jsx';
import { AccountsPage } from './pages/AccountsPage.jsx';
import { CategoriesPage } from './pages/CategoriesPage.jsx';
import { AddAccountPage } from './pages/AddAccountPage.jsx';
import { AddCategoryPage } from './pages/AddCategoryPage.jsx';
import { CleanUpPage } from './pages/CleanUpPage.jsx';
import { EmailImportPage } from './pages/EmailImportPage.jsx';
import { SplitwisePage } from './pages/SplitwisePage.jsx';
import { InboxPage } from './pages/InboxPage.jsx';
import { ConfirmationModal } from './components/ConfirmationModal.jsx';
import { Spinner } from './components/Spinner.jsx';
import { ErrorSnackbar } from './components/ErrorSnackbar.jsx';

function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  // Data states
  const [transactions, setTransactions] = useState([]);
  const [pending, setPending] = useState([]); // imported emails to review
  const [allAccounts, setAllAccounts] = useState([]);
  // Closed accounts are hidden everywhere except the Accounts page and the
  // History filter, where old transactions still name them.
  const accounts = useMemo(
    () => allAccounts.filter((a) => !a.closed),
    [allAccounts]
  );
  const [allCategories, setAllCategories] = useState([]);
  // Hidden categories (adjustments, deleted ones) only name old data.
  const categories = useMemo(
    () => allCategories.filter((c) => !c.hidden),
    [allCategories]
  );
  // Transactions store ids; names are joined in from these.
  const accountsById = useMemo(() => indexById(allAccounts), [allAccounts]);
  const categoriesById = useMemo(
    () => indexById(allCategories),
    [allCategories]
  );
  const join = useCallback(
    (tx) => joinTransaction(tx, accountsById, categoriesById),
    [accountsById, categoriesById]
  );
  const [sheetConfig, setSheetConfig] = useState({ isOpen: false });
  const [confirmationConfig, setConfirmationConfig] = useState({
    isOpen: false,
  });
  const [confirmCallback, setConfirmCallback] = useState(null);
  const [error, setError] = useState('');

  const navigate = useNavigate();
  const location = useLocation();
  const isWide = useIsWide();
  // Wide screens open Add/Edit over the page it came from (the "background"
  // location, kept in the route state); phones open it as a page.
  const background = isWide ? location.state?.background : undefined;

  // --- Auth & Data Effects ---
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser || null);
      if (!currentUser) {
        navigate('/'); // Redirect to login page if not authenticated
      }
      setLoading(false);
    });
    return () => unsubscribe();
  }, [navigate]);

  useEffect(() => {
    if (!user) {
      setTransactions([]);
      setAllAccounts([]);
      setAllCategories([]);
      setPending([]);
      return;
    }
    const txQuery = query(
      collection(db, 'users', user.uid, 'transactions').withConverter(
        transactionConverter
      ),
      orderBy('date', 'desc'),
      limit(10)
    );
    // Converters turn stored paise into rupees (amount, balance, ...).
    const txUnsub = onSnapshot(txQuery, (snapshot) =>
      setTransactions(snapshot.docs.map((doc) => doc.data()))
    );
    const accQuery = query(
      collection(db, 'users', user.uid, 'accounts').withConverter(
        accountConverter
      ),
      orderBy('name')
    );
    const accUnsub = onSnapshot(accQuery, (snapshot) =>
      setAllAccounts(snapshot.docs.map((doc) => doc.data()))
    );
    const catQuery = query(collection(db, 'users', user.uid, 'categories'));
    const catUnsub = onSnapshot(catQuery, (snapshot) =>
      setAllCategories(
        snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }))
      )
    );
    // Newest first; few enough to sort here without an index.
    const pendingUnsub = onSnapshot(newPendingQuery(db, user.uid), (snapshot) =>
      setPending(
        snapshot.docs
          .map(pendingFromSnapshot)
          .sort((a, b) => b.date.getTime() - a.date.getTime())
      )
    );
    return () => {
      txUnsub();
      accUnsub();
      catUnsub();
      pendingUnsub();
    };
  }, [user]);

  // Stable identities, so effects that depend on them don't re-run.
  const showError = useCallback((message) => {
    setError(message);
  }, []);

  const clearError = () => {
    setError('');
  };

  // --- Custom Back Navigation Logic ---
  const handleBack = () => {
    const bottomNavPaths = ['/transactions', '/analytics', '/more'];
    const currentPath = location.pathname;

    if (bottomNavPaths.includes(currentPath)) {
      navigate('/');
    } else {
      navigate(-1); // Standard browser back behavior
    }
  };

  // --- Data Handling ---

  const openSelectionSheet = useCallback(
    (title, items, currentValue, onSelect) => {
      setSheetConfig({ isOpen: true, title, items, currentValue, onSelect });
    },
    []
  );

  const showConfirmation = useCallback(
    ({ title, message, confirmText, onConfirm }) => {
      setConfirmationConfig({ isOpen: true, title, message, confirmText });
      setConfirmCallback(() => onConfirm);
    },
    []
  );

  const recentTransactions = useMemo(
    () => transactions.map(join),
    [transactions, join]
  );

  const appData = useMemo(
    () => ({
      user,
      accounts,
      allAccounts,
      accountsById,
      categories,
      categoriesById,
      join,
      recentTransactions,
      pending,
      showError,
      openSelectionSheet,
      showConfirmation,
    }),
    [
      user,
      accounts,
      allAccounts,
      accountsById,
      categories,
      categoriesById,
      join,
      recentTransactions,
      pending,
      showError,
      openSelectionSheet,
      showConfirmation,
    ]
  );

  const closeSelectionSheet = () => {
    setSheetConfig({ isOpen: false });
  };

  const handleConfirm = () => {
    if (confirmCallback) confirmCallback();
    setConfirmationConfig({ isOpen: false });
    setConfirmCallback(null);
  };

  const handleCancelConfirm = () => {
    setConfirmationConfig({ isOpen: false });
    setConfirmCallback(null);
  };

  const handleSaveAccount = async (accountData) => {
    try {
      await saveAccount(db, user.uid, accountData);
      handleBack();
    } catch (error) {
      console.error('Account save failed: ', error);
      showError('Failed to save account. Please try again.');
    }
  };

  const handleSetAccountClosed = async (id, closed) => {
    try {
      await setAccountClosed(db, user.uid, id, closed);
      handleBack();
    } catch (error) {
      console.error('Account close failed: ', error);
      showError(error.message || 'Failed to update account.');
    }
  };

  const performDeleteAccounts = async (ids) => {
    try {
      await deleteAccounts(db, user.uid, ids);
      return true;
    } catch (error) {
      console.error('Account delete failed: ', error);
      showError(error.message || 'Failed to delete account.');
      return false;
    }
  };

  const handleSaveCategory = async (categoryData) => {
    try {
      await saveCategory(db, user.uid, categoryData);
      handleBack();
    } catch (error) {
      console.error('Category save failed: ', error);
      showError(error.message || 'Failed to save category.');
    }
  };

  const performDeleteCategories = async (ids) => {
    try {
      await hideCategories(db, user.uid, ids);
    } catch (error) {
      console.error('Category delete failed: ', error);
      showError('Failed to delete category.');
    }
  };

  const handleSignIn = () => {
    signInWithPopup(auth, new GoogleAuthProvider()).catch(console.error);
  };

  const handleSignOut = () => {
    signOut(auth);
  };

  const persistTransaction = async (transactionData) => {
    try {
      await saveTransaction(db, user.uid, transactionData);
    } catch (error) {
      console.error('Transaction save failed: ', error);
      showError('Failed to save transaction. Please try again.');
      throw error;
    }
  };

  const handleSaveTransaction = async (transactionData) => {
    await persistTransaction(transactionData);
    if (transactionData.id) handleBack();
  };

  /**
   * Opens the add form, the edit form for `initialData`, or the add form
   * filled from an imported email (`prefill`, see InboxPage).
   */
  const openTransactionForm = (initialData, prefill) => {
    const state = { initialData, prefill };
    if (isWide) state.background = location.state?.background ?? location;
    navigate('/add-transaction', { state });
  };

  const closeTransactionSheet = () => navigate(-1);

  const performDeleteTransactions = async (ids) => {
    try {
      await deleteTransactions(db, user.uid, ids);
    } catch (error) {
      console.error('Transaction delete failed: ', error);
      showError(
        error.message === ARCHIVED_READ_ONLY
          ? ARCHIVED_READ_ONLY
          : 'Failed to delete transaction(s). Please try again.'
      );
      throw error;
    }
  };

  /** Asks, then deletes; `onDone` runs after a successful delete. */
  const confirmDeleteTransactions = (ids, onDone) =>
    showConfirmation({
      title:
        ids.length === 1
          ? 'Delete Transaction?'
          : `Delete ${ids.length} Transactions?`,
      message: 'This cannot be undone.',
      confirmText: 'Delete',
      onConfirm: async () => {
        try {
          await performDeleteTransactions(ids);
          onDone?.();
        } catch {
          // performDeleteTransactions has shown the error.
        }
      },
    });

  const handleSaveAdjustment = async (accountId, difference) => {
    if (!user) return;
    const accountDoc = accounts.find((a) => a.id === accountId);
    if (!accountDoc) return;
    try {
      const adjustmentCategories = await ensureAdjustmentCategories(
        db,
        user.uid
      );
      const adjTx = buildAdjustmentTransaction(
        accountDoc,
        difference,
        adjustmentCategories
      );
      await handleSaveTransaction(adjTx);
      handleBack();
    } catch (error) {
      console.error('Adjustment failed: ', error);
      showError('Failed to save the adjustment.');
    }
  };

  if (loading) {
    return <Spinner />;
  }

  if (!user) {
    return <LoginPage onSignIn={handleSignIn} />;
  }

  const bottomNavPaths = ['/', '/transactions', '/analytics', '/more'];
  const showBottomNav = bottomNavPaths.includes(location.pathname);
  // The page shown (behind the sheet, if one is open).
  const pagePath = (background ?? location).pathname;
  // Wide screens: these pages lay out across the width; the rest are
  // centred at a readable width.
  const fullWidth = ['/', '/transactions', '/analytics'].includes(pagePath);
  const addingOverHistory =
    pagePath === '/transactions' && location.pathname === '/add-transaction';

  return (
    <AppDataContext.Provider value={appData}>
      <div>
        <NavigationRail onAddTransaction={() => openTransactionForm()} />
        {/* Room for the navigation bar and the FAB above it (phones), or the
            rail on the left (wide screens). */}
        <div
          className={`${showBottomNav ? 'pb-40' : 'pb-24'} lg:pb-8 lg:pl-24`}
        >
          <div className={fullWidth ? '' : 'lg:max-w-3xl lg:mx-auto'}>
            <Routes location={background ?? location}>
              <Route
                path="/"
                element={
                  <HomePage
                    onNavigate={(path) => navigate(path)}
                    onEditTxn={(item) => openTransactionForm(item)}
                    onAdd={() => openTransactionForm()}
                  />
                }
              />
              <Route
                path="/add-transaction"
                element={
                  <AddTransactionPage
                    onSave={async (data) => {
                      await handleSaveTransaction(data);
                      // From the inbox: back to it for the next email.
                      if (data.pendingId) handleBack();
                      else navigate('/transactions');
                    }}
                    onBack={handleBack}
                    onDelete={(id) =>
                      showConfirmation({
                        title: 'Delete Transaction?',
                        message: 'This cannot be undone.',
                        confirmText: 'Delete',
                        onConfirm: async () => {
                          await performDeleteTransactions([id]);
                          handleBack();
                        },
                      })
                    }
                  />
                }
              />
              <Route
                path="/transactions"
                element={
                  <AllTransactionsPage
                    onEdit={(item) => openTransactionForm(item)}
                    onDelete={confirmDeleteTransactions}
                    onSaveTransaction={persistTransaction}
                    adding={addingOverHistory}
                    onCloseAdd={closeTransactionSheet}
                  />
                }
              />
              <Route path="/analytics" element={<AnalyticsPage />} />
              <Route
                path="/more"
                element={<MorePage onSignOut={handleSignOut} />}
              />
              <Route
                path="/accounts"
                element={
                  <AccountsPage
                    onBack={handleBack}
                    onAddNew={() => navigate('/add-account')}
                    onEdit={(item) =>
                      navigate('/add-account', { state: { initialData: item } })
                    }
                    onDelete={(ids) =>
                      showConfirmation({
                        title: `Delete ${ids.length} Account(s)?`,
                        message:
                          'Only accounts without transactions can be deleted; close the others instead. This cannot be undone.',
                        confirmText: 'Delete',
                        onConfirm: () => performDeleteAccounts(ids),
                      })
                    }
                  />
                }
              />
              <Route
                path="/add-account"
                element={
                  <AddAccountPage
                    onSave={handleSaveAccount}
                    onSetClosed={handleSetAccountClosed}
                    onBack={handleBack}
                    onDelete={(id) =>
                      showConfirmation({
                        title: 'Delete Account?',
                        message:
                          'Are you sure you want to delete this account? This action cannot be undone.',
                        confirmText: 'Delete',
                        onConfirm: async () => {
                          if (await performDeleteAccounts([id])) handleBack();
                        },
                      })
                    }
                  />
                }
              />
              <Route
                path="/categories"
                element={
                  <CategoriesPage
                    onBack={handleBack}
                    onAddNew={() => navigate('/add-category')}
                    onEdit={(item) =>
                      navigate('/add-category', {
                        state: { initialData: item },
                      })
                    }
                    onDelete={(ids) =>
                      showConfirmation({
                        title: `Delete ${ids.length} Category(s)?`,
                        message:
                          'They disappear from pickers. Existing transactions and analytics keep the name.',
                        confirmText: 'Delete',
                        onConfirm: () => performDeleteCategories(ids),
                      })
                    }
                  />
                }
              />
              <Route
                path="/add-category"
                element={
                  <AddCategoryPage
                    onSave={handleSaveCategory}
                    onBack={handleBack}
                    onDelete={(id) =>
                      showConfirmation({
                        title: 'Delete Category?',
                        message:
                          'It disappears from pickers. Existing transactions and analytics keep the name.',
                        confirmText: 'Delete',
                        onConfirm: async () => {
                          await performDeleteCategories([id]);
                          handleBack();
                        },
                      })
                    }
                  />
                }
              />
              <Route
                path="/clean-up"
                element={<CleanUpPage onBack={handleBack} />}
              />
              <Route
                path="/email-import"
                element={<EmailImportPage onBack={handleBack} />}
              />
              <Route
                path="/splitwise"
                element={<SplitwisePage onBack={handleBack} />}
              />
              <Route
                path="/inbox"
                element={
                  <InboxPage
                    onBack={handleBack}
                    onAdd={persistTransaction}
                    onEdit={(prefill) =>
                      openTransactionForm(undefined, prefill)
                    }
                  />
                }
              />
              <Route
                path="/adjustment"
                element={
                  <AdjustmentPage
                    onBack={handleBack}
                    onSave={handleSaveAdjustment}
                  />
                }
              />
            </Routes>
          </div>
          {showBottomNav && (
            <BottomNav onAddTransaction={() => openTransactionForm()} />
          )}
        </div>
        {background && !addingOverHistory && (
          <SideSheet
            label={
              location.state?.initialData
                ? 'Edit transaction'
                : 'Add transaction'
            }
            onClose={closeTransactionSheet}
          >
            <AddTransactionPage
              key={location.key}
              embedded
              initialData={location.state?.initialData}
              prefill={location.state?.prefill}
              onBack={closeTransactionSheet}
              onSave={async (data) => {
                await persistTransaction(data);
                closeTransactionSheet();
              }}
              onDelete={(id) =>
                confirmDeleteTransactions([id], closeTransactionSheet)
              }
            />
          </SideSheet>
        )}
        <SelectionSheet config={sheetConfig} onClose={closeSelectionSheet} />
        <ConfirmationModal
          config={confirmationConfig}
          onConfirm={handleConfirm}
          onCancel={handleCancelConfirm}
        />
        <ErrorSnackbar message={error} onClear={clearError} />
      </div>
    </AppDataContext.Provider>
  );
}

export default App;
