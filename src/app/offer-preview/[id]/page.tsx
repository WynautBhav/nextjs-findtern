import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";

import { OfferDetail } from "@/components/intern/offer/offer-detail";
import { getSession } from "@/lib/auth";
import { recordAdminAudit } from "@/lib/admin/audit";
import { getDb, schema } from "@/lib/db";
import { hasAnyPermission } from "@/lib/security/guards";

export const metadata: Metadata = { title: "Offer as the intern sees it", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * Staff only (interns:read): one offer exactly as its intern sees it (stipend, hours, paid leave, shift, joining date), read
 * only, so Log a payment and the ledger can be checked against what the intern accepted. Outside the admin shell so it fits
 * the document window; guarded here, like an /api/admin route.
 */
export default async function OfferPreview({ params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role !== "admin" || !hasAnyPermission(session, ["interns:read"])) notFound();
  const { id } = await params;
  if (!/^[\w-]{1,64}$/.test(id)) notFound();
  const [row] = await getDb().select({ internId: schema.proposals.internId }).from(schema.proposals).where(eq(schema.proposals.id, id)).limit(1);
  if (!row) notFound();
  await recordAdminAudit(getDb(), { adminId: session.uid, action: "view.offer_as_intern", targetType: "proposal", targetId: id, meta: { internId: row.internId } }).catch((e) => console.error("[offer-preview] audit", e));
  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <p className="mb-5 rounded-apple-sm bg-ink-50 px-4 py-2.5 text-sm text-ink-700">Exactly what the intern sees for this offer. Read only.</p>
      <OfferDetail internId={row.internId} proposalId={id} session={null} />
    </main>
  );
}
