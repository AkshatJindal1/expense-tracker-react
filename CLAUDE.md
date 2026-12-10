# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Personal expense tracker PWA: React 19 + Vite, Tailwind CSS (class-based dark mode), React Router v7, Firebase Auth (Google) + Firestore, Chart.js, Sentry. Plain JavaScript/JSX — no TypeScript.

## Commands

```bash
npm run dev           # Vite dev server (bound to all interfaces via --host)
npm run build         # Production build to dist/
npm run preview       # Serve the production build
npm run lint          # ESLint
npm run format        # Prettier write on src/ and tests/
npm run format:check  # Prettier check
npm test              # Unit tests (Vitest, no emulator needed)
npm run test:watch    # Unit tests in watch mode
npm run test:functional  # Functional tests against the Firestore emulator
npm run test:all      # Both, inside the emulator
npx vitest run --project unit -t "Splitwise"   # Single test by name
```

`scripts/migrate-joint-accounts.mjs` is the one-time switch from the old `isShared` model (dry run by default; usage in its header). It uses firebase-admin and is covered by `tests/functional/migrateJointAccounts.test.js`.

Tests are business logic only; there are no component/render tests. Unit tests (`tests/unit/`) cover the pure functions in `src/lib/transactions.js`. Functional tests (`tests/functional/`) run `src/lib/transactionStore.js` against a real Firestore emulator: the `test:functional` script wraps Vitest in `firebase emulators:exec` with the demo project `demo-expense-tracker` (no real Firebase project is touched). They need the global `firebase` CLI and Java 11+. Each functional test uses a fresh random uid, so no cleanup is needed between tests.

Security rules (`firestore.rules`) and indexes (`firestore.indexes.json`) live in the repo and are deployed separately with `firebase deploy --only firestore` (the CI workflow deploys hosting only). Rules allow two hard-coded uids, each only under `users/{uid}` and `analytics/{uid}`. The emulator enforces the rules, so client-side functional tests sign in through `@firebase/rules-unit-testing` (`tests/functional/emulator.js`) as an allowed uid and clear the database before each test; test files therefore run serially.

A Husky pre-commit hook runs lint-staged (`prettier --write` then `eslint --fix` on staged `{src,tests}/**/*.{js,jsx}`). The deploy workflow runs `npm test` (unit tests only) before building; functional tests are not run in CI.

Env vars (`VITE_API_KEY`, `VITE_AUTH_DOMAIN`, `VITE_PROJECT_ID`, `VITE_STORAGE_BUCKET`, `VITE_MESSAGING_SENDER_ID`, `VITE_APP_ID`, `VITE_SENTRY_DSN`) come from `.env.local`. Pushing to `main` auto-deploys to Firebase Hosting via `.github/workflows/deploy.yml` — there is no staging step.

## Architecture

**Business logic lives in `src/lib/`.** `transactions.js` is pure (no Firestore/React): balance and analytics effects, `involvedAccounts`, analytics doc ids, adjustment transactions, and shared-account halving/doubling. `transactionStore.js` turns those effects into atomic Firestore writes (`saveTransaction`, `deleteTransactions`). Put new business rules here so they stay testable.

**`src/App.jsx` is the state and wiring layer.** It owns auth state, the Firestore `onSnapshot` subscriptions (accounts, categories, and only the 10 most recent transactions), and calls into `src/lib` for transaction writes; account/category CRUD is still inline. Pages are mostly presentational and receive data and callbacks as props. App also hosts the global UI singletons — `SelectionSheet` (opened via the `openSelectionSheet(title, items, currentValue, onSelect)` prop), `ConfirmationModal` (via `showConfirmation`), and `ErrorSnackbar` (via `showError`).

Exceptions that query Firestore directly: `AllTransactionsPage` (paginated/filtered transaction queries, filtering accounts with `array-contains-any` on `involvedAccounts`), and `HomePage` / `AnalyticsPage` (read the `analytics` collections).

