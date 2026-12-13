import React, {
  useState,
  useMemo,
  useEffect,
  useCallback,
  useRef,
} from 'react';
import {
  readSession,
  useSessionState,
  writeSession,
} from '../hooks/useSessionState.js';
import {
  collection,
  query,
  orderBy,
  where,
  limit,
  getDocs,
  startAfter,
} from 'firebase/firestore';
import { TransactionCard } from '../components/TransactionCard';
import {
  FilterChip,
  FilterPanel,
  FilterSheet,
} from '../components/FilterSheet';
import { AddTransactionPage } from './AddTransactionPage.jsx';
import { useIsWide } from '../hooks/useIsWide.js';
import {
  EMPTY_FILTERS,
  dayRangeBounds,
  formatDayHeading,
  getAnalyticsIds,
} from '../lib/transactions.js';
import { formatMonth } from '../lib/archive.js';
import { Spinner } from '../components/Spinner.jsx';
import { transactionConverter } from '../lib/money.js';
import { useAppData } from '../context/appData.js';
import { db } from '../firebase.js';

const PAGE_SIZE = 25;

/**
 * Phones: a list; opening a transaction goes to the edit page. Wide screens:
 * filters in a side panel, and a details pane that edits the selected
 * transaction or, when `adding`, holds the add form.
 */
