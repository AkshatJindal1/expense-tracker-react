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
import { ConfirmationModal } from './components/ConfirmationModal.jsx';
import { Spinner } from './components/Spinner.jsx';
import { ErrorSnackbar } from './components/ErrorSnackbar.jsx';

function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  // Data states
  const [transactions, setTransactions] = useState([]);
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
    return () => {
      txUnsub();
      accUnsub();
      catUnsub();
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

  const handleSaveTransaction = async (transactionData) => {
    try {
      await saveTransaction(db, user.uid, transactionData);
      if (transactionData.id) handleBack();
    } catch (error) {
      console.error('Transaction save failed: ', error);
      showError('Failed to save transaction. Please try again.');
      throw error;
    }
  };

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

  return (
    <AppDataContext.Provider value={appData}>
      <div>
        {/* Room for the navigation bar and the FAB above it. */}
        <div className={showBottomNav ? 'pb-40' : 'pb-24'}>
          <Routes>
            <Route
              path="/"
              element={
                <HomePage
                  onNavigate={(path) => navigate(path)}
                  onEditTxn={(item) =>
                    navigate('/add-transaction', {
                      state: { initialData: item },
                    })
                  }
                />
              }
            />
            <Route
              path="/add-transaction"
              element={
                <AddTransactionPage
                  onSave={async (data) => {
                    await handleSaveTransaction(data);
                    navigate('/transactions');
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
                  onEdit={(item) =>
                    navigate('/add-transaction', {
                      state: { initialData: item },
                    })
                  }
                  onDelete={(ids) =>
                    showConfirmation({
                      title: `Delete ${ids.length} Transaction(s)?`,
                      message: 'This cannot be undone.',
                      confirmText: 'Delete',
                      onConfirm: () => performDeleteTransactions(ids),
                    })
                  }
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
                    navigate('/add-category', { state: { initialData: item } })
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
              path="/adjustment"
              element={
                <AdjustmentPage
                  onBack={handleBack}
                  onSave={handleSaveAdjustment}
                />
              }
            />
          </Routes>
          {showBottomNav && (
            <BottomNav onAddTransaction={() => navigate('/add-transaction')} />
          )}
        </div>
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
