import { humanizeStatus } from "../../components/app/status.ts";
import type { DrawerProposal } from "./proposal-drawer-data.ts";
import { offerExportRows } from "./offer-rows.ts";

export type DetailExportRow = { section: string; field: string; value: string };

/**
 * Every line of the proposal window (Who, Offer, Timeline, Linked interview) as section / field / value, in the order
 * `ProposalDetailBody` prints them, for its Export button.
 */
export function proposalDetailRows(p: DrawerProposal): DetailExportRow[] {
  const row = (section: string, field: string, value: string) => ({ section, field, value });
  const head = [
    row("Proposal", "Project", p.project),
    row("Proposal", "Type", `${p.typeLabel}${p.ppo ? " · PPO" : ""}`),
    row("Proposal", "Status", p.outcome.label),
    ...(p.expiryLabel ? [row("Proposal", "Expiry", p.expiryLabel)] : []),
  ];
  const who = [
    row("Who", "Candidate", p.candidate),
    row("Who", "Email", p.email ?? ""),
    row("Who", "Phone", p.phone ?? ""),
    row("Who", "Company", p.company),
    row("Who", "Flow", p.flow),
    row("Who", "Sent", p.sent),
    ...(p.pay.employerMonthly ? [row("Who", "Employer pays", `${p.pay.employerMonthly} a month`)] : []),
    ...(p.pay.internStipend ? [row("Who", "Intern stipend", `${p.pay.internStipend} a month`)] : []),
    ...(!p.pay.employerMonthly && !p.pay.internStipend ? [row("Who", "Pay", p.pay.label)] : []),
  ];
  return [
    ...head,
    ...who,
    ...offerExportRows(p.offerDetails, p.currency).map((r) => row("Offer", r.field, r.value)),
    ...p.steps.map((s) => row("Timeline", s.label, s.at)),
    ...(p.interview
      ? [
          row("Linked interview", "Status", humanizeStatus(p.interview.status)),
          row("Linked interview", "Booked", p.interview.booked),
          row("Linked interview", "Slot", p.interview.slot),
          row("Linked interview", "Meeting link", p.interview.link ?? "No link"),
        ]
      : []),
  ];
}
