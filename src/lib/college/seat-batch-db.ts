import { and, eq, isNull, ne, sql } from "drizzle-orm";

import { recordAdminAudit } from "@/lib/admin/audit";
import { mailCollegeOfficers } from "@/lib/college/mail";
import { paidTransition } from "@/lib/college/seat-paid";
import { createTpoCode } from "@/lib/college/tpo-code";
import { getDb, schema } from "@/lib/db";
import { shouldRaiseSeatCap } from "@/lib/drives/admin-rules";
import { emails } from "@/lib/emails";
import { formatMoney } from "@/lib/format";
import { assignInvoiceNumber } from "@/lib/invoice-number";

/**
 * Void one pending seat batch and give back any rolled-over credit it took (a set-off invoice), under the same wallet lock the
 * rollover takes. Null when it was not pending. Returns the fields the audit row snapshots.
 */
export async function voidSeatBatch(collegeId: string, batchId: string) {
  const B = schema.collegeSeatBatches;
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`college-wallet:${collegeId}`}))`);
    const rows = await tx
      .update(B)
      .set({ status: "void" })
      .where(and(eq(B.id, batchId), eq(B.collegeId, collegeId), eq(B.status, "pending")))
      .returning({ seats: B.seats, unitPriceMinor: B.unitPriceMinor, amountMinor: B.amountMinor, invoiceNumber: B.invoiceNumber, createdAt: B.createdAt });
    if (rows.length === 0) return null;
    await tx.delete(schema.collegeRolloverUses).where(eq(schema.collegeRolloverUses.orderId, batchId));
    return rows[0];
  });
}

/**
 * Mark one pending seat batch paid: raise the TPO code's cap once, issue the invoice number, audit, then mail the officers.
 * The one place this happens: the college's own seat-batch route and the hand-made college invoices (manual-invoice-db.ts)
 * both call it. Null when the batch was not pending any more (lost a race, void, unknown): nothing was changed.
 */
export async function markSeatBatchPaid(input: {
  collegeId: string;
  batchId: string;
  method: "bank" | "upi" | "cheque";
  referenceId: string;
  adminId: string;
  paidAt?: Date;
}): Promise<{ cap: number | null; seats: number; amountMinor: number } | null> {
  const { collegeId: id, batchId, method, referenceId, adminId } = input;
  const paidAt = input.paidAt ?? new Date();
  const B = schema.collegeSeatBatches;
  const mine = and(eq(B.id, batchId), eq(B.collegeId, id));
  const out = await getDb().transaction(async (tx) => {
    // Serialises batches of one college: the paid-seat sum and the cap read below stay true until commit.
    await tx.select({ id: schema.colleges.id }).from(schema.colleges).where(eq(schema.colleges.id, id)).for("update");
    const [batch] = await tx
      .update(B)
      .set({ status: "paid", method, referenceId, paidAt })
      .where(and(mine, eq(B.status, "pending")))
      .returning({ seats: B.seats, amountMinor: B.amountMinor, driveOrderId: B.driveOrderId });
    if (!batch) return null;
    // A batch that backs a drive order is paid through /api/admin/drive-orders and never raises the college seat cap.
    const raise = shouldRaiseSeatCap(batch);
    const invoiceNumber = await assignInvoiceNumber("college", batchId, paidAt, tx);
    let cap: number | null = null;
    if (raise) {
      const [{ before }] = await tx
        .select({ before: sql<number>`coalesce(sum(${B.seats}), 0)::int` })
        .from(B)
        .where(and(eq(B.collegeId, id), eq(B.status, "paid"), ne(B.id, batchId), isNull(B.driveOrderId)));
      const [promo] = await tx.select({ id: schema.promoCodes.id, cap: schema.promoCodes.maxUsages }).from(schema.promoCodes).where(eq(schema.promoCodes.collegeId, id)).limit(1);
      const t = paidTransition({ status: "pending", cap: promo?.cap, paidSeatsBefore: before, seats: batch.seats });
      if (!t.ok) throw new Error("unreachable: batch was pending");
      if (promo) {
        // used_count <= cap always holds (the cap never drops here); kept so the invariant is enforced by the row, not by this reading.
        await tx.update(schema.promoCodes).set({ maxUsages: t.cap, updatedAt: new Date() }).where(sql`${schema.promoCodes.id} = ${promo.id} AND ${schema.promoCodes.usedCount} <= ${t.cap}`);
      } else if (!(await createTpoCode(tx, id, t.cap))) {
        throw new Error("could not create the TPO code");
      }
      cap = t.cap;
    }
    await recordAdminAudit(tx, { adminId, action: "college.seat_batch_paid", targetType: "college", targetId: id, meta: { batchId, seats: batch.seats, method, referenceId, invoiceNumber, capAfter: cap } }, { strict: true });
    return { cap, seats: batch.seats, amountMinor: batch.amountMinor };
  });
  if (out && out.cap !== null) {
    const [college] = await getDb().select({ name: schema.colleges.name }).from(schema.colleges).where(eq(schema.colleges.id, id)).limit(1);
    await mailCollegeOfficers(id, emails.collegeSeatsPaid({ collegeName: college?.name ?? "your college", seats: out.seats, amount: formatMoney(out.amountMinor, "INR", { zeroLabel: false }), cap: out.cap }));
  }
  return out;
}
