// Deletes imported emails (users/{uid}/pending) older than MAX_AGE_DAYS,
// handled or not, so bank alert text isn't kept around. Run weekly by the
// prunePending scheduled function. Users are found through the import
// allowlist (importSenders) and Splitwise links, since only they can have
// pending items. Added Splitwise items are kept SPLITWISE_LINK_DAYS.
//
// Plain logic with no Firebase imports: `db` is an Admin SDK Firestore.

export const MAX_AGE_DAYS = 30;
/** Added Splitwise items (no email text) are kept this long. */
export const SPLITWISE_LINK_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH_LIMIT = 400;

/** Returns how many pending emails were deleted. */
export const prunePending = async ({ db, now = new Date() }) => {
  const cutoff = new Date(now.getTime() - MAX_AGE_DAYS * DAY_MS);
  const senders = await db.collection('importSenders').get();
  const links = await db.collection('splitwiseLinks').get();
  const uids = [
    ...new Set([
      ...senders.docs.map((d) => d.data().uid),
      ...links.docs.map((d) => d.id),
    ]),
  ];

  let deleted = 0;
  for (const uid of uids) {
    const old = await db
      .collection(`users/${uid}/pending`)
      .where('receivedAt', '<', cutoff)
      .get();
    // An added Splitwise item links its expense to the transaction, so a
    // later edit on Splitwise can be offered; that link is kept longer.
    const linkCutoff = new Date(now.getTime() - SPLITWISE_LINK_DAYS * DAY_MS);
    const doomed = old.docs.filter((d) => {
      const { source, status, receivedAt } = d.data();
      const isLink =
        source === 'splitwise' && (status === 'added' || status === 'changed');
      return !isLink || receivedAt.toDate() < linkCutoff;
    });
    for (let i = 0; i < doomed.length; i += BATCH_LIMIT) {
      const batch = db.batch();
      doomed.slice(i, i + BATCH_LIMIT).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    deleted += doomed.length;
  }
  return deleted;
};
