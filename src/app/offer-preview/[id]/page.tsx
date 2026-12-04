import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";

import { OfferDetail } from "@/components/intern/offer/offer-detail";
import { ProposalAvatar } from "@/components/employer/proposal-avatar";
import { ExpiredNotice } from "@/components/employer/proposal-detail/cgpa-notice";
import { TakedownBanner } from "@/components/employer/takedown-banner";
import { ProposalView } from "@/app/employer/proposal/[id]/proposal-view";
import { loadEmployerProposalView } from "@/app/employer/proposal/[id]/view-data";
import { getSession } from "@/lib/auth";
import { recordAdminAudit } from "@/lib/admin/audit";
import { getDb, schema } from "@/lib/db";
import { hasAnyPermission } from "@/lib/security/guards";

export const metadata: Metadata = { title: "Offer preview", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * Staff only (interns:read): one offer exactly as its intern sees it (stipend, hours, paid leave, shift, joining date), read
 * only, so Log a payment and the ledger can be checked against what the intern accepted. Outside the admin shell so it fits
 * the document window; guarded here, like an /api/admin route.
 */
export default async function OfferPreview({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ as?: string }> }) {
  const session = await getSession();
  if (!session || session.role !== "admin" || !hasAnyPermission(session, ["interns:read"])) notFound();
  const { id } = await params;
  if (!/^[\w-]{1,64}$/.test(id)) notFound();
  const [row] = await getDb().select().from(schema.proposals).where(eq(schema.proposals.id, id)).limit(1);
  if (!row) notFound();
  if ((await searchParams).as === "employer") return <AsEmployer proposal={row} adminId={session.uid} />;
  await recordAdminAudit(getDb(), { adminId: session.uid, action: "view.offer_as_intern", targetType: "proposal", targetId: id, meta: { internId: row.internId } }).catch((e) => console.error("[offer-preview] audit", e));
  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <p className="mb-5 rounded-apple-sm bg-ink-50 px-4 py-2.5 text-sm text-ink-700">Exactly what the intern sees for this offer. Read only.</p>
      <OfferDetail internId={row.internId} proposalId={id} session={null} />
    </main>
  );
}

/**
 * `?as=employer` (Billing › Employers: "the offer the employer sent"): the employer's own proposal page, from the same
 * loader, read only. Every button that acts (pay, edit, withdraw, book, join) is left out; the profile link goes to the
 * admin profile.
 */
async function AsEmployer({ proposal, adminId }: { proposal: typeof schema.proposals.$inferSelect; adminId: string }) {
  await recordAdminAudit(getDb(), { adminId, action: "view.offer_as_employer", targetType: "proposal", targetId: proposal.id, meta: { employerId: proposal.employerId } }).catch((e) => console.error("[offer-preview] audit", e));
  const v = await loadEmployerProposalView(proposal);
  const state = { ...v.state, canPay: false, canEdit: false, canWithdraw: false, canSendNew: false };
  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <p className="mb-5 rounded-apple-sm bg-ink-50 px-4 py-2.5 text-sm text-ink-700">Exactly what the employer sees for this offer. Read only.</p>
      <ProposalView
        proposalId={proposal.id}
        avatar={<ProposalAvatar photoUrl={v.photoUrl} initials={v.initials} presence={v.presence} />}
        internName={v.internName}
        profileHref={`/admin/interns/${encodeURIComponent(proposal.internId)}`}
        projectName={v.projectName}
        title={v.offer.roleTitle || v.projectName || "Proposal"}
        state={state}
        offer={v.offer}
        score={v.score}
        strip={v.strip}
        breakdownLines={v.breakdown.lines}
        flexible={v.flexible}
        ist={v.ist}
        skills={v.skills}
        ratings={v.ratings}
        timeline={v.timeline}
        sendNewHref={null}
        takedown={v.projectDown ? <TakedownBanner projects={[{ id: v.projectDown.id, name: v.projectName ?? "This project", reason: v.projectDown.reason }]} /> : null}
        notices={<ExpiredNotice state={state} />}
        interview={null}
        actions={null}
        backHref={null}
      />
    </main>
  );
}
