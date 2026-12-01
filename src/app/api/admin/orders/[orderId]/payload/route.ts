import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { gatewayPayload } from "@/lib/admin/order-payload";
import { getDb, schema } from "@/lib/db";
import { requireMutation } from "@/lib/guards-mutation";

/** The gateway payload stored on one employer order, for the Orders "View details" panel. Same right as the page (transactions:read). */
export async function GET(req: Request, { params }: { params: Promise<{ orderId: string }> }) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  const { orderId } = await params;
  const [order] = await getDb()
    .select({ raw: schema.employerPayments.raw })
    .from(schema.employerPayments)
    .where(eq(schema.employerPayments.orderId, orderId.slice(0, 128)))
    .limit(1);
  if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });
  return NextResponse.json({ payload: gatewayPayload(order.raw) });
}
