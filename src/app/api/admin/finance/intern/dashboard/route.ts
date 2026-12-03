import { NextResponse } from "next/server";

import { documentAccess } from "@/lib/admin/finance/documents";
import { TREE_SCOPES, type TreeScope } from "@/lib/admin/finance/intern-tree";
import { isTreeNode, treeBreakdown } from "@/lib/admin/finance/intern-tree-breakdown";
import { loadInternTreeInput } from "@/lib/admin/finance/intern-tree-load";
import { hiringFeeLabel } from "@/lib/admin/finance/intern-tree";
import { getSession } from "@/lib/auth";
import { getPricingConfig } from "@/lib/platform-settings";

/**
 * The list behind one Intern dashboard figure (`?node=` a TREE_NODES key, `?scope=` the fee group the tree is drawn
 * for), as the DataSet the floating pop-up renders. A read, so no CSRF; the admin session and the money-read permission
 * (the `/api/admin/finance` rule) are checked here, like the finance exports.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (session?.role !== "admin") return NextResponse.json({ error: session ? "Your role doesn't allow this" : "Unauthenticated" }, { status: session ? 403 : 401 });
  const url = new URL(req.url);
  const refused = documentAccess(session, url.pathname);
  if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });

  const node = url.searchParams.get("node");
  if (!isTreeNode(node)) return NextResponse.json({ error: "Unknown figure" }, { status: 400 });
  const raw = url.searchParams.get("scope") ?? "paid";
  const scope: TreeScope = (TREE_SCOPES as readonly string[]).includes(raw) ? (raw as TreeScope) : "paid";
  try {
    const [input, pricing] = await Promise.all([loadInternTreeInput(), getPricingConfig().catch(() => null)]);
    return NextResponse.json(treeBreakdown(input, scope, node, { hiringFee: hiringFeeLabel(pricing) }), { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    console.error("[admin/finance/intern/dashboard] breakdown failed", e);
    return NextResponse.json({ error: "This list could not load" }, { status: 500 });
  }
}
