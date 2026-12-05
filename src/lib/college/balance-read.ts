import { and, eq, sql } from "drizzle-orm";

import { collegeMoneySummary, type CollegeMoneySummary } from "@/lib/admin/college-orders";
import { getDb, schema } from "@/lib/db";
import { collegeBalanceFrom, payoutBreakdown, type BreakdownLine, type CollegeBalance, type WalletEntry } from "./balance";

/**
 * The one read of a college's bonus ledger and what it owes Findtern, shared by the admin college page, the college's
 * own earnings page, the Billing columns and the withdrawal alert. All arithmetic is in balance.ts and college-orders.ts.
 */

const NO_COLLEGE = { name: "", gstin: null, city: null, state: null, tpoEmail: null };

/** Wallet entries (one college's, or every college's when no id), with the intern, role and completion date an incentive belongs to. */
async function readEntries(collegeId?: string): Promise<(WalletEntry & { collegeId: string })[]> {
  const w = schema.collegeWalletEntries;
  const rows = await getDb()
    .select({
      id: w.id, collegeId: w.collegeId, kind: w.kind, amountMinor: w.amountMinor, at: w.createdAt, internId: w.internId, bandId: w.bandId, payoutId: w.payoutId,
      first: schema.users.firstName, last: schema.users.lastName,
      role: sql<string | null>`${schema.proposals.offerDetails}->>'roleTitle'`,
      completedAt: schema.proposals.completionBonusAt,
    })
    .from(w)
    .leftJoin(schema.users, eq(schema.users.id, w.internId))
    .leftJoin(schema.proposals, eq(schema.proposals.id, w.proposalId))
    .where(collegeId ? eq(w.collegeId, collegeId) : undefined);
  return rows.map((r) => ({
    id: r.id, collegeId: r.collegeId, kind: r.kind, amountMinor: r.amountMinor, at: r.at, internId: r.internId, bandId: r.bandId, role: r.role,
    internName: r.kind === "incentive" ? `${r.first ?? ""} ${r.last ?? ""}`.trim() || "Student" : null,
    completedAt: r.completedAt,
    payoutId: r.payoutId,
  }));
}

/** Every wallet entry of one college. */
export const walletEntries = (collegeId: string): Promise<WalletEntry[]> => readEntries(collegeId);

/** Every wallet entry of every college, grouped by college (Finance > Colleges). */
export async function allWalletEntries(): Promise<Map<string, WalletEntry[]>> {
  const out = new Map<string, WalletEntry[]>();
  for (const e of await readEntries()) out.set(e.collegeId, [...(out.get(e.collegeId) ?? []), e]);
  return out;
}

/** What a college has paid, owes and bought: the college's seat batches and drive orders through `collegeMoneySummary`. */
export async function collegeMoney(collegeId: string): Promise<CollegeMoneySummary> {
  const db = getDb();
  const [batches, orders] = await Promise.all([
    db.select().from(schema.collegeSeatBatches).where(eq(schema.collegeSeatBatches.collegeId, collegeId)),
    db.select().from(schema.collegeDriveOrders).where(eq(schema.collegeDriveOrders.collegeId, collegeId)),
  ]);
  return collegeMoneySummary({ batches, orders, collegeId, college: NO_COLLEGE });
}

/** Rolled-over credit waiting for the college's next order. */
export async function rolloverCreditWaiting(collegeId: string): Promise<number> {
  const db = getDb();
  const [[r], [u]] = await Promise.all([
    db.select({ n: sql<number>`coalesce(-sum(${schema.collegeWalletEntries.amountMinor}), 0)::int` }).from(schema.collegeWalletEntries).where(and(eq(schema.collegeWalletEntries.collegeId, collegeId), eq(schema.collegeWalletEntries.kind, "rollover"))),
    db.select({ n: sql<number>`coalesce(sum(${schema.collegeRolloverUses.amountMinor}), 0)::int` }).from(schema.collegeRolloverUses).where(eq(schema.collegeRolloverUses.collegeId, collegeId)),
  ]);
  return Math.max(0, (r?.n ?? 0) - (u?.n ?? 0));
}

export type CollegeBalanceView = CollegeBalance & { money: CollegeMoneySummary; rolloverCreditMinor: number };

/** The college's bonus ledger: every completed intern (one page of them), the totals, what it owes Findtern and the net. */
export async function collegeBalance(collegeId: string, opts: { page?: number; per?: number } = {}): Promise<CollegeBalanceView> {
  const [entries, money, rolloverCreditMinor] = await Promise.all([walletEntries(collegeId), collegeMoney(collegeId), rolloverCreditWaiting(collegeId)]);
  return { ...collegeBalanceFrom({ entries, owesFindternMinor: money.pendingMinor, ...opts }), money, rolloverCreditMinor };
}

/** The open withdrawal request's amount broken down by intern (lines sum to the amount). */
export async function openPayoutBreakdown(collegeId: string, amountMinor: number): Promise<BreakdownLine[]> {
  return payoutBreakdown({ entries: await walletEntries(collegeId), amountMinor });
}

export type PayoutAlert = { payoutId: string; collegeId: string; collegeName: string; amountMinor: number; requestedAt: Date; lines: BreakdownLine[] };

/** Every withdrawal waiting to be paid, oldest first, each with its per-intern breakdown (Billing alert). */
export async function openPayoutAlerts(): Promise<PayoutAlert[]> {
  const p = schema.collegePayouts;
  const open = await getDb()
    .select({ payoutId: p.id, collegeId: p.collegeId, amountMinor: p.amountMinor, requestedAt: p.createdAt, collegeName: schema.colleges.name })
    .from(p)
    .innerJoin(schema.colleges, eq(schema.colleges.id, p.collegeId))
    .where(eq(p.status, "requested"))
    .orderBy(p.createdAt);
  return Promise.all(open.map(async (o) => ({ ...o, lines: await openPayoutBreakdown(o.collegeId, o.amountMinor) })));
}
