// Receives one bank/card/wallet alert email from the Apps Script running in
// one of the user's Gmail accounts (scripts/gmail-import.gs) and queues it in
// users/{uid}/pending for the app to parse and the user to confirm.
//
// No secret is shared with the script. It sends a Google-signed identity token
// (ScriptApp.getIdentityToken()) that names the Gmail account; that account must
// be on the allowlist importSenders/{email} -> { uid, audience }, which each user
// manages in the app. `audience` pins the token to that user's own script, so a
// Google token issued to some other app cannot be replayed here.
//
// Plain logic with no Firebase imports: `db` is an Admin SDK Firestore and
// `verifyToken` checks a Google ID token and returns its payload (throws if
// invalid), so tests run it against the emulator.

export const PENDING_STATUS_NEW = 'new';

const MAX_TEXT = 50_000;
const MAX_SHORT = 1_000;

const reply = (status, body) => ({ status, body });

/** The bearer token in an Authorization header, or null. */
const bearer = (header) => {
  const match = /^Bearer\s+(\S+)$/i.exec(header || '');
  return match ? match[1] : null;
};

const isShortString = (value) =>
  typeof value === 'string' && value.length <= MAX_SHORT;

/** The fields to store from the request body, or an error message. */
export const readEmail = (body) => {
  if (!body || typeof body !== 'object') return { error: 'Expected JSON.' };
  const { messageId, from, subject, date, text } = body;
  if (
    typeof messageId !== 'string' ||
    !/^[A-Za-z0-9_-]{1,100}$/.test(messageId)
  )
    return { error: 'messageId is missing or invalid.' };
  if (!isShortString(from)) return { error: 'from is missing or too long.' };
  if (!isShortString(subject))
    return { error: 'subject is missing or too long.' };
  if (typeof text !== 'string' || text.length > MAX_TEXT)
    return { error: 'text is missing or too long.' };
  const sent = new Date(date);
  if (typeof date !== 'string' || Number.isNaN(sent.getTime()))
    return { error: 'date is missing or invalid.' };
  return { email: { messageId, from, subject, text, date: sent } };
};

/**
 * Handles one POST. Returns { status, body } for the HTTP response.
 * 200 also for an email queued before, so the script marks it sent.
 */
export const handleImport = async ({
  db,
  verifyToken,
  method,
  authorization,
  body,
  now = new Date(),
}) => {
  if (method !== 'POST') return reply(405, { error: 'POST only.' });

  const token = bearer(authorization);
  if (!token) return reply(401, { error: 'Missing identity token.' });
  let payload;
  try {
    payload = await verifyToken(token);
  } catch {
    return reply(401, { error: 'Invalid identity token.' });
  }
  const sender = String(payload?.email || '').toLowerCase();
  if (!sender || payload.email_verified !== true) {
    return reply(401, { error: 'The token has no verified email.' });
  }

  const allowed = await db.doc(`importSenders/${sender}`).get();
  if (!allowed.exists) {
    return reply(403, { error: `${sender} is not allowed to import.` });
  }
  const { uid, audience } = allowed.data();
  if (!audience || audience !== payload.aud) {
    return reply(403, {
      error: `The script for ${sender} does not match its allowlist entry.`,
    });
  }

  const { email, error } = readEmail(body);
  if (error) return reply(400, { error });

  const ref = db.doc(`users/${uid}/pending/gmail_${email.messageId}`);
  try {
    await ref.create({
      source: 'gmail',
      sender,
      ...email,
      receivedAt: now,
      status: PENDING_STATUS_NEW,
    });
  } catch (err) {
    // gRPC ALREADY_EXISTS: queued by an earlier run.
    if (err?.code === 6) return reply(200, { queued: false, duplicate: true });
    throw err;
  }
  return reply(200, { queued: true });
};
