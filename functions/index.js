// Cloud Functions. Deployed by hand: firebase deploy --only functions
// (CI deploys hosting only). See docs/email-import-plan.md.
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { OAuth2Client } from 'google-auth-library';
import { handleImport } from './src/importEmail.js';
import { prunePending } from './src/prunePending.js';
import { splitwiseFetch, syncAll, syncUser } from './src/splitwiseSync.js';

initializeApp();
const db = getFirestore();
const google = new OAuth2Client();

// Checks Google's signature, expiry and issuer. The audience is checked
// against the sender's allowlist entry in handleImport.
const verifyToken = async (idToken) =>
  (await google.verifyIdToken({ idToken })).getPayload();

export const importEmail = onRequest(
  { region: 'asia-south1', maxInstances: 2, concurrency: 10 },
  async (req, res) => {
    try {
      const { status, body } = await handleImport({
        db,
        verifyToken,
        method: req.method,
        authorization: req.get('authorization'),
        body: req.body,
      });
      if (status >= 400) logger.warn('importEmail rejected', status, body);
      res.status(status).json(body);
    } catch (err) {
      logger.error('importEmail failed', err);
      res.status(500).json({ error: 'Could not queue the email.' });
    }
  }
);

// Weekly: deletes imported emails older than 30 days, handled or not.
export const prunePendingEmails = onSchedule(
  {
    schedule: 'every monday 03:00',
    timeZone: 'Asia/Kolkata',
    region: 'asia-south1',
  },
  async () => {
    const deleted = await prunePending({ db });
    logger.info(`prunePendingEmails deleted ${deleted} emails`);
  }
);

// Every 15 minutes: Splitwise expenses changed since the last run go to each
// linked user's review queue (Splitwise has no webhooks).
export const syncSplitwise = onSchedule(
  {
    schedule: 'every 15 minutes',
    timeZone: 'Asia/Kolkata',
    region: 'asia-south1',
  },
  async () => {
    const results = await syncAll({ db, fetchJson: splitwiseFetch });
    for (const [uid, result] of Object.entries(results)) {
      if (result.error) logger.warn('syncSplitwise', uid, result.cause);
    }
  }
);

// "Sync now" from More -> Auto import -> Splitwise, for the signed-in user only; also how
// the app checks a key right after linking.
export const syncSplitwiseNow = onCall(
  { region: 'asia-south1', maxInstances: 2 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in first.');
    const result = await syncUser({ db, uid, fetchJson: splitwiseFetch });
    if (result.linked === false) {
      throw new HttpsError('failed-precondition', 'Splitwise is not linked.');
    }
    if (result.error) {
      logger.warn('syncSplitwiseNow', uid, result.cause);
      return { error: result.error };
    }
    return { counts: result };
  }
);
