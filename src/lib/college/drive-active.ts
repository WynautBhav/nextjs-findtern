// One meaning of "active drive" for every admin count (B14): not closed early and not ended yet, so a drive that is live
// now or still upcoming. (The drive's own window, access.ts driveWindow, calls these "live" and "upcoming"; "revoked" and
// "ended" are the past.) The SQL and JS forms below are twins: change one, change both; drive-active.test.ts pins them.

import { sql, type SQL } from "drizzle-orm";

/** The JS form, for rows already in memory. A drive revoked later than now is still open now. */
export function isDriveActive(d: { endsAt: Date; revokedAt: Date | null }, now: number = Date.now()): boolean {
  return (d.revokedAt === null || d.revokedAt.getTime() > now) && d.endsAt.getTime() > now;
}

/** The SQL form over a `college_drives` row aliased `alias` (a code constant, never user input). */
export function driveActiveSql(alias: string): SQL {
  if (!/^[a-z_]+$/.test(alias)) throw new Error("bad alias");
  const a = sql.raw(alias);
  return sql`((${a}.revoked_at IS NULL OR ${a}.revoked_at > now()) AND ${a}.ends_at > now())`;
}
