import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";

import type { CollegePayoutRow } from "@/lib/admin/college-payouts";
import { allWalletEntries } from "@/lib/college/balance-read";
import { getDb, schema } from "@/lib/db";
import { bonusCollegeRows, collegeBillingSummary, invoiceRows, withdrawalRows } from "./college-billing";
import { collegeOrderViews, collegeVoucher, requestRows, withdrawalNotice } from "./colleges";

/**
 * Finance > Colleges data. One read of the colleges, their seat batches / drive orders, wallets and withdrawals; the
 * rows, pills and totals are built in colleges.ts so a pill's count is the length of the list it opens. Admin-only:
 * intern names are shown in full (an admin may; employers never see them through here).
 */

async function readColleges() {
  const c = schema.colleges;
  const rows = await getDb().select({ id: c.id, name: c.name, gstin: c.gstin, city: c.city, state: c.state, tpoEmail: c.tpoEmail, bankAccountName: c.bankAccountName, bankName: c.bankName, bankAccountNumber: c.bankAccountNumber, bankIfsc: c.bankIfsc }).from(c);
  return new Map(rows.map((r) => [r.id, r]));
}

async function readOrders() {
  const db = getDb();
  const [batches, orders, codes] = await Promise.all([
    db.select().from(schema.collegeSeatBatches),
    db.select().from(schema.collegeDriveOrders),
    db.select({ collegeId: schema.promoCodes.collegeId, code: schema.promoCodes.code }).from(schema.promoCodes).where(isNotNull(schema.promoCodes.collegeId)),
  ]);
  return { batches, orders, codes: new Map(codes.map((r) => [String(r.collegeId), { code: r.code }])) };
}

async function readRequests() {
  const p = schema.collegePayouts;
  const [colleges, entries, payouts] = await Promise.all([
    readColleges(),
    allWalletEntries(),
    getDb().select({ id: p.id, collegeId: p.collegeId, amountMinor: p.amountMinor, status: p.status, referenceId: p.referenceId, notes: p.notes, paidAt: p.paidAt, createdAt: p.createdAt }).from(p),
  ]);
  const withNames: CollegePayoutRow[] = payouts.map((r) => ({ ...r, collegeName: colleges.get(r.collegeId)?.name ?? "College" }));
  const all = requestRows({ payouts: withNames, entries, names: new Map([...colleges].map(([id, c]) => [id, c.name])) });
  return { colleges, all };
}

/** Everything the settlement voucher PDF for one withdrawal needs (W10 renders it); null when there is no such payout. */
export async function collegeVoucherInput(payoutId: string) {
  const { colleges, all } = await readRequests();
  const r = all.find((x) => x.id === payoutId && x.kind === "withdrawal");
  const c = r && colleges.get(r.collegeId);
  return r && c ? collegeVoucher(r, c) : null;
}

/**
 * The in-app notification for every admin when a college asks to withdraw: the per-intern breakdown in `data` and a link
 * to Finance > Colleges > requests. Idempotent per request: the (recipient, dedupe key) index makes a repeat call update
 * the one row (fresh breakdown) instead of adding another. Call after the request committed; never throws.
 */
export async function notifyAdminsOfWithdrawal(payoutId: string): Promise<void> {
  try {
    const { all } = await readRequests();
    const r = all.find((x) => x.id === payoutId && x.kind === "withdrawal");
    if (!r) return;
    const n = withdrawalNotice(r);
    const db = getDb();
    const admins = await db.select({ id: schema.admins.id }).from(schema.admins);
    if (admins.length === 0) return;
    const n_ = schema.notifications;
    await db
      .insert(n_)
      .values(admins.map((a) => ({ recipientType: "admin", recipientId: a.id, type: n.type, title: n.title, message: n.message, data: n.data, dedupeKey: n.dedupeKey })))
      .onConflictDoUpdate({
        target: [n_.recipientType, n_.recipientId, n_.dedupeKey],
        targetWhere: sql`${n_.dedupeKey} is not null`,
        set: { title: n.title, message: n.message, data: n.data },
      });
  } catch (err) {
    console.error("[college withdrawal] admin notification failed", err);
  }
}

/**
 * Billing › College (owner notebook, 5 Dec 2026): the summary bar and the three tabs' rows from one read. Candidates:
 * every intern account, and those linked to a college (a current membership).
 */
export async function loadCollegeBilling() {
  const db = getDb();
  const p = schema.collegePayouts;
  const u = schema.users;
  const m = schema.collegeMemberships;
  const [colleges, o, entries, payouts, [cand], [linked]] = await Promise.all([
    readColleges(),
    readOrders(),
    allWalletEntries(),
    db.select({ id: p.id, collegeId: p.collegeId, amountMinor: p.amountMinor, status: p.status, requestedBy: p.requestedBy, referenceId: p.referenceId, notes: p.notes, paidAt: p.paidAt, createdAt: p.createdAt }).from(p),
    db.select({ n: sql<number>`count(*)::int` }).from(u).where(eq(u.role, "intern")),
    db.select({ n: sql<number>`count(distinct ${m.userId})::int` }).from(m).innerJoin(u, eq(u.id, m.userId)).where(and(eq(u.role, "intern"), isNull(m.leftAt))),
  ]);
  const invoices = invoiceRows(collegeOrderViews({ ...o, colleges }));
  const list = [...colleges].map(([id, c]) => ({ id, name: c.name })).sort((a, z) => a.name.localeCompare(z.name));
  return {
    summary: collegeBillingSummary({ colleges: colleges.size, invoices, candidates: Number(cand?.n ?? 0), collegeCandidates: Number(linked?.n ?? 0) }),
    colleges: list,
    invoices,
    bonus: bonusCollegeRows({ colleges: list, entries, invoices, payouts }),
    withdrawals: withdrawalRows({ payouts, names: new Map(list.map((c) => [c.id, c.name])), entries }),
  };
}
export type CollegeBilling = Awaited<ReturnType<typeof loadCollegeBilling>>;
