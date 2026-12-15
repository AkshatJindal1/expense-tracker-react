// Cloud Functions. Deployed by hand: firebase deploy --only functions
// (CI deploys hosting only). See docs/email-import-plan.md.
import { onRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { OAuth2Client } from 'google-auth-library';
import { handleImport } from './src/importEmail.js';
import { prunePending } from './src/prunePending.js';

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
