# Cloud Expense Tracker

A personal finance PWA built with React and Firebase. It tracks expenses, income and transfers across bank accounts, credit cards, wallets and Splitwise. It can also pick up transactions on its own: from bank alert emails and from Splitwise, for you to confirm in an Inbox.

> **This is a private, invite-only app.** The hosted instance runs on the owner's Firebase project and billing account. Only accounts the owner has approved can use it. There is no sign-up. To use the app yourself, [run your own copy](#run-your-own-copy). It's free to fork, and you pay for your own Firebase usage.

## Features

- **Transactions:** add, edit and delete expenses, income and transfers, with categories and notes.
- **Accounts:** Bank, Credit Card, Wallet and Splitwise. Live balances, and joint accounts shared with a partner (your share shown alongside the real balance).
- **Splitwise splits:** put part of an expense on Splitwise. Only your share counts as spending.
- **Analytics:** month-on-month spending and category breakdowns. Totals are kept up to date on every write, so charts load instantly.
- **History:** filter by date, type and account. Sort by date or amount.
- **Balance adjustments:** match an account to its real balance.
- **Clean up:** older transactions are archived into monthly summaries. Unused accounts are closed.
- **Auto import** (optional, needs Cloud Functions):
  - **Bank alert emails:** a Gmail filter labels alerts. A small Apps Script in your Gmail sends only those emails to the app, and the app reads the amount, card or account, and merchant. Supported: Axis, HDFC, HSBC and ICICI alert formats.
  - **Splitwise:** expenses and settle-ups are fetched every 15 minutes. If you paid, the split is matched to your card transaction. Edits and deletions on Splitwise are flagged.
  - **Inbox:** everything imported waits there for one-tap Add, Edit or Dismiss. Categories are remembered per merchant, and duplicates are flagged.
- **Installable PWA:** works on phones and desktops. Wide screens get a navigation rail and side panels. Light, dark and system themes.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite, React Router 7 |
| Styling | Tailwind CSS with Material 3 colour, type and shape tokens |
| Data | Firebase Firestore (security rules in `firestore.rules`) |
| Auth | Firebase Auth (Google sign-in) |
| Server | Cloud Functions for Firebase (Node 22, `asia-south1`) for auto import |
| Charts | Chart.js |
| Errors | Sentry |
| Hosting, CI | Firebase Hosting, GitHub Actions (deploys on push to `main`) |
| Tests | Vitest: unit tests, plus functional tests on the Firestore emulator |

## Access and privacy

Who can use the hosted instance is decided in one place, and only the owner can change it:

- **`firestore.rules` lists the allowed sign-ins** by Firebase user id (`isAllowedUser`). Anyone can sign in with Google, but every read and write from an account not on the list is refused. Each allowed user can reach only their own data.
- **Only the Firebase project owner can deploy rules,** so only the owner can add or remove people. Changing the rules in a fork or a pull request does nothing to the hosted instance until the owner deploys it.
- **The Cloud Functions follow the same list.** Email import only accepts Gmail accounts that an allowed user has registered in the app, and checks each email's Google identity token against that entry. Splitwise sync only runs for allowed users who linked a key.
- **Imported data is kept briefly.** The app holds an email's text only until you add or dismiss it, and deletes imported emails after 30 days. The Apps Script runs in your own Google account with read-only Gmail access, and sends only emails carrying your chosen label. Splitwise API keys can be written by their owner but never read back by the app; only the server reads them.

**For the owner, adding or removing someone:**
1. Ask them to sign in to the app once.
2. Copy their user id from Firebase console → Authentication.
3. Add it to, or remove it from, the list in `firestore.rules`, then run `firebase deploy --only firestore:rules`.
4. Removing someone blocks access immediately. Their data stays in Firestore until you delete it.

## Run your own copy

You need Node 22+, the Firebase CLI (`npm i -g firebase-tools`), and a Google account. Java 11+ is only needed for the functional tests.

