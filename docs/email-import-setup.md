# Email import: setup

How bank, card and wallet alert emails get from Gmail into the app's review queue.
Design: [email-import-plan.md](email-import-plan.md).

## Once per Firebase project

1. Firebase console → upgrade the project to **Blaze**. Then Google Cloud console → Billing →
   Budgets: add a budget alert (e.g. ₹100/month). Expected cost at this volume is ₹0.
2. Deploy the function and the rules:

   ```bash
   cd functions && npm install && cd ..
   firebase deploy --only functions,firestore
   ```

   The deploy prints the function URL, like
   `https://asia-south1-<project>.cloudfunctions.net/importEmail`. That is `IMPORT_URL` below.

## Once per Gmail account

Do this in every Gmail account whose alerts you want (e.g. the one banks email, and the one
Swiggy / wallets email). Each other user of the app does the same in theirs.

1. **Label and filter.** In Gmail, create the label `Transactions`. Then make a filter for the
   alert senders, e.g. `from:(alerts@hdfcbank.net OR alerts@axisbank.com)`, with
   "Apply the label: Transactions". Only emails with this label ever leave Gmail.
2. **Script.** Open [script.google.com](https://script.google.com) signed in as that account →
   New project, name it "Expense import".
   - Project Settings → tick "Show appsscript.json manifest file in editor".
   - Editor: replace `appsscript.json` with `scripts/gmail-import/appsscript.json` and `Code.gs`
     with `scripts/gmail-import/Code.gs` from this repo. Read them: they're short.
   - Project Settings → Script properties → add `IMPORT_URL` = the function URL.
3. **Run `setup()`.** Pick `setup` in the toolbar and Run. Google asks you to allow: read Gmail
   (read-only), connect to an external service, run on a schedule, and see your email address.
   Because the script is yours and not published, Google shows "Google hasn't verified this app":
   Advanced → Go to Expense import.

   The log shows:

   ```
   Email:    you.bank@gmail.com
   Audience: 1234567890-abc.apps.googleusercontent.com
   ```

4. **Allow it in the app.** More → Auto import → Email → add that email and audience.
5. **Optional backfill.** Run `importOlder` from the editor to send the last 30 days.

From then on the script runs every 5 minutes. Executions (left sidebar) shows each run; Google
emails you if runs keep failing.

## Stopping

- From one account: remove it in More → Auto import → Email (the function refuses it), and delete the
  trigger in that script's Triggers page.
- Everything: delete the function in the Firebase console.

## Troubleshooting

| Execution log says | Fix |
|---|---|
| `Set the script property IMPORT_URL` | Step 2, script properties |
| `Create the Gmail label "Transactions"` | Step 1 |
| `Import failed (403): ... is not allowed` | Add the address in More → Auto import → Email |
| `Import failed (403): ... does not match its allowlist entry` | Audience missing or wrong: run `setup()` again and copy it |
| `Import failed (401)` | The identity scopes are missing: check `appsscript.json` was replaced, then run `setup()` again |
| `Skipped <id>: ...` | The email was malformed or too long; it is skipped, not retried |
