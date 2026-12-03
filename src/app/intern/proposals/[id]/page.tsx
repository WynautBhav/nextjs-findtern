import type { Metadata } from "next";

import { OfferDetail } from "@/components/intern/offer/offer-detail";
import { requireRole } from "@/lib/auth";

export const metadata: Metadata = {
  title: "Offer",
  robots: { index: false, follow: false },
};

/** One offer, as the intern reads it. The page itself lives in OfferDetail, so staff can open exactly the same view. */
export default async function ProposalDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireRole("intern");
  return <OfferDetail internId={session.uid} proposalId={id} session={session} />;
}