1. **Fork and install**
   ```bash
   git clone https://github.com/<you>/expense-tracker-react.git
   cd expense-tracker-react
   npm install
   ```
2. **Create a Firebase project** at [console.firebase.google.com](https://console.firebase.google.com):
   - Enable **Authentication → Google** and **Firestore**.
   - Add a **Web app** and copy its config into `.env.local`:
   ```env
   VITE_API_KEY=...
   VITE_AUTH_DOMAIN=<project>.firebaseapp.com
   VITE_PROJECT_ID=<project>
   VITE_STORAGE_BUCKET=<project>.appspot.com
   VITE_MESSAGING_SENDER_ID=...
   VITE_APP_ID=...
   VITE_SENTRY_DSN=            # optional
   ```
   - Then point the CLI at your project: `firebase login`, then `firebase use --add <project>`.
3. **Allow yourself**
   - Run `npm run dev` and sign in once. The app shows nothing yet.
   - Copy your user id from Firebase console → Authentication.
   - Put it in the `isAllowedUser` list in `firestore.rules`, in place of the ids there. Do the same for `OWNER` / `OTHER_ALLOWED` in `tests/functional/emulator.js`.
   - Deploy the rules and indexes:
   ```bash
   firebase deploy --only firestore
   ```
4. **Host it**
   - Run `npm run build && firebase deploy --only hosting`.
   - Or let GitHub Actions deploy on every push to `main`. Add these repository secrets: `FIREBASE_SERVICE_ACCOUNT` (from `firebase init hosting:github`) and the `VITE_*` values above.
5. **Optional: auto import.** This needs the **Blaze** (pay-as-you-go) plan, because it uses Cloud Functions. Personal use stays within the free tier, but set a budget alert in Google Cloud Billing anyway.
   ```bash
   cd functions && npm install && cd ..
   firebase deploy --only functions
   ```
   - **Email:** follow [`docs/email-import-setup.md`](docs/email-import-setup.md): a Gmail filter, the Apps Script in `scripts/gmail-import/`, and then More → Auto import → Email in the app.
   - **Splitwise:** register an app at [secure.splitwise.com/apps](https://secure.splitwise.com/apps), then paste its API key in More → Auto import → Splitwise.
   - **Your bank's alerts:** if your bank's emails aren't recognised, add a pattern in `src/lib/emailParse.js` with a masked sample in `tests/fixtures/emails/`.

## Development

```bash
npm run dev              # dev server
npm run build            # production build
npm run lint             # ESLint
npm run format           # Prettier
npm test                 # unit tests (no emulator needed)
npm run test:functional  # Firestore emulator tests (Firebase CLI + Java 11+)
```

- **Code layout:** business rules live in `src/lib/`. Pure logic is in `transactions.js`, `emailParse.js` and `splitwiseParse.js`. Firestore writes go through `transactionStore.js`, which keeps balances and analytics in step with every transaction.
- **Cloud Function handlers** are in `functions/src/`, tested from `tests/functional/`.
- **More detail:** [`CLAUDE.md`](CLAUDE.md) describes the architecture, data model and the rules every write must keep. The email import design is in [`docs/email-import-plan.md`](docs/email-import-plan.md).

## Data model (summary)

Money is stored as whole paise. Transactions store account and category ids only; names live on the account and category documents.

```
users/{uid}/transactions/{id}    type, categoryId, sourceId, destinationId, date, notes, amountPaise, splitAmountPaise, ...
users/{uid}/accounts/{id}        name, type, balancePaise, myShare (joint), last4 (alert matching), closed
users/{uid}/categories/{id}      name, transactionType, hidden
users/{uid}/pending/{id}         imported emails and Splitwise items waiting in the Inbox
analytics/{uid}/monthlyPaise/... and dailyPaise/...   totals per month and day, kept in step on every write
importSenders/{email}            Gmail accounts allowed to send alerts, per user
splitwiseLinks/{uid}             Splitwise API key (write-only for its owner)
```
