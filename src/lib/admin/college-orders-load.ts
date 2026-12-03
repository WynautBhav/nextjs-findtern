import { getDb, schema } from "@/lib/db";
import { collegeLedgerRows } from "@/lib/admin/college-orders";
import type { AdminInvoiceRow } from "@/lib/admin/invoice-rows";

/**
 * Every college order as a ledger row, newest first: each seat batch (the money record Transactions, Billing and
 * revenue count) with its drive order, plus drive orders with no batch yet (`collegeLedgerRows`).
 */
export async function loadCollegeOrders(): Promise<AdminInvoiceRow[]> {
  const db = getDb();
  const [batches, orders, colleges] = await Promise.all([
    db.select().from(schema.collegeSeatBatches),
    db.select().from(schema.collegeDriveOrders),
    db.select({ id: schema.colleges.id, name: schema.colleges.name, gstin: schema.colleges.gstin, city: schema.colleges.city, state: schema.colleges.state, tpoEmail: schema.colleges.tpoEmail, tpoPhone: schema.colleges.tpoPhone }).from(schema.colleges),
  ]);
  const byId = new Map(colleges.map((c) => [c.id, c]));
  return collegeLedgerRows({ batches, orders, college: (id) => byId.get(id) });
}
