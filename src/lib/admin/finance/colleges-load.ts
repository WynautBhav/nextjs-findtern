import { isNotNull, sql } from "drizzle-orm";

import { collegeMoneySummary } from "@/lib/admin/college-orders";
import type { CollegePayoutRow } from "@/lib/admin/college-payouts";
import { allWalletEntries } from "@/lib/college/balance-read";
import { getDb, schema } from "@/lib/db";
import { bonusRows, collegeOrderViews, collegeVoucher, filterRows, pillCounts, requestRows, withdrawalNotice, type ListFilter } from "./colleges";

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

/** Seat orders: fee paid, seats bought / issued / redeemed, pending, GST split, college-code audit. */
export async function loadCollegeOrdersView(f: ListFilter) {
  const [colleges, o] = await Promise.all([readColleges(), readOrders()]);
  const all = collegeOrderViews({ ...o, colleges });
  const rows = filterRows(all, f);
  return {
    rows,
    counts: pillCounts(all, f),
    totals: {
      feePaidMinor: rows.reduce((s, r) => s + r.feePaidMinor, 0),
      pendingMinor: rows.reduce((s, r) => s + r.pendingMinor, 0),
      seatsBought: rows.reduce((s, r) => s + r.seatsBought, 0),
      seatsIssued: rows.reduce((s, r) => s + r.seatsIssued, 0),
      seatsRedeemed: rows.reduce((s, r) => s + r.seatsRedeemed, 0),
    },
  };
}

/** Per-intern completion bonus ledger across colleges, with each college's earned / withdrawn / rolled over / balance / owed / net. */
export async function loadCollegeBonusesView(f: ListFilter) {
  const [colleges, o, entries] = await Promise.all([readColleges(), readOrders(), allWalletEntries()]);
  const { rows: all, totals } = bonusRows(
    [...colleges].map(([collegeId, c]) => ({
      collegeId, collegeName: c.name, entries: entries.get(collegeId) ?? [],
      owesFindternMinor: collegeMoneySummary({ batches: o.batches, orders: o.orders, collegeId, college: c }).pendingMinor,
    })),
  );
  const rows = filterRows(all, f);
  const shown = new Set(rows.map((r) => r.collegeId));
  // A name search keeps the colleges it matched; otherwise the college pick (or every college) decides.
  return { rows, counts: pillCounts(all, f), totals: totals.filter((t) => (f.college ? t.collegeId === f.college : f.q ? shown.has(t.collegeId) : true)) };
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

/** Rollover and withdrawal requests, each with its per-intern breakdown. */
export async function loadCollegeRequestsView(f: ListFilter) {
  const { all } = await readRequests();
  const rows = filterRows(all, f);
  return { rows, counts: pillCounts(all, f), pendingMinor: rows.filter((r) => r.state === "pending").reduce((s, r) => s + r.amountMinor, 0) };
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
