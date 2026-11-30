import { NextResponse } from "next/server";

import { loadInvoice } from "@/lib/admin/billing/invoice";
import type { InvoiceKind } from "@/lib/admin/billing/types";
import { requireMutation } from "@/lib/guards-mutation";

const KINDS: InvoiceKind[] = ["intern", "employer", "college", "payout"];

/** The invoice HTML a Billing line opens (same renderer the intern, employer or college sees). Admin only. */
export async function GET(req: Request) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  const url = new URL(req.url);
  const kind = url.searchParams.get("kind") as InvoiceKind;
  const id = (url.searchParams.get("id") ?? "").slice(0, 64);
  if (!KINDS.includes(kind) || !id) return NextResponse.json({ error: "Unknown invoice" }, { status: 400 });
  try {
    const doc = await loadInvoice(kind, id);
    return doc ? NextResponse.json(doc) : NextResponse.json({ error: "There is no invoice for this record." }, { status: 404 });
  } catch (error) {
    console.error("[admin/billing/invoice] failed", error);
    return NextResponse.json({ error: "The invoice could not be loaded." }, { status: 500 });
  }
}
