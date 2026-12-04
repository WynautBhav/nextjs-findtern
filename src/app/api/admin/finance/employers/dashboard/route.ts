import { NextResponse } from "next/server";

import { documentAccess } from "@/lib/admin/finance/documents";
import { empTreeBreakdown, isEmpTreeNode } from "@/lib/admin/finance/employer-tree";
import { loadEmployerTreeInput } from "@/lib/admin/finance/employer-tree-load";
import { getSession } from "@/lib/auth";

/**
 * The list behind one Employers dashboard node (`?node=` an EMP_TREE_NODES key), as the DataSet the floating pop-up
 * renders. A read, so no CSRF; the admin session and the money-read permission (the `/api/admin/finance` rule) are
 * checked here, as on the Intern dashboard's route.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (session?.role !== "admin") return NextResponse.json({ error: session ? "Your role doesn't allow this" : "Unauthenticated" }, { status: session ? 403 : 401 });
  const url = new URL(req.url);
  const refused = documentAccess(session, url.pathname);
  if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });

  const node = url.searchParams.get("node");
  if (!isEmpTreeNode(node)) return NextResponse.json({ error: "Unknown figure" }, { status: 400 });
  try {
    return NextResponse.json(empTreeBreakdown(await loadEmployerTreeInput(), node), { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    console.error("[admin/finance/employers/dashboard] breakdown failed", e);
    return NextResponse.json({ error: "This list could not load" }, { status: 500 });
  }
}
