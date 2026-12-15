// Deletes imported emails (users/{uid}/pending) older than MAX_AGE_DAYS,
// handled or not, so bank alert text isn't kept around. Run weekly by the
// prunePending scheduled function. Users are found through the import
// allowlist (importSenders), since only they can have pending emails.
//
// Plain logic with no Firebase imports: `db` is an Admin SDK Firestore.

export const MAX_AGE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH_LIMIT = 400;

/** Returns how many pending emails were deleted. */
export const prunePending = async ({ db, now = new Date() }) => {
  const cutoff = new Date(now.getTime() - MAX_AGE_DAYS * DAY_MS);
  const senders = await db.collection('importSenders').get();
  const uids = [...new Set(senders.docs.map((d) => d.data().uid))];

  let deleted = 0;
  for (const uid of uids) {
    const old = await db
      .collection(`users/${uid}/pending`)
      .where('receivedAt', '<', cutoff)
      .get();
    for (let i = 0; i < old.docs.length; i += BATCH_LIMIT) {
      const batch = db.batch();
      old.docs.slice(i, i + BATCH_LIMIT).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    deleted += old.size;
  }
  return deleted;
};
