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

One-time data migrations live in `scripts/` (firebase-admin, dry run by default, `--apply` to write, covered by a functional test). Once applied to live data they can be deleted; git history keeps them.

Tests are business logic only; there are no component/render tests. Unit tests (`tests/unit/`) cover the pure functions in `src/lib/transactions.js`. Functional tests (`tests/functional/`) run `src/lib/transactionStore.js` against a real Firestore emulator: the `test:functional` script wraps Vitest in `firebase emulators:exec` with the demo project `demo-expense-tracker` (no real Firebase project is touched). They need the global `firebase` CLI and Java 11+. Each functional test uses a fresh random uid, so no cleanup is needed between tests.

**Cloud Functions** live in `functions/` (own `package.json`, Node 22, Firebase Functions v2, `asia-south1`; needs the Blaze plan) and are deployed by hand with `firebase deploy --only functions`; CI does not deploy them. Handler logic sits in `functions/src/` as plain functions taking `db` and injected dependencies, tested from `tests/functional/` against the emulator. Install with `cd functions && npm install`.

Security rules (`firestore.rules`) and indexes (`firestore.indexes.json`) live in the repo and are deployed separately with `firebase deploy --only firestore` (the CI workflow deploys hosting only). Rules allow two hard-coded uids, each only under `users/{uid}` and `analytics/{uid}`. The emulator enforces the rules, so client-side functional tests sign in through `@firebase/rules-unit-testing` (`tests/functional/emulator.js`) as an allowed uid and clear the database before each test; test files therefore run serially.

A Husky pre-commit hook runs lint-staged (`prettier --write` then `eslint --fix` on staged `{src,tests}/**/*.{js,jsx}`). The deploy workflow runs `npm test` (unit tests only) before building; functional tests are not run in CI.

Env vars (`VITE_API_KEY`, `VITE_AUTH_DOMAIN`, `VITE_PROJECT_ID`, `VITE_STORAGE_BUCKET`, `VITE_MESSAGING_SENDER_ID`, `VITE_APP_ID`, `VITE_SENTRY_DSN`) come from `.env.local`. Pushing to `main` auto-deploys to Firebase Hosting via `.github/workflows/deploy.yml` — there is no staging step.

## Architecture

**Business logic lives in `src/lib/`.** `transactions.js` is pure (no Firestore/React): balance and analytics effects, `involvedAccountIds`, `joinTransaction`, analytics doc ids, adjustment transactions, and joint-account shares. `transactionStore.js` turns those effects into atomic Firestore writes (`saveTransaction`, `deleteTransactions`) and owns account and category writes. Put new business rules here so they stay testable.

**`src/App.jsx` is the state and wiring layer.** It owns auth state and the Firestore `onSnapshot` subscriptions (accounts, categories, and only the 10 most recent transactions), and calls into `src/lib` for writes. Shared data and helpers reach pages through `AppDataContext` (`useAppData()` from `src/context/appData.js`: `user`, `accounts`/`allAccounts`/`accountsById`, `categories`/`categoriesById`, `join`, `recentTransactions`, `showError`, `openSelectionSheet(title, items, currentValue, onSelect)` (items may carry a `label` shown in place of the `value`), `showConfirmation`); page-specific callbacks (`onSave`, `onBack`, `onDelete`, ...) stay props. App also hosts the global UI singletons — `SelectionSheet`, `ConfirmationModal` (via `showConfirmation`), and `ErrorSnackbar`.

Exceptions that query Firestore directly: `AllTransactionsPage` (paginated/filtered transaction queries, filtering accounts with `array-contains-any` on `involvedAccountIds`), and `HomePage` / `AnalyticsPage` (read the `analytics` collections).

Edit flows navigate to the add page with `navigate('/add-…', { state: { initialData: item } })`; the add page treats the presence of `initialData` as edit mode. `handleBack` sends bottom-nav tabs back to `/` and otherwise calls `navigate(-1)`.

### Firestore data model

