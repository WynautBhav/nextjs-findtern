import type { PgClient } from "../db/pg-tx.ts";
import { rolloverCredit, rolloverProblem } from "./rollover.ts";

/**
 * Postgres side of the rollover: every function runs on one transaction's connection and first takes the same advisory
 * lock the withdraw and pay-out routes take (withLock "college-wallet:<id>"), so a rollover, a withdrawal and an order
 * never read the balance at the same time.
 */
const lock = (c: PgClient, collegeId: string) => c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`college-wallet:${collegeId}`]);
const num = (r: { rows: Record<string, unknown>[] }) => Number(r.rows[0]?.n ?? 0);

/** Rolled-over credit not yet used by an order (call under the wallet lock). */
export async function rolloverAvailable(c: PgClient, collegeId: string): Promise<{ rolledMinor: number; usedMinor: number }> {
  const [rolled, used] = await Promise.all([
    c.query("SELECT coalesce(-sum(amount_minor), 0)::bigint AS n FROM college_wallet_entries WHERE college_id = $1 AND kind = 'rollover'", [collegeId]),
    c.query("SELECT coalesce(sum(amount_minor), 0)::bigint AS n FROM college_rollover_uses WHERE college_id = $1", [collegeId]),
  ]);
  return { rolledMinor: num(rolled), usedMinor: num(used) };
}

export type RollOverResult = { ok: true; amountMinor: number } | { ok: false; error: string; status: number };

/** Move `amountMinor` of the wallet balance into credit for the next order: one negative 'rollover' entry. */
export async function rollOver(c: PgClient, input: { collegeId: string; amountMinor: number; adminId: string }): Promise<RollOverResult> {
  await lock(c, input.collegeId);
  const [bal, open] = await Promise.all([
    c.query("SELECT coalesce(sum(amount_minor), 0)::bigint AS n FROM college_wallet_entries WHERE college_id = $1", [input.collegeId]),
    c.query("SELECT amount_minor FROM college_payouts WHERE college_id = $1 AND status = 'requested' LIMIT 1", [input.collegeId]),
  ]);
  const problem = rolloverProblem({ amountMinor: input.amountMinor, balanceMinor: num(bal), openRequestMinor: open.rows[0] ? Number(open.rows[0].amount_minor) : null });
  if (problem) return { ok: false, error: problem, status: 409 };
  await c.query("INSERT INTO college_wallet_entries (college_id, kind, amount_minor, created_by) VALUES ($1, 'rollover', $2, $3) RETURNING id", [input.collegeId, -input.amountMinor, input.adminId]);
  return { ok: true, amountMinor: input.amountMinor };
}

/** What the next order for this college takes off its price: the unused rolled credit, capped at the order. */
export async function rolloverApplied(c: PgClient, input: { collegeId: string; orderAmountMinor: number }): Promise<number> {
  await lock(c, input.collegeId);
  return rolloverCredit({ ...(await rolloverAvailable(c, input.collegeId)), orderAmountMinor: input.orderAmountMinor }).appliedMinor;
}

/** Record that `orderId` used the credit (unique per order, so a replay cannot use it twice). */
export async function recordRolloverUse(c: PgClient, input: { collegeId: string; orderId: string; amountMinor: number; adminId: string }): Promise<void> {
  if (input.amountMinor <= 0) return;
  await c.query("INSERT INTO college_rollover_uses (college_id, order_id, amount_minor, created_by) VALUES ($1, $2, $3, $4) RETURNING id", [input.collegeId, input.orderId, input.amountMinor, input.adminId]);
}
