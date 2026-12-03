import { redirect } from "next/navigation";

import { internTabPath } from "@/lib/admin/finance/contract";

/** The Guaranteed internship request page was folded into Refunds (owner, 3 Dec 2026): eligibility is now automatic there. */
export default function InternGuaranteePage() {
  redirect(internTabPath("refund"));
}