Money is stored as **whole paise** in `*Paise` fields; the UI works in rupees. Read converters in `src/lib/money.js` (`transactionConverter`, `accountConverter`, `analyticsConverter`, used with `.withConverter()`) turn stored docs into rupee fields with the familiar names (`amount`, `balance`, ...). Only `src/lib/transactionStore.js` writes money documents (`saveTransaction`, `deleteTransactions`, `saveAccount`); it takes rupees and ids and stores paise and ids.

**Transactions and analytics store only ids** (data model v3). Names live on the account and category documents; screens join them in memory with `joinTransaction(tx, accountsById, categoriesById)` (`useAppData().join`), which adds display-only `category`/`source`/`destination`. So a rename is one write, and accounts or categories are never removed while referenced: a used account is closed (`deleteAccounts` refuses it), a category is only hidden (`hideCategories`; rules forbid deleting categories). The type of a category is fixed once created. Shapes are documented in `src/lib/types.js`.

```
users/{uid}/transactions/{id}  type ('Expense'|'Income'|'Transfer'), categoryId, date, notes,
                               sourceId, destinationId (null: unused side or the partner),
                               amountPaise, splitAmountPaise, involvedAccountIds (for filtering),
                               myShare (joint Expense/Income), splitwiseAmountPaise (joint funding Transfers),
                               archived, archivedCount (monthly summaries),
                               txnRef (bank transaction id, when added from an alert email)
users/{uid}/accounts/{id}      name, type (Bank|Credit Card|Wallet|Splitwise), balancePaise, myShare (joint only), closed
users/{uid}/categories/{id}    name, transactionType, hidden, adjustment (the two balance-adjustment categories)
analytics/{uid}/monthlyPaise/{YYYY-MM}     totals + per-category maps in paise, keyed by categoryId
analytics/{uid}/dailyPaise/{YYYY-MM-DD}    same shape as monthly
analytics/{uid}/monthly|daily/...          pre-paise rupee analytics, read-only backup
users/{uid}/pending/{gmail_<messageId>}    imported email waiting for review: source, sender, messageId,
                                           from, subject, text, date, receivedAt, status ('new'|'added'|'dismissed'), transactionId
importSenders/{email}                      allowlist for email import: uid, audience
users/{uid}/settings/merchantCategories     categories: { 'Expense|GROCERY MART': categoryId }, the last
                                           category chosen per merchant for imported emails
users/{uid}/pending/{splitwise_<expenseId>}  Splitwise expense waiting for review: source, expenseId, description,
                                           cost, currency, date, payment, category, myPaid, myOwed, others,
                                           deleted, status ('new'|'added'|'changed'|'dismissed'), transactionId,
                                           previous (amounts the transaction was made from, while 'changed')
users/{uid}/lounges/{id}                   lounge access per credit card: cardId, program, kind ('unlimited'|'counted'),
                                           allowance, period ('quarter'|'year'|'cardYear'|'total'), startMonth, membershipNumber (the program's card no.), spendNeeded (rupees)
                                           + spendWindow ('previousQuarter'|'last3Months'), notes, visits (dates)
users/{uid}/settings/splitwise             sync status for the app (server-written): linked, name, lastSyncAt, lastError
splitwiseLinks/{uid}                       Splitwise API key (owner write-only, never readable) + server sync state
```

`firestore.rules` rejects writes containing the old rupee fields (`amount`, `balance`, ...), transaction writes carrying names (`category`, `source`, `destination`, `involvedAccounts`) or lacking `categoryId`, analytics writes under an `undefined` category key, and writes to the old analytics collections, so an outdated cached copy of the app fails instead of corrupting data. `scripts/migrate-v3.mjs` converted v2 data to ids (dry run by default, `--apply --backup <file>` to write; refuses if any name or total would change; idempotent; covered by `tests/functional/migrateV3.test.js`).

### Invariants every transaction write must preserve

