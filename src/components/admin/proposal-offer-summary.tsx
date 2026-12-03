import { FileDown } from "lucide-react";

import { DetailRow } from "@/components/app/primitives";
import { ADMIN_PILL_SECONDARY } from "@/components/admin/surface";
import { ButtonAnchor } from "@/components/ui/button";
import { offerRows } from "@/lib/admin/offer-rows";
import { parseOffer } from "@/lib/offer";
import { sanitizeRichText } from "@/lib/richtext";

/**
 * A proposal's offer, structured the way legacy's admin showed it (role,
 * mode, location, dates, pricing, schedule, laptop, leave, JD as formatted
 * text, and the full-time block with its offer letter). Replaces the raw
 * `offer_details` key dump, which printed "[object Object]" for full-time
 * offers and the JD as raw HTML.
 *
 * No hooks and no server-only imports, so client dialogs can render it too.
 */
export function ProposalOfferSummary({
  proposalId,
  offerDetails,
  currency,
}: {
  proposalId: string;
  offerDetails: unknown;
  currency: string | null;
}) {
  const offer = parseOffer(offerDetails, currency);
  const jd = offer.jd ? sanitizeRichText(offer.jd) : "";
  const ft = offer.fullTime;
  const rows = (
    <dl className="divide-y divide-[color:var(--admin-rule)]">
      {offerRows(offerDetails, currency).map((r) => (
        <DetailRow key={r.label} label={r.label} value={r.capitalize ? <span className="capitalize">{r.text}</span> : r.text} mono={r.mono} />
      ))}
    </dl>
  );

  if (ft) {
    return (
      <div className="space-y-5">
        {rows}
        {ft.offerLetterKey || ft.offerLetterUrl ? (
          <ButtonAnchor href={`/api/proposals/${proposalId}/offer-letter`} target="_blank" rel="noopener noreferrer" variant="outline" size="sm" className={ADMIN_PILL_SECONDARY}>
            <FileDown className="size-4" aria-hidden />
            Offer letter
          </ButtonAnchor>
        ) : (
          <p className="text-sm text-text-subtle">No offer letter uploaded.</p>
        )}
        {jd ? <JobDescription html={jd} /> : null}
        {offer.additionalInfo ? <AdditionalInfo text={offer.additionalInfo} /> : null}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {rows}
      {jd ? <JobDescription html={jd} /> : null}
      {offer.additionalInfo ? <AdditionalInfo text={offer.additionalInfo} /> : null}
    </div>
  );
}

function AdditionalInfo({ text }: { text: string }) {
  return (
    <div>
      <p className="mb-2 text-sm font-semibold text-foreground">What the intern will learn</p>
      <p className="whitespace-pre-line rounded-[var(--radius-admin-card)] bg-[color:var(--admin-panel-2)] p-4 text-sm leading-relaxed text-foreground [overflow-wrap:anywhere]">{text}</p>
    </div>
  );
}

function JobDescription({ html }: { html: string }) {
  return (
    <div>
      <p className="mb-2 text-sm font-semibold text-foreground">Job description</p>
      <div
        className="prose-sm max-h-72 overflow-y-auto rounded-[var(--radius-admin-card)] bg-[color:var(--admin-panel-2)] p-4 text-sm leading-relaxed text-foreground [&_li]:ml-5 [&_ol]:list-decimal [&_p+p]:mt-2 [&_ul]:list-disc"
        // Allowlist-sanitised (lib/richtext), the same as blog bodies.
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}
