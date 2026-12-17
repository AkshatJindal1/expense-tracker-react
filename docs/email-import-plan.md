# Plan: import transactions from bank alert emails

Status: agreed 2026-12-13, being built on branch `email-import`.
Done: `last4` on accounts, rules, `importEmail` function, Apps Script, Email import page,
parser (`src/lib/emailParse.js`, 14 masked samples in `tests/fixtures/emails/`), Inbox page.
Next: try it live; push notifications; Claude fallback only if patterns fall short.

Decided 2026-12-14: foreign-currency spends leave the ₹ amount for the user (shown as e.g.
"USD 31.5"); refunds are Income to the card (an Income category named like Refund/Cashback
if one exists); likely duplicates are flagged, not dropped; transfers naming the user
(e.g. IMPS/.../TESTUSER) are suggested as own-account Transfers with the other side to pick.

## Goal

Bank, card and wallet alert emails become **suggested transactions** that the user
confirms in one tap. Nothing is saved to `transactions` without that tap, so balances,
analytics, Splitwise and joint-account rules keep going through `saveTransaction`.

Only emails the user's own Gmail filter labels ever leave Gmail. No password, API key or
OAuth token for Gmail is stored anywhere: Google's identity token proves which Gmail
account is calling.

```
Gmail filter (per Gmail account) → label "Transactions"
      │
Apps Script in that Gmail account (every 5 min)
      │  POST { messageId, from, subject, date, text }
      │  Authorization: Bearer ScriptApp.getIdentityToken()
      ▼
Cloud Function importEmail (asia-south1)
      │  verify Google ID token → email + audience → importSenders/{email} → uid
      │  create users/{uid}/pending/gmail_<messageId>   (exists → ignored)
      ▼
App: parse pending emails with src/lib/emailParse.js (patterns, unit tested)
      │  Inbox page: Add / Edit / Dismiss
      ▼
saveTransaction(..., { pendingId })  → transaction + pending marked "added", one write
```

Several Gmail accounts can feed one user (bank alerts in one, Swiggy / wallets in another):
each runs its own copy of the script and is on that user's allowlist.

## 1. Apps Script: `scripts/gmail-import/` (`Code.gs`, `appsscript.json`)

- Scopes: `gmail.readonly` (via the Gmail advanced service, so it cannot send, delete or
  change mail), `script.external_request`, `script.scriptapp`, `openid`, `userinfo.email`.
- Script property `IMPORT_URL`. Nothing secret.
- Every 5 minutes: messages matching `label:Transactions newer_than:2d` that were not sent
  before (ids remembered for 4 days in script properties) → POST plain text (or HTML as text).
  200 → remembered; 400 → logged and skipped; anything else → stops and retries next run.
- `setup()`: checks the label, creates the trigger, logs the identity token's `email` and `aud`.
  `importOlder(days)`: one-off backfill.
- Setup steps: [email-import-setup.md](email-import-setup.md).

## 2. Cloud Function: `functions/` (Firebase Functions v2, Node 22, Blaze plan)

Deployed by hand: `firebase deploy --only functions,firestore`. CI keeps deploying hosting only.

`importEmail` (HTTPS, `asia-south1`, POST only):

1. `verifyIdToken` (google-auth-library): Google-signed, not expired, `email_verified`.
2. `importSenders/{email}` must exist; its `audience` must equal the token's `aud`
   (so a Google token issued to some other app can't be replayed here).
3. Body checks: `messageId` string, `text` ≤ 50k chars, `from`/`subject` ≤ 1k, `date` valid.
4. `create()` `users/{uid}/pending/gmail_<messageId>`; already exists → 200 (idempotent).
5. 401 bad token, 403 not on allowlist / wrong audience, 400 bad body.

The handler logic is a plain function taking `db` and a `verify` callback, so it is
tested against the Firestore emulator without deploying.

## 3. Data model and rules

```
importSenders/{email}           uid, audience?        allowlist; managed in the app
users/{uid}/pending/{id}        source 'gmail', messageId, sender (the Gmail account it came through),
                                from, subject, text, date, receivedAt,
                                status 'new' | 'added' | 'dismissed', transactionId?
users/{uid}/accounts/{id}       + last4 (optional, for matching)
```

- `importSenders`: an allowed user may read and create entries with their own uid (create
  only if the email is unclaimed), update `audience` on their own, and delete their own.
- `pending`: owner reads, deletes, and updates only `status` / `transactionId`. No client creates.
- Parsing results are not stored: the app parses on read, so pattern fixes apply to old emails.

## 4. App

- `last4` on accounts (Add/Edit account form; `saveAccount` stores it on create and edit).
- More → **Email import**: list / add / remove allowlisted Gmail addresses and their audience,
  plus setup instructions with the script.
- `src/lib/emailParse.js`: `parseEmail(pending, accounts, categories)` → suggestion
  `{ type, amount, date, sourceId, destinationId, categoryId, merchant, refNo, matched }`
  from per-sender patterns. Built from the user's masked sample emails.
- App.jsx subscribes to `pending where status == 'new'`; Home shows "N to review".
- `/inbox`: card per email (amount, merchant, account, category, original email on tap,
  "possibly already added" when a transaction with the same amount and account is within
  ±1 day); Add / Edit (add form with route state `prefill`, since `initialData` means edit) /
  Dismiss. Unrecognised emails listed so they can still be added by hand.
- `saveTransaction(db, uid, data, { pendingId })` marks the pending doc in the same batch.

Merchant emails (e.g. Swiggy) only for payments no bank alert covers (wallets); otherwise the
bank alert is the record, to avoid double counting.

## 5. Later

- **Phase 2, on hold: Claude fallback.** Only if the patterns turn out not to work well enough.
  The function (or the app, via the function) asks `claude-haiku-5-5` to read emails no pattern
  recognises; API key in Secret Manager. Billed through Claude Console credits, separately from a
  Claude subscription; about $0.00025 per email.

- Push notifications (FCM web push; needs `injectManifest` service worker; iOS Home Screen app only).
- Auto-add for unambiguous matches, with Undo.
- Weekly scheduled prune of handled pending docs older than 60 days.

## 6. Tests

- Unit: `emailParse` per sender fixture; duplicate detection.
- Functional (emulator): `importEmail` handler (bad token, not allowed, wrong audience, first
  write, repeat ignored, bad body); `saveTransaction` with `pendingId`; rules for
  `importSenders`, `pending`, `last4`.

## 7. One-time setup

1. Firebase console: upgrade to Blaze, budget alert (e.g. ₹100).
2. `cd functions && npm install`, `firebase deploy --only functions,firestore`.
3. Per Gmail account: filter → label `Transactions`; new Apps Script project with the two
   files; set `IMPORT_URL`; run `setup()`; add the logged email + audience in More → Auto import → Email.
4. Add last 4 digits to accounts.

## Order of work

1. `last4` on accounts.
2. Rules, function handler, functional tests.
3. Apps Script.
4. Email import settings page.
5. Inbox, `prefill`, `pendingId` — then parser once sample emails arrive.