Account balances and analytics are **denormalized aggregates** maintained with `increment()` in the same batch/transaction as the transaction document. The rules are computed once in `computeTransactionEffects(tx, sign, accounts)` (`src/lib/transactions.js`, operating on stored docs in paise) and written by `applyTransactionEffects` (`src/lib/transactionStore.js`): create applies (+1), delete reverts (-1) inside `runTransaction`, edit reverts the stored version and applies the new one inside `runTransaction`. Accounts are fetched fresh (`fetchAccounts`) before each write rather than taken from the snapshot cache. Change balance/analytics logic there, not at call sites:

- **Account balances:** Expense debits the source; Income credits the destination; Transfer moves between both. Accounts are resolved **by `sourceId`/`destinationId`** only.
- **Splitwise:** when `splitAmountPaise > 0` on an Expense, the account with `type === 'Splitwise'` is credited, analytics record only `amount - splitAmount`, and that account's id is added to `involvedAccountIds`.
- **Analytics docs:** fields `totalExpense`, `totalIncome`, `numExpenseTransactions`, `numIncomeTransactions`, `numTransferTransactions`, and maps `expenseCategoryTotals`, `incomeCategoryTotals`, `transferCategoryTotals` (amounts in paise, `num*` are counts), category maps keyed by `categoryId`, written with `set(..., { merge: true })` to both the monthly and daily doc for the transaction's date in **`APP_TIME_ZONE` (Asia/Kolkata)**, regardless of the device's zone (`getAnalyticsIds`).
- **`involvedAccountIds`:** computed in `prepareTransaction`; it powers account filtering on the transactions page (Firestore indexes in `firestore.indexes.json` rely on it), so it must stay accurate.
- **Joint accounts (`myShare` < 1, e.g. 0.5):** hold their **real** balance; amounts are never halved or doubled in the UI. Expense/Income inside a joint account count `amount × myShare` in analytics (`myShare` is copied onto the transaction so reverts stay correct). Only *funding* Transfers touch Splitwise: money crossing between the joint account and someone's own money stores a signed `splitwiseAmountPaise` (see `computeSplitwiseAmount`). The partner side of such a Transfer is `null` in storage and `PARTNER` in the form. Funding Transfers are never income/expense. `prepareTransaction` derives both fields at save time; the home page and account cards show the real balance with your share (`myShareOfBalance`) alongside.
- **Balance adjustments** (`AdjustmentPage`) are saved as ordinary Income/Expense transactions under the hidden categories flagged `adjustment` (`ensureAdjustmentCategories` creates them if missing); Home and Analytics keep them apart by that flag.
- An account's balance is only set on creation; `saveAccount` updates only `name`/`type` on edit.
- **Archived summaries** (`src/lib/archive.js`, More → Clean up): transactions before the start of the month `ARCHIVE_AFTER_MONTHS` (6) back are replaced by one row per month + type + category + accounts + `myShare`, with summed paise, `archived: true` and `archivedCount`, dated the 1st of the month (IST). `applyArchivePlan` writes them **without** applying or reverting effects (balances and analytics are already correct), so summaries are read-only: `saveTransaction`/`deleteTransactions` refuse them (`ARCHIVED_READ_ONLY`). Re-running merges late additions into the month's summary.
- **Closed accounts** (`closed: true`, `setAccountClosed`, zero balance only) stay in Firestore so old transactions and summaries still resolve. `useAppData().accounts` is open accounts only; `allAccounts` includes closed ones (Accounts page, History filter, lookups when editing).

### Other

