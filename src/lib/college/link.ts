import { eq, and, ne, isNull } from "drizzle-orm";

import type { getDb } from "../db/index.ts";
import { collegeDriveEmployers, collegeDrives } from "../db/schema.ts";

/**
 * Issue a new link for a drive (the replacement for a leaked one; adding a company is the invites route), in one transaction: the new token hash, the
 * drive reopened if it was revoked, and every employer's joined row deleted
 * (QA-200).
 *
 * The joined row is an employer's pass once they have opened the link, so
 * keeping the rows made a new link pointless against a leaked one: whoever
 * joined through the old link stayed inside, before or after a revoke.
 * Employers the college still wants in open the new link and are back, with
 * their shortlist and call requests intact: those rows are keyed on
 * (drive, employer), not on the joined row, so they wait for the rejoin.
 *
 * Deleting rather than comparing joinedAt with the reissue time: every
 * reader of the joined rows (access, the officer's employer list and counts)
 * is then right with no extra condition, and no column is added.
 */
export async function reissueDriveLink(
  db: Pick<ReturnType<typeof getDb>, "transaction">,
  driveId: string,
  tokenHash: string,
  linkKey: string | null = null,
  now: Date = new Date(),
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(collegeDrives).set({ tokenHash, linkKey, updatedAt: now }).where(eq(collegeDrives.id, driveId));
    // A company that left the drive (Exit campus drive) keeps its row: a new link, a resent invite or an auto-join at
    // sign-in must not put it back under the lock and the drive pricing.
    await tx.delete(collegeDriveEmployers).where(and(eq(collegeDriveEmployers.driveId, driveId), ne(collegeDriveEmployers.status, "exited")));
  });
}

/**
 * Close a drive for good. Only the first close counts (B17): a second DELETE, a double click or a retry must not move
 * `revoked_at` later, because the drive's real end is min(revoked_at, ends_at) in about eight places. The link can no
 * longer be shown, so its key goes too.
 */
export async function revokeDriveLink(tx: Pick<ReturnType<typeof getDb>, "update">, driveId: string, now: Date = new Date()): Promise<void> {
  await tx
    .update(collegeDrives)
    .set({ revokedAt: now, linkKey: null, updatedAt: now })
    .where(and(eq(collegeDrives.id, driveId), isNull(collegeDrives.revokedAt)));
}