Edit flows navigate to the add page with `navigate('/add-…', { state: { initialData: item } })`; the add page treats the presence of `initialData` as edit mode. `handleBack` sends bottom-nav tabs back to `/` and otherwise calls `navigate(-1)`.

### Firestore data model

```
users/{uid}/transactions/{id}  amount, type ('Expense'|'Income'|'Transfer'), category, source, destination,
                               date, notes, splitAmount, involvedAccounts,
                               myShare (joint Expense/Income), splitwiseAmount (joint funding Transfers)
users/{uid}/accounts/{id}      name, type (Bank|Credit Card|Wallet|Splitwise), balance, myShare (joint only)
users/{uid}/categories/{id}    name, transactionType
analytics/{uid}/monthly/{YYYY-MM}     totals + per-category maps (see below)
analytics/{uid}/daily/{YYYY-MM-DD}    same shape as monthly
```

### Invariants every transaction write must preserve

Account balances and analytics are **denormalized aggregates** maintained with `increment()` in the same batch/transaction as the transaction document. The rules are computed once in `computeTransactionEffects(tx, sign, accounts)` (`src/lib/transactions.js`) and written by `applyTransactionEffects` (`src/lib/transactionStore.js`): create applies (+1), delete reverts (-1) inside `runTransaction`, edit reverts the stored version and applies the new one inside `runTransaction`. Accounts are fetched fresh (`fetchAccounts`) before each write rather than taken from the snapshot cache. Change balance/analytics logic there, not at call sites:

- **Account balances:** Expense debits `source`; Income credits `destination`; Transfer moves between both. Accounts are referenced on transactions **by name**, not id, and resolved via `accounts.find(a => a.name === …)` — renaming an account orphans its transactions.
- **Splitwise:** when `splitAmount > 0` on an Expense, the account with `type === 'Splitwise'` is credited `splitAmount`, analytics record only `amount - splitAmount`, and `'Splitwise'` is added to `involvedAccounts`.
- **Analytics docs:** fields `totalExpense`, `totalIncome`, `numExpenseTransactions`, `numIncomeTransactions`, `numTransferTransactions`, and maps `expenseCategoryTotals`, `incomeCategoryTotals`, `transferCategoryTotals`, written with `set(..., { merge: true })` to both the monthly and daily doc for the transaction's date (local time).
- **`involvedAccounts`:** computed in `handleSaveTransaction`; it powers account filtering on the transactions page, so it must stay accurate.
- **Joint accounts (`myShare` < 1, e.g. 0.5):** hold their **real** balance; amounts are never halved or doubled in the UI. Expense/Income inside a joint account count `amount × myShare` in analytics (`myShare` is copied onto the transaction so reverts stay correct). Only *funding* Transfers touch Splitwise: money crossing between the joint account and someone's own money stores a signed `splitwiseAmount` (see `computeSplitwiseAmount`). The partner side of such a Transfer is `null` in storage and `PARTNER` in the form. Funding Transfers are never income/expense. `prepareTransaction` derives both fields at save time; the home page and account cards show the real balance with your share (`myShareOfBalance`) alongside.
- **Balance adjustments** (`AdjustmentPage`) are saved as ordinary Income/Expense transactions with categories `Income Adjustment` / `Expense Adjustment`.
- An account's balance is only set on creation; editing an account deletes `balance` from the update payload.

### Other

- Theme: `ThemeProvider` (`src/context/ThemeContext.jsx`) stores `'light' | 'dark' | 'system'` in `localStorage` and toggles the `dark` class on `<html>`; the context and `useTheme` hook live in `src/context/theme.js` so `.jsx` files export only components (ESLint `react-refresh/only-export-components`).
- PWA via `vite-plugin-pwa` (`registerType: 'autoUpdate'`); `src/swRegistration.js` prompts the user to reload when a new version is available.
- Formatting: Prettier config in `.prettierrc.json`; ESLint allows unused vars matching `^[A-Z_]`.