- **Email import** (`docs/email-import-plan.md`, setup in `docs/email-import-setup.md`): an Apps Script in each Gmail account (`scripts/gmail-import/`, read-only Gmail) POSTs emails labelled `Transactions` with its Google identity token to the `importEmail` function (`functions/src/importEmail.js`), which checks the token's email and audience against `importSenders` and creates the pending doc (idempotent by message id). Only the function creates pending docs; the app may only change `status`/`transactionId`. Accounts may carry `last4` (digit strings, `parseLast4`) for matching alerts. Users manage `importSenders` in More → Auto import → Email (`src/lib/importSenders.js`). `src/lib/emailParse.js` (pure) reads a pending email per bank pattern (`parseAlert`, tested against the masked samples in `tests/fixtures/emails/`) and turns it into form fields (`suggestTransaction`, accounts matched by `last4`); new banks or formats get a pattern there plus a fixture. When the patterns give no category, the one last chosen for the merchant is suggested (`merchantKey` normalises names; `saveTransaction` with `rememberMerchant` records it in the same batch). `/inbox` (`InboxPage`) lists `status == 'new'` emails (`useAppData().pending`); Add calls `saveTransaction` with `pendingId`, which marks the email `added` in the same batch; Edit opens the add form with route state `prefill` (not `initialData`, which means edit).
- **Splitwise import** (More → Auto import → Splitwise, `src/components/SplitwiseSection.jsx`): each user saves a personal Splitwise API key to `splitwiseLinks/{uid}` (rules: owner may set or delete, nobody may read). The `syncSplitwise` function (`functions/src/splitwiseSync.js`, every 15 minutes; `syncSplitwiseNow` callable for the signed-in user) fetches expenses updated since the last run and queues them as `splitwise_<expenseId>` pending items; a new item is refreshed while `new`, an `added` one becomes `changed` (with `previous`) only when amounts, shares or deletion change. `src/lib/splitwiseParse.js` (pure) maps them: others paid → Expense of your share from the Splitwise account; you paid → Expense of what you paid with the others' part as split, paired with the matching card alert in the Inbox (`pairWithAlerts`, saved together via `alsoPendingId`) or put onto the transaction already added (edit with `pendingId`); settle-up → Transfer with Splitwise. Categories: merchant memory on the description, then `guessCategory` from Splitwise's category and the description. The weekly prune keeps added Splitwise items 180 days (they link transaction ↔ expense).
- **Lounge access** (More → Lounge access, `src/pages/LoungesPage.jsx`): which credit card gives which airport lounge program, unlimited or N visits per period. Visits are stored as dates and `loungeStatus` (`src/lib/lounges.js`, pure, IST periods) counts those in the current period, so "remaining" resets by itself. A spend condition is checked against the card's Expenses in that window (`cardSpend`). `src/lib/loungeCatalog.js` holds the known benefits of the user's cards (matched by account name), offered as suggestions; update it when banks change terms.
- Styling: Material 3. `scripts/generate-theme.mjs` (`npm run theme`) generates `src/theme.css`, the light/dark colour roles from one seed colour, as CSS variables; `tailwind.config.js` maps them to Tailwind colours (`bg-surface-container-low`, `text-on-surface-variant`, `bg-primary`, ...) and adds the M3 type (`text-title-md`, ...) and shape (`rounded-m3-lg`, ...) scales. Use these instead of raw Tailwind colours. Shared building blocks (top app bars, list rows, text fields, FAB, empty state) are in `src/components/m3.jsx`.
- Wide screens (≥ 1024 px, Tailwind `lg:`; `useIsWide()` in `src/hooks/useIsWide.js` for JS) get a `NavigationRail` instead of `BottomNav`, two-column Home and Analytics, and History with a filter panel and a details pane. Add/Edit opens as a `SideSheet` over the current page (route state `background`, see `openTransactionForm` in `App.jsx`) or, on History, in the details pane; `AddTransactionPage` takes `embedded` for that. Wide-only styling goes behind `lg:` so phones are unchanged.
- Theme: `ThemeProvider` (`src/context/ThemeContext.jsx`) stores `'light' | 'dark' | 'system'` in `localStorage` and toggles the `dark` class on `<html>`; the context and `useTheme` hook live in `src/context/theme.js` so `.jsx` files export only components (ESLint `react-refresh/only-export-components`).
- PWA via `vite-plugin-pwa` (`registerType: 'autoUpdate'`); `src/swRegistration.js` prompts the user to reload when a new version is available.
- Formatting: Prettier config in `.prettierrc.json`; ESLint allows unused vars matching `^[A-Z_]`.
