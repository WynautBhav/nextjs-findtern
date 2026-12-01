import { NextResponse } from "next/server";

import { getSession } from "@/lib/auth";
import { handleDocumentRequest } from "@/lib/admin/finance/documents";
import { financeDocumentSources } from "@/lib/admin/finance/documents-load";

/**
 * A finance document as the customer sees it: the same HTML their own page prints, built by the shared builders
 * (lib/admin/billing/invoice.ts and the payroll builder). Admin with transactions:read only. A read, so no CSRF: it
 * opens as a plain link in a new tab. `kind` + `id` (+ optional `party`) must match; anything else is the same 404.
 */
export async function GET(req: Request) {
  // Live role (not the login cookie): a demoted admin loses it at once.
  const session = await getSession();
  if (session?.role !== "admin") return NextResponse.json({ error: session ? "Your role doesn't allow this" : "Unauthenticated" }, { status: session ? 403 : 401 });
  try {
    const res = await handleDocumentRequest(new URL(req.url), session, financeDocumentSources());
    if (res.html === undefined) return NextResponse.json({ error: res.error }, { status: res.status });
    return new Response(res.html, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        // The page is static HTML with inline styles and the logo: nothing may run or load from elsewhere.
        "content-security-policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src 'self' data:",
        "x-document-number": res.number ?? "",
      },
    });
  } catch (error) {
    console.error("[admin/finance/document] failed", error);
    return NextResponse.json({ error: "The document could not be loaded." }, { status: 500 });
  }
}
