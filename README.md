# Cloud Expense Tracker

A personal finance tracking PWA built with React and Firebase. Track expenses, income, and transfers across multiple accounts with real-time sync across devices.

## Features

- **Transaction Management** — Add, edit, and delete expenses, income, and transfers
- **Account Balances** — Real-time balance tracking across Bank, Credit Card, Wallet, and Splitwise accounts
- **Splitwise Integration** — Split expenses and track the shared portion separately
- **Balance Adjustment** — Correct account balances when they drift from reality
- **Analytics** — Month-on-month spending charts and category breakdowns for the last 6 months
- **Filters & Search** — Filter transactions by date range, type, and account; sort by date or amount
- **Dark Mode** — Light, dark, and system theme support
- **PWA** — Installable on mobile and desktop, works offline
- **Google Auth** — Sign in with Google, data is private per user

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite |
| Styling | Tailwind CSS |
| Routing | React Router v7 |
| Backend | Firebase Firestore |
| Auth | Firebase Auth (Google) |
| Charts | Chart.js + react-chartjs-2 |
| Error Tracking | Sentry |
| Hosting | Firebase Hosting |
| CI/CD | GitHub Actions |

## Project Structure

```
src/
├── components/
│   ├── forms/          # AmountInput, DateTimeInputs, FormRow, SplitwiseInput
│   ├── AccountCard.jsx
│   ├── CategoryCard.jsx
│   ├── TransactionCard.jsx
│   ├── BottomNav.jsx
│   ├── SelectionSheet.jsx
│   ├── FilterSheet.jsx
│   ├── ConfirmationModal.jsx
│   ├── ErrorSnackbar.jsx
│   ├── Spinner.jsx
│   └── ThemeToggle.jsx
├── context/
│   └── ThemeContext.jsx
├── pages/
│   ├── HomePage.jsx
│   ├── AddTransactionPage.jsx
│   ├── AllTransactionsPage.jsx
│   ├── AnalyticsPage.jsx
│   ├── AccountsPage.jsx
│   ├── AddAccountPage.jsx
│   ├── CategoriesPage.jsx
│   ├── AddCategoryPage.jsx
│   ├── AdjustmentPage.jsx
│   ├── MorePage.jsx
│   └── LoginPage.jsx
├── App.jsx
├── firebase.js
└── main.jsx
```

## Getting Started

### Prerequisites

- Node.js 20+
- A Firebase project with Firestore and Google Auth enabled

### Installation

```bash
git clone https://github.com/your-username/cloud-expense-tracker.git
cd cloud-expense-tracker
npm install
```

### Environment Variables

Create a `.env.local` file in the root:

```env
VITE_API_KEY=your_firebase_api_key
VITE_AUTH_DOMAIN=your_project.firebaseapp.com
VITE_PROJECT_ID=your_project_id
VITE_STORAGE_BUCKET=your_project.appspot.com
VITE_MESSAGING_SENDER_ID=your_sender_id
VITE_APP_ID=your_app_id
VITE_SENTRY_DSN=your_sentry_dsn
```

### Run Locally

```bash
npm run dev
```

### Build

```bash
npm run build
```

## Firestore Data Model

```
users/{uid}/
  transactions/{txId}    — amount, type, category, source, destination, date, notes, splitAmount, involvedAccounts
  accounts/{accountId}   — name, type, balance
  categories/{catId}     — name, transactionType

analytics/{uid}/
  monthly/{YYYY-MM}      — totalIncome, totalExpense, expenseCategoryTotals, incomeCategoryTotals, numExpenseTransactions
  daily/{YYYY-MM-DD}     — same shape as monthly
```

## Deployment

Deployments to Firebase Hosting are triggered automatically on push to `main` via GitHub Actions.

Required GitHub secrets:

```
FIREBASE_SERVICE_ACCOUNT
VITE_API_KEY
VITE_AUTH_DOMAIN
VITE_PROJECT_ID
VITE_STORAGE_BUCKET
VITE_MESSAGING_SENDER_ID
VITE_APP_ID
VITE_SENTRY_DSN
```

## Scripts

```bash
npm run dev          # Start dev server
npm run build        # Production build
npm run lint         # ESLint
npm run format       # Prettier
npm run preview      # Preview production build locally
```