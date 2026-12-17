# Sample alert emails

Real bank alert emails as the import pipeline sees them (From / Subject / Date,
then the body converted to text by scripts/gmail-import/Code.gs), **masked**:
names, account and card numbers, reference numbers, customer ids and balances
are replaced with fake values. Wording, line breaks and number/date formats are
kept exactly, since the parser (src/lib/emailParse.js) depends on them.

Fake numbers used: Axis card 5555, Axis account 3333, HDFC account 7777,
HDFC card 8888, HSBC card 9999, ICICI card 4444 (card account 4000). Other
people are TEST FRIEND; the account holder is Test User.
