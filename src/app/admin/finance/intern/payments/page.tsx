import { permanentRedirect } from "next/navigation";

import { PAYMENT_TYPE_TAB, PAYMENT_TYPES, internTabPath, type PaymentType } from "@/lib/admin/finance/contract";
import { flattenParams, type RawSearchParams } from "@/lib/admin/params";

/**
 * Payments to candidates became Stipend, Refund, Payroll and Completion bonus (owner spec, 3 Dec 2026). Older links
 * (`?type=refund`, bookmarks, audit-log links) land on the tab that now lists that kind of payment.
 */
export default async function PaymentsToCandidatesMoved({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const { type, q } = flattenParams(await searchParams);
  const tab = type && type in PAYMENT_TYPES ? PAYMENT_TYPE_TAB[type as PaymentType] : "stipend";
  // The Stipend tab reads `q` (a link that names one candidate); the old "upcoming" filter is its default view.
  permanentRedirect(`${internTabPath(tab)}${q && tab === "stipend" ? `?q=${encodeURIComponent(q)}` : ""}`);
}
