import React, { useMemo, useState, useEffect } from 'react';
import { Bar } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  Tooltip,
} from 'chart.js';
import { useTheme } from '../context/theme.js';
import { collection, query, getDocs, limit, orderBy } from 'firebase/firestore';
import { MONTHLY_ANALYTICS, analyticsConverter } from '../lib/money.js';
import { monthStats } from '../lib/transactions.js';
import { db } from '../firebase';
import { Spinner } from '../components/Spinner.jsx';
import { useAppData } from '../context/appData.js';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip);

const formatRupees = (value) =>
  value.toLocaleString('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  });

// "2026-12" -> "Dec" / "December 2026", the same in every time zone.
const monthName = (id, style) =>
  new Date(`${id}-15T12:00:00Z`).toLocaleDateString('en-IN', {
    month: style,
    ...(style === 'long' ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  });

// A Material 3 colour role (src/theme.css) as an rgba() string for Chart.js.
const roleColor = (role, alpha = 1) => {
  const channels = getComputedStyle(document.documentElement)
    .getPropertyValue(`--md-${role}`)
    .trim()
    .split(/\s+/)
    .join(', ');
  return `rgba(${channels}, ${alpha})`;
};

const CATEGORIES_SHOWN = 8;

const Stat = ({ label, value, detail }) => (
  <div className="rounded-m3-lg bg-surface-container-low p-4">
    <p className="text-label-md text-on-surface-variant">{label}</p>
    <p className="text-title-lg tabular-nums mt-1 truncate">{value}</p>
    {detail && (
      <p className="text-body-sm text-on-surface-variant mt-0.5">{detail}</p>
    )}
  </div>
);

export const AnalyticsPage = () => {
  const { user, showError, categoriesById } = useAppData();
  const { resolvedTheme } = useTheme();
  const [monthlySummaries, setMonthlySummaries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState(null);
  const [showAllCategories, setShowAllCategories] = useState(false);

  useEffect(() => {
    const fetchAnalytics = async () => {
      if (!user) return;
      setLoading(true);
      try {
        const q = query(
          collection(
            db,
            'analytics',
            user.uid,
            MONTHLY_ANALYTICS
          ).withConverter(analyticsConverter),
          orderBy('__name__', 'desc'),
          limit(6)
        );
        const querySnapshot = await getDocs(q);
        const summaries = querySnapshot.docs.map((doc) => doc.data()).reverse();
        setMonthlySummaries(summaries);
        setSelectedId(summaries[summaries.length - 1]?.id ?? null);
      } catch (error) {
        console.error('Error fetching analytics:', error);
        showError('Failed to load analytics. Please try refreshing the page.');
      } finally {
        setLoading(false);
      }
    };
    fetchAnalytics();
  }, [user, showError]);

  const selected = monthlySummaries.find((s) => s.id === selectedId);
  // Totals are keyed by category id; names come from the categories.
  const stats = useMemo(
    () => selected && monthStats(selected, categoriesById),
    [selected, categoriesById]
  );

  // Chart colours come from the theme; recompute when it changes.
  const chart = useMemo(() => {
    const selectedIndex = monthlySummaries.findIndex(
      (s) => s.id === selectedId
    );
    return {
      data: {
        labels: monthlySummaries.map((s) => monthName(s.id, 'short')),
        datasets: [
          {
            label: 'Spent',
            data: monthlySummaries.map((s) => s.totalExpense || 0),
            backgroundColor: monthlySummaries.map((_, i) =>
              roleColor('primary', i === selectedIndex ? 1 : 0.35)
            ),
            borderRadius: { topLeft: 4, topRight: 4 },
            borderSkipped: 'bottom',
            maxBarThickness: 32,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            displayColors: false,
            backgroundColor: roleColor('inverse-surface'),
            titleColor: roleColor('inverse-on-surface'),
            bodyColor: roleColor('inverse-on-surface'),
            callbacks: {
              title: (items) =>
                monthName(monthlySummaries[items[0].dataIndex].id, 'long'),
              label: (item) => `Spent ${formatRupees(item.parsed.y)}`,
            },
          },
        },
        scales: {
          y: {
            beginAtZero: true,
            border: { display: false },
            ticks: {
              color: roleColor('on-surface-variant'),
              maxTicksLimit: 4,
              callback: (value) => `₹${Math.round(value / 1000)}k`,
            },
            grid: { color: roleColor('outline-variant', 0.5) },
          },
          x: {
            border: { display: false },
            ticks: { color: roleColor('on-surface-variant') },
            grid: { display: false },
          },
        },
        onClick: (_event, elements) => {
          if (elements.length > 0) {
            setSelectedId(monthlySummaries[elements[0].index].id);
          }
        },
      },
    };
    // resolvedTheme: the CSS variables behind roleColor change with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthlySummaries, selectedId, resolvedTheme]);

  if (loading) {
    return <Spinner />;
  }

  const categories = stats?.categories ?? [];
  const shownCategories = showAllCategories
    ? categories
    : categories.slice(0, CATEGORIES_SHOWN);
  const categoryTotal = categories.reduce((sum, c) => sum + c.amount, 0);
  const largest = categories[0]?.amount || 1;

  return (
    <div className="page active px-4 pb-4 text-on-surface min-h-screen lg:px-10 lg:pt-4 lg:max-w-6xl lg:mx-auto">
      <header className="flex items-center h-16">
        <h1 className="text-title-lg">Analytics</h1>
      </header>

      {monthlySummaries.length === 0 ? (
        <div className="mt-8 rounded-m3-lg bg-surface-container-low py-10 text-center text-on-surface-variant">
          <span className="material-symbols-outlined text-[32px]">
            analytics
          </span>
          <p className="text-body-md mt-1">No analytics yet</p>
        </div>
      ) : (
        <>
          {/* Month picker */}
          <div
            role="tablist"
            aria-label="Month"
            className="flex gap-2 overflow-x-auto -mx-4 px-4 pb-1 no-scrollbar"
          >
            {[...monthlySummaries].reverse().map((s) => {
              const isSelected = s.id === selectedId;
              return (
                <button
                  key={s.id}
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => {
                    setSelectedId(s.id);
                    setShowAllCategories(false);
                  }}
                  className={`h-8 px-3 shrink-0 inline-flex items-center gap-1 rounded-m3-sm text-label-lg border transition-colors ${
                    isSelected
                      ? 'bg-secondary-container text-on-secondary-container border-transparent'
                      : 'border-outline text-on-surface-variant hover:bg-on-surface/5'
                  }`}
                >
                  {isSelected && (
                    <span className="material-symbols-outlined text-[18px] -ml-1">
                      check
                    </span>
                  )}
                  {monthName(s.id, 'short')} {s.id.slice(2, 4)}
                </button>
              );
            })}
          </div>

          {/* Wide screens: the chart beside the month's figures. */}
          <div className="lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:gap-6 lg:items-start lg:mt-4">
            {/* Spending by month */}
            <section className="mt-4 lg:mt-0 rounded-m3-lg bg-surface-container-low p-4 lg:p-6">
              <h2 className="text-title-sm">Spent per month</h2>
              <p className="text-body-sm text-on-surface-variant">
                Tap a bar to see that month
              </p>
              <div className="h-44 lg:h-72 mt-3">
                <Bar data={chart.data} options={chart.options} />
              </div>
            </section>

            {stats && (
              <div>
                <h2 className="text-title-md mt-6 lg:mt-0 mb-2 px-1">
                  {monthName(selected.id, 'long')}
                </h2>
                <div className="grid grid-cols-2 gap-3">
                  <Stat label="Spent" value={formatRupees(stats.spent)} />
                  <Stat label="Income" value={formatRupees(stats.income)} />
                  <Stat
                    label="Per day"
                    value={formatRupees(stats.avgPerDay)}
                    detail={`over ${stats.days} ${stats.days === 1 ? 'day' : 'days'}`}
                  />
                  <Stat
                    label="Per transaction"
                    value={formatRupees(stats.avgPerTransaction)}
                    detail={`${stats.count} ${stats.count === 1 ? 'expense' : 'expenses'}`}
                  />
                </div>
              </div>
            )}
          </div>

          {stats && (
            <>
              {/* Categories, ranked; bars share one scale (largest = full). */}
              <section className="mt-6">
                <h2 className="text-title-md mb-2 px-1">Where it went</h2>
                {categories.length === 0 ? (
                  <p className="rounded-m3-lg bg-surface-container-low py-6 text-center text-body-md text-on-surface-variant">
                    No spending this month
                  </p>
                ) : (
                  <div className="rounded-m3-lg bg-surface-container-low px-4 py-2 lg:px-6 lg:py-4 lg:grid lg:grid-cols-2 lg:gap-x-10">
                    {shownCategories.map(({ id, name, amount }) => (
                      <div key={id} className="py-2">
                        <div className="flex justify-between items-baseline gap-3">
                          <span className="text-body-lg truncate">{name}</span>
                          <span className="shrink-0 text-right">
                            <span className="text-title-sm tabular-nums">
                              {formatRupees(amount)}
                            </span>
                            <span className="ml-2 text-label-md text-on-surface-variant tabular-nums inline-block w-9">
                              {categoryTotal > 0
                                ? `${Math.round((amount / categoryTotal) * 100)}%`
                                : ''}
                            </span>
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 rounded-full bg-surface-container-highest">
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{
                              width: `${Math.max(0, (amount / largest) * 100)}%`,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                    {categories.length > CATEGORIES_SHOWN && (
                      <button
                        onClick={() => setShowAllCategories((v) => !v)}
                        className="w-full h-10 mt-1 rounded-full text-label-lg text-primary hover:bg-primary/10 lg:col-span-2"
                      >
                        {showAllCategories
                          ? 'Show fewer'
                          : `Show all ${categories.length}`}
                      </button>
                    )}
                  </div>
                )}
                {stats.adjustments !== 0 && (
                  <p className="mt-2 px-1 text-body-sm text-on-surface-variant flex justify-between">
                    <span>Balance adjustments (in Spent above)</span>
                    <span className="tabular-nums">
                      {formatRupees(stats.adjustments)}
                    </span>
                  </p>
                )}
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
};