export const AllTransactionsPage = ({
  onEdit,
  onDelete,
  onSaveTransaction,
  adding = false,
  onCloseAdd,
}) => {
  const isWide = useIsWide();
  // The transaction open in the details pane (wide screens).
  const [selectedTx, setSelectedTx] = useState(null);
  // Old transactions may name closed accounts, so filter by all of them.
  const {
    user,
    allAccounts: accounts,
    accountsById,
    join,
    openSelectionSheet,
    showError,
  } = useAppData();
  const [transactions, setTransactions] = useState([]);
  const [lastVisible, setLastVisible] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);

  const [isFilterOpen, setIsFilterOpen] = useState(false);
  // Kept while the app is open, so they survive opening a transaction.
  const [searchTerm, setSearchTerm] = useSessionState('history.search', '');
  const [filters, setFilters] = useSessionState(
    'history.filters.v2', // v2: account ids, not names
    EMPTY_FILTERS
  );
  const [sort, setSort] = useSessionState('history.sort', {
    by: 'date',
    order: 'desc',
  });
  // Where the list was when a transaction was opened: how many were loaded
  // and the scroll position. Used once, by the first load after returning.
  const restoreRef = useRef(readSession('history.position', null));
  const [isSelecting, setIsSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState(new Set());

  const buildQuery = useCallback(
    (startAfterDoc = null, pageSize = PAGE_SIZE) => {
      const transactionsRef = collection(
        db,
        'users',
        user.uid,
        'transactions'
      ).withConverter(transactionConverter);
      // Amounts are stored in paise; sorting by them sorts the same way.
      const sortField = sort.by === 'amount' ? 'amountPaise' : sort.by;
      let q = query(transactionsRef, orderBy(sortField, sort.order));

      // Whole India calendar days, end date included.
      const { from, before } = dayRangeBounds(
        filters.startDate,
        filters.endDate
      );
      if (from) q = query(q, where('date', '>=', from));
      if (before) q = query(q, where('date', '<', before));
      if (filters.type.length > 0) {
        q = query(q, where('type', 'in', filters.type));
      }
      if (filters.account.length > 0) {
        q = query(
          q,
          where('involvedAccountIds', 'array-contains-any', filters.account)
        );
      }

      if (startAfterDoc) {
        q = query(q, startAfter(startAfterDoc));
      }

      q = query(q, limit(pageSize));
      return q;
    },
    [user.uid, sort, filters]
  );

  const fetchTransactions = useCallback(
    async (loadMore = false) => {
      if (!loadMore) {
        setLoading(true);
        setHasMore(true);
      } else {
        setLoadingMore(true);
      }

      // Returning from a transaction: reload as many as were shown.
      const restore = loadMore ? null : restoreRef.current;
      const pageSize = Math.max(PAGE_SIZE, restore?.count || 0);
      const q = buildQuery(loadMore ? lastVisible : null, pageSize);

      try {
        const documentSnapshots = await getDocs(q);
        const newTransactions = documentSnapshots.docs.map((doc) => doc.data());

        if (!loadMore) setTransactions(newTransactions);
        else setTransactions((prev) => [...prev, ...newTransactions]);

        const lastDoc =
          documentSnapshots.docs[documentSnapshots.docs.length - 1];
        setLastVisible(lastDoc);

        if (documentSnapshots.docs.length < pageSize) {
          setHasMore(false);
        }
      } catch (error) {
        console.error('Error fetching transactions:', error);
        showError(
          'Failed to load transactions. Please try refreshing the page.'
        );
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [buildQuery, lastVisible, showError]
  );

  useEffect(() => {
    // A new filter or sort starts at the top, unless we're coming back.
    if (!restoreRef.current) window.scrollTo(0, 0);
    fetchTransactions();
  }, [filters, sort]);

  // After the first load following a return, scroll back to where it was.
  useEffect(() => {
    if (loading || !restoreRef.current) return;
    const { scrollY } = restoreRef.current;
    restoreRef.current = null;
    writeSession('history.position', null);
    requestAnimationFrame(() => window.scrollTo(0, scrollY));
  }, [loading]);

  // Infinite scroll: load the next page as the end of the list comes near.
  // A new observer is made after every load, and it reports straight away,
  // so if the list still doesn't reach the end (e.g. a search hides most
  // rows) the next page loads too.
  const loadMoreRef = useRef(null);
  const sentinelRef = useRef(null);
  loadMoreRef.current = () => fetchTransactions(true);
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || loading || loadingMore || !hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) loadMoreRef.current();
      },
      { rootMargin: '600px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [loading, loadingMore, hasMore, transactions.length]);

  // Names are joined in at display time, so a rename shows at once.
  const filteredTransactions = useMemo(() => {
    return transactions
      .map(join)
      .filter(
        (tx) =>
          !searchTerm ||
          tx.category?.toLowerCase().includes(searchTerm.toLowerCase()) ||
          tx.notes?.toLowerCase().includes(searchTerm.toLowerCase())
      );
  }, [transactions, join, searchTerm]);

  const getCurrentSortLabel = () => {
    if (sort.by === 'date' && sort.order === 'desc')
      return 'Date (Newest First)';
    if (sort.by === 'date' && sort.order === 'asc')
      return 'Date (Oldest First)';
    if (sort.by === 'amount' && sort.order === 'desc')
      return 'Amount (High to Low)';
    if (sort.by === 'amount' && sort.order === 'asc')
      return 'Amount (Low to High)';
    return '';
  };

  const handleSortClick = () => {
    const items = [
      { value: 'Date (Newest First)' },
      { value: 'Date (Oldest First)' },
      { value: 'Amount (High to Low)' },
      { value: 'Amount (Low to High)' },
    ];
    openSelectionSheet('Sort By', items, getCurrentSortLabel(), (value) => {
      if (value.includes('Date'))
        setSort({
          by: 'date',
          order: value.includes('Newest') ? 'desc' : 'asc',
        });
      if (value.includes('Amount'))
        setSort({
          by: 'amount',
          order: value.includes('High') ? 'desc' : 'asc',
        });
    });
  };

  // Group transactions by date for rendering
  const groupedTransactions = useMemo(() => {
    if (sort.by !== 'date') return { all: filteredTransactions };

    return filteredTransactions.reduce((acc, tx) => {
      // Same calendar days (APP_TIME_ZONE) as the analytics. Archived
      // summaries stand for a whole month.
      const { dayId, monthId } = getAnalyticsIds(tx.date.toDate());
      const dateKey = tx.archived ? `archived-${monthId}` : dayId;
      if (!acc[dateKey]) acc[dateKey] = [];
      acc[dateKey].push(tx);
      return acc;
    }, {});
  }, [filteredTransactions, sort.by]);

  const handleCardClick = (tx) => {
    // Summaries are read-only: see src/lib/archive.js.
    if (tx.archived) return;
    if (isSelecting) {
      const newIds = new Set(selectedIds);
      if (newIds.has(tx.id)) newIds.delete(tx.id);
      else newIds.add(tx.id);
      setSelectedIds(newIds);
    } else if (isWide) {
      if (adding) onCloseAdd();
      setSelectedTx(tx);
    } else {
      writeSession('history.position', {
        count: transactions.length,
        scrollY: window.scrollY,
      });
      onEdit(tx);
    }
  };

  const toggleSelectionMode = () => {
    setIsSelecting(!isSelecting);
    setSelectedIds(new Set());
  };

  // Reload what is shown, keeping the list length and scroll position.
  const refreshInPlace = () => {
    restoreRef.current = {
      count: transactions.length,
      scrollY: window.scrollY,
    };
    fetchTransactions();
  };

  const handleDeleteSelected = () => {
    if (selectedIds.size > 0) {
      onDelete(Array.from(selectedIds), refreshInPlace);
    }
    toggleSelectionMode();
  };

  let pane;
  if (adding) {
    pane = (
      <AddTransactionPage
        key="new"
        embedded
        onBack={onCloseAdd}
        onSave={async (data) => {
          await onSaveTransaction(data);
          onCloseAdd();
          refreshInPlace();
        }}
      />
    );
  } else if (selectedTx) {
    pane = (
      <AddTransactionPage
        key={selectedTx.id}
        embedded
        initialData={selectedTx}
        onBack={() => setSelectedTx(null)}
        onSave={async (data) => {
          await onSaveTransaction(data);
          setSelectedTx(null);
          refreshInPlace();
        }}
        onDelete={(id) =>
          onDelete([id], () => {
            setSelectedTx(null);
            refreshInPlace();
          })
        }
      />
    );
  } else {
    pane = (
      <div className="h-full flex flex-col items-center justify-center gap-2 px-8 text-center text-on-surface-variant">
        <span className="material-symbols-outlined text-[40px]">
          receipt_long
        </span>
        <p className="text-body-lg">Select a transaction to see or edit it</p>
        <p className="text-body-sm">or add one with the + button</p>
      </div>
    );
  }

  // Active filters and a non-default sort, shown as removable chips.
  const shortDate = (value) =>
    new Date(`${value}T12:00:00Z`).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    });
  const activeChips = [
    ...(filters.startDate || filters.endDate
      ? [
          {
            key: 'dates',
            label: `${filters.startDate ? shortDate(filters.startDate) : 'Start'} – ${filters.endDate ? shortDate(filters.endDate) : 'today'}`,
            remove: () =>
              setFilters((f) => ({ ...f, startDate: '', endDate: '' })),
          },
        ]
      : []),
    ...filters.type.map((type) => ({
      key: `type-${type}`,
      label: type,
      remove: () =>
        setFilters((f) => ({ ...f, type: f.type.filter((t) => t !== type) })),
    })),
    ...filters.account.map((id) => ({
      key: `account-${id}`,
      label: accountsById[id]?.name ?? 'Unknown account',
      remove: () =>
        setFilters((f) => ({
          ...f,
          account: f.account.filter((a) => a !== id),
        })),
    })),
    ...(sort.by === 'date' && sort.order === 'desc'
      ? []
      : [
          {
            key: 'sort',
            label: getCurrentSortLabel(),
            icon: 'sort',
            remove: () => setSort({ by: 'date', order: 'desc' }),
          },
        ]),
  ];
  const hasFilters =
    filters.startDate ||
    filters.endDate ||
    filters.type.length > 0 ||
    filters.account.length > 0;

  const iconButton =
    'w-12 h-12 shrink-0 rounded-full flex items-center justify-center hover:bg-on-surface/10';

  return (
    <div className="lg:flex lg:items-start">
      {isWide && (
        <div className="w-72 shrink-0 sticky top-0 h-screen overflow-y-auto border-r border-outline-variant/60">
          <FilterPanel
            filters={filters}
            setFilters={setFilters}
            accounts={accounts}
          />
        </div>
      )}
      <div className="page active text-on-surface min-h-screen lg:flex-1 lg:min-w-0">
        <div
          className={`sticky top-0 z-10 px-4 pb-3 transition-colors ${
            isSelecting ? 'bg-secondary-container' : 'bg-surface'
          }`}
        >
          {/* Top app bar; becomes a contextual bar while selecting */}
          <header className="flex items-center h-16 -mx-2">
            {isSelecting ? (
              <>
                <button
                  onClick={toggleSelectionMode}
                  aria-label="Cancel selection"
                  className={iconButton}
                >
                  <span className="material-symbols-outlined">close</span>
                </button>
                <span className="text-title-lg ml-1 flex-grow text-on-secondary-container">
                  {selectedIds.size} selected
                </span>
                <button
                  onClick={handleDeleteSelected}
                  disabled={selectedIds.size === 0}
                  aria-label="Delete selected"
                  className={`${iconButton} text-error disabled:text-on-surface/40`}
                >
                  <span className="material-symbols-outlined">delete</span>
                </button>
              </>
            ) : (
              <>
                <h1 className="text-title-lg ml-2 flex-grow">History</h1>
                <button
                  onClick={toggleSelectionMode}
                  aria-label="Select transactions"
                  className={`${iconButton} text-on-surface-variant`}
                >
                  <span className="material-symbols-outlined">checklist</span>
                </button>
              </>
            )}
          </header>

          {/* Material 3 search bar with filter and sort actions */}
          <div className="flex items-center h-14 rounded-full bg-surface-container-high pl-4 pr-1 gap-2">
            <span className="material-symbols-outlined text-on-surface-variant">
              search
            </span>
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              aria-label="Search category or notes"
              className="flex-grow min-w-0 bg-transparent outline-none text-body-lg text-on-surface placeholder:text-on-surface-variant"
              placeholder="Search category or notes"
            />
            <button
              onClick={() => setIsFilterOpen(true)}
              aria-label="Filters"
              className={`${iconButton} relative text-on-surface-variant lg:hidden`}
            >
              <span className="material-symbols-outlined">filter_list</span>
              {hasFilters && (
                <span className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full bg-primary" />
              )}
            </button>
            <button
              onClick={handleSortClick}
              aria-label="Sort"
              className={`${iconButton} text-on-surface-variant`}
            >
              <span className="material-symbols-outlined">swap_vert</span>
            </button>
          </div>

          {activeChips.length > 0 && (
            <div className="flex gap-2 mt-3 overflow-x-auto -mx-4 px-4 no-scrollbar">
              {activeChips.map((chip) => (
                <span
                  key={chip.key}
                  className="h-8 shrink-0 inline-flex items-center gap-1 pl-3 pr-1 rounded-m3-sm bg-secondary-container text-on-secondary-container text-label-lg"
                >
                  {chip.icon && (
                    <span className="material-symbols-outlined text-[18px]">
                      {chip.icon}
                    </span>
                  )}
                  {chip.label}
                  <button
                    onClick={chip.remove}
                    aria-label={`Remove ${chip.label}`}
                    className="w-6 h-6 rounded-full flex items-center justify-center hover:bg-on-secondary-container/10"
                  >
                    <span className="material-symbols-outlined text-[18px]">
                      close
                    </span>
                  </button>
                </span>
              ))}
              {activeChips.length > 1 && (
                <FilterChip
                  selected={false}
                  onClick={() => {
                    setFilters(EMPTY_FILTERS);
                    setSort({ by: 'date', order: 'desc' });
                  }}
                >
                  Clear all
                </FilterChip>
              )}
            </div>
          )}
        </div>

        {/* Transaction list */}
        {loading ? (
          <Spinner />
        ) : (
          <div className="px-4 pb-4">
            {Object.keys(groupedTransactions).length > 0 ? (
              Object.entries(groupedTransactions).map(([dateKey, txs]) => (
                <div key={dateKey}>
                  {/* Sorted by amount: one ungrouped list, no date heading. */}
                  {sort.by === 'date' && (
                    <h3 className="text-label-lg text-on-surface-variant mt-4 mb-2 px-1">
                      {dateKey.startsWith('archived-')
                        ? `${formatMonth(dateKey.slice(9))} · monthly summary`
                        : formatDayHeading(dateKey)}
                    </h3>
                  )}
                  <div className="space-y-2">
                    {txs.map((tx) => (
                      <TransactionCard
                        key={tx.id}
                        transaction={tx}
                        isSelecting={isSelecting}
                        isSelected={
                          isSelecting
                            ? selectedIds.has(tx.id)
                            : isWide && !adding && selectedTx?.id === tx.id
                        }
                        onClick={handleCardClick}
                        accounts={accounts}
                      />
                    ))}
                  </div>
                </div>
              ))
            ) : (
              <div className="mt-8 rounded-m3-lg bg-surface-container-low py-10 text-center text-on-surface-variant">
                <span className="material-symbols-outlined text-[32px]">
                  {searchTerm || hasFilters ? 'search_off' : 'receipt_long'}
                </span>
                <p className="text-body-md mt-1">
                  {searchTerm || hasFilters
                    ? 'No transactions match'
                    : 'No transactions yet'}
                </p>
              </div>
            )}
            {hasMore && <div ref={sentinelRef} aria-hidden="true" />}
            {hasMore && (
              <div className="flex justify-center mt-6">
                <button
                  onClick={() => fetchTransactions(true)}
                  disabled={loadingMore}
                  className="h-10 px-6 rounded-full bg-secondary-container text-on-secondary-container text-label-lg disabled:opacity-50"
                >
                  {loadingMore ? 'Loading…' : 'Load more'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {isWide && (
        <div className="w-[420px] xl:w-[460px] shrink-0 sticky top-0 h-screen overflow-y-auto bg-surface-container-low">
          {pane}
        </div>
      )}

      <FilterSheet
        isOpen={isFilterOpen}
        onClose={() => setIsFilterOpen(false)}
        filters={filters}
        setFilters={setFilters}
        accounts={accounts}
      />
    </div>
  );
};
