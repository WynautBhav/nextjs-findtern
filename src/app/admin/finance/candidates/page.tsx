import { redirect } from "next/navigation";

import { financeHref, type FilterKey } from "@/lib/admin/finance/contract";
import { flattenParams, type RawSearchParams } from "@/lib/admin/params";

export const dynamic = "force-dynamic";

/** Finance › Candidates became Billing & payments › Intern (owner, 2 Dec 2026): an old link opens the tab that shows the same list. */
export default async function FinanceCandidatesRedirect({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams) as Partial<Record<"view" | FilterKey | "q", string>>;
  redirect(financeHref("candidates", params));
}
