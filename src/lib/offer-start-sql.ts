import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

import { FULL_TIME_UNPAID_DAYS } from "./proposal-expiry.ts";

/**
 * SQL twin of `offerPastStart` (offer.ts): the offer's start date is a real-looking day on or before `today`, the IST day
 * from `todayIst()` (an offer closes when its start day begins in India). `offerDetails` is the jsonb column or alias
 * expression. The sweeper (proposal-expiry-db.ts) and the college counts share this, so they cannot drift from the screens.
 * Relative imports only: the node tests load this file directly.
 */
export function startBegunSql(offerDetails: SQLWrapper, today: string): SQL {
  // coalesce: an offer with no start date (a full-time offer keeps its date inside fullTimeOffer) has NOT begun. Without it
  // the comparison is NULL, and `NOT NULL` is NULL too, so the row fell out of both "waiting" and "lapsed".
  return sql`coalesce(left(${offerDetails}->>'startDate', 10) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and left(${offerDetails}->>'startDate', 10) <= ${today}, false)`;
}

/**
 * SQL twin of `fullTimeUnpaidDue` (proposal-expiry.ts, B13): a full-time offer (no top-level start date) accepted 14 days ago or
 * more. Acceptance time is `offerDetails.acceptedAt` (machine-written ISO), else `updatedAt` for legacy rows. `cutoffIso` is
 * now minus 14 days in UTC (`fullTimeUnpaidCutoff`); `*_at` columns hold UTC without a zone. The regex guards the cast.
 */
export function fullTimeUnpaidDueSql(offerDetails: SQLWrapper, updatedAt: SQLWrapper, cutoffIso: string): SQL {
  const at = sql`left(${offerDetails}->>'acceptedAt', 19)`;
  return sql`(jsonb_typeof(${offerDetails}->'fullTimeOffer') = 'object' AND coalesce(CASE WHEN ${at} ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$' THEN ${at}::timestamp END, ${updatedAt}) <= ${cutoffIso}::timestamp)`;
}

/** `now` minus the 14 day full-time pay window, as a UTC ISO instant. */
export const fullTimeUnpaidCutoff = (now: Date): string => new Date(now.getTime() - FULL_TIME_UNPAID_DAYS * 86_400_000).toISOString();
