import { desc, eq } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { collegeOrderRow } from "@/lib/admin/college-orders";
import type { AdminInvoiceRow } from "@/lib/admin/invoice-rows";

/** Every college drive order as a ledger row (see `collegeOrderRow`), newest first. */
export async function loadCollegeOrders(): Promise<AdminInvoiceRow[]> {
  const db = getDb();
  const o = schema.collegeDriveOrders;
  const found = await db
    .select({
      order: o,
      college: { name: schema.colleges.name, gstin: schema.colleges.gstin, city: schema.colleges.city, state: schema.colleges.state, tpoEmail: schema.colleges.tpoEmail },
      batch: { id: schema.collegeSeatBatches.id, status: schema.collegeSeatBatches.status, amountMinor: schema.collegeSeatBatches.amountMinor, invoiceNumber: schema.collegeSeatBatches.invoiceNumber, method: schema.collegeSeatBatches.method },
    })
    .from(o)
    .innerJoin(schema.colleges, eq(schema.colleges.id, o.collegeId))
    .leftJoin(schema.collegeSeatBatches, eq(schema.collegeSeatBatches.id, o.seatBatchId))
    .orderBy(desc(o.createdAt));
  return found.map((f) => collegeOrderRow({ order: f.order, college: f.college, batch: f.batch?.id ? f.batch : null }));
}
