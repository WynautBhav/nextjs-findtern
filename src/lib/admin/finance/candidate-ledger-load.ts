import { inArray, sql } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { phoneText } from "@/lib/admin/contacts";
import { hiredWhere, isTestEmployer } from "@/lib/admin/scope";
import { proposalOf } from "@/lib/admin/stipend-dues";
import { isPayrollFullTime, parseOffer } from "@/lib/offer";
import { candidateLedger, type LedgerHire, type LedgerPayout, type LedgerRow } from "./candidate-ledger.ts";

const PAID_KINDS = ["stipend", "completion_bonus", "payroll"] as const;

/**
 * The facts behind the earnings ledger: every hire of a real company (the hired rule the Intern tree uses, test
 * companies left out), every paid stipend, completion bonus and payroll salary, and each candidate's contact.
 */
export async function loadCandidateLedger(): Promise<LedgerRow[]> {
  const db = getDb();
  const hireRows = await db.execute<{ id: string; intern_id: string; employer_id: string; company_email: string | null; company_name: string | null; offer_details: unknown; currency: string | null; completion_bonus_at: unknown }>(sql`
    SELECT p.id, p.intern_id, p.employer_id, e.company_email, e.company_name, p.offer_details, p.currency, p.completion_bonus_at
    FROM proposals p LEFT JOIN employers e ON e.id = p.employer_id
    WHERE ${hiredWhere("p")}`);
  const hires: LedgerHire[] = [];
  for (const h of hireRows.rows) {
    if (isTestEmployer({ id: h.employer_id, companyEmail: h.company_email })) continue;
    const offer = parseOffer(h.offer_details as never, h.currency as never);
    const ft = offer.fullTime;
    hires.push({
      proposalId: h.id,
      internId: h.intern_id,
      company: h.company_name ?? "Company",
      role: offer.roleTitle || (ft ? "Full-time role" : "Internship"),
      track: isPayrollFullTime(offer) ? "payroll" : ft ? "direct" : "internship",
      months: ft ? 0 : offer.months,
      startDate: (ft?.startDate ?? offer.startDate) || null,
      completed: Boolean(h.completion_bonus_at),
      unpaid: !ft && offer.monthlyMinor === 0,
      annualCtcMinor: ft?.annualCtcMinor ?? null,
      currency: offer.currency,
    });
  }
  const internIds = [...new Set(hires.map((h) => h.internId))];
  if (!internIds.length) return [];
  const [users, payouts] = await Promise.all([
    db.select({ id: schema.users.id, firstName: schema.users.firstName, lastName: schema.users.lastName, email: schema.users.email, cc: schema.users.countryCode, phone: schema.users.phoneNumber }).from(schema.users).where(inArray(schema.users.id, internIds)),
    db
      .select({ id: schema.internPayouts.id, internId: schema.internPayouts.internId, kind: schema.internPayouts.kind, status: schema.internPayouts.status, amountMinor: schema.internPayouts.amountMinor, currency: schema.internPayouts.currency, paidAt: schema.internPayouts.paidAt, reference: schema.internPayouts.referenceId, raw: schema.internPayouts.raw, bonusProposalId: schema.internPayouts.bonusProposalId })
      .from(schema.internPayouts)
      .where(inArray(schema.internPayouts.internId, internIds)),
  ]);
  const paid: LedgerPayout[] = payouts
    .filter((p) => String(p.status).toLowerCase() === "paid" && (PAID_KINDS as readonly string[]).includes(String(p.kind)))
    .map((p) => ({
      id: p.id,
      internId: p.internId,
      proposalId: p.bonusProposalId ?? proposalOf(p.raw) ?? null,
      kind: p.kind as LedgerPayout["kind"],
      amountMinor: p.amountMinor,
      currency: p.currency,
      paidAt: p.paidAt ? new Date(p.paidAt).toISOString() : null,
      reference: p.reference,
    }));
  const people = users.map((u) => ({ id: u.id, name: `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || "Candidate", email: u.email ?? null, phone: phoneText(u.cc, u.phone) }));
  return candidateLedger({ people, hires, payouts: paid });
}
