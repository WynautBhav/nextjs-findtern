import { sql } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { candidateInrMinor } from "./candidate-money";
import { loadInvoicedFees } from "./intern-invoices-load";
import type { ReportInput } from "./intern-reports";

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

/** Everything the report adds up: the invoiced fees, refunds that went back to students, and the payouts marked paid. */
export async function loadInternReportInput(): Promise<ReportInput> {
  const db = getDb();
  const [fees, refunds, payouts] = await Promise.all([
    loadInvoicedFees(),
    db.$client.query(
      // Dated when the refund settled, else when it was raised (the same rule as Payments to candidates): the money left then.
      `SELECT r.amount_minor, p.currency, coalesce(r.settled_at, r.initiated_at, r.updated_at, r.created_at) AS at
         FROM payment_refunds r JOIN intern_payments p ON p.id = r.intern_payment_id WHERE r.status = 'refunded'`,
    ),
    db
      .select({ kind: schema.internPayouts.kind, amountMinor: schema.internPayouts.amountMinor, currency: schema.internPayouts.currency, paidAt: schema.internPayouts.paidAt, createdAt: schema.internPayouts.createdAt })
      .from(schema.internPayouts)
      .where(sql`lower(${schema.internPayouts.status}) = 'paid'`),
  ]);
  return {
    fees,
    refunds: refunds.rows.map((r) => ({ at: iso(r.at), minor: candidateInrMinor(Number(r.amount_minor), r.currency) })),
    payouts: payouts.flatMap((p) =>
      p.kind === "stipend" || p.kind === "completion_bonus" || p.kind === "payroll" ? [{ kind: p.kind, at: iso(p.paidAt ?? p.createdAt), minor: candidateInrMinor(p.amountMinor, p.currency) }] : [],
    ),
  };
}
