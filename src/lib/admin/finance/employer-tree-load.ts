import { and, eq, ne } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { isHiredProposal } from "@/lib/hire-status";
import { isPayrollFullTime, parseOffer } from "@/lib/offer";
import { MANUAL_INVOICE_KIND } from "@/lib/payroll-invoice";
import { isPpoOffer } from "@/lib/admin/dashboard-board-pure";
import { phoneText } from "@/lib/admin/contacts";
import { realEmployerId, realEmployers } from "@/lib/admin/scope";
import { buildCompanyRows } from "@/lib/admin/finance/employers";
import { hireMoney } from "@/lib/admin/finance/intern-tree-load";
import type { EmpTreeInput, TreeOffer } from "@/lib/admin/finance/employer-tree";

/**
 * The facts behind the Employers dashboard tree, from the DB: every real employer (onboarded or not, on a drive or not)
 * with the money received from it (Billing's "By company" rule, `buildCompanyRows`), and every offer it sent (drafts are
 * not sent) with what it brought in (`hireMoney`, the Intern dashboard's rule).
 */
export async function loadEmployerTreeInput(): Promise<EmpTreeInput> {
  const db = getDb();
  const E = schema.employers;
  const P = schema.employerPayments;
  const pr = schema.proposals;
  const [employers, onDrive, proposals, orders, links] = await Promise.all([
    db.select({ id: E.id, name: E.companyName, email: E.companyEmail, cc: E.countryCode, phone: E.phoneNumber, onboarded: E.onboardingCompleted }).from(E).where(realEmployers()),
    db.selectDistinct({ employerId: schema.collegeDriveEmployers.employerId }).from(schema.collegeDriveEmployers),
    db
      .select({ id: pr.id, employerId: pr.employerId, status: pr.status, hiredAt: pr.hiredAt, driveId: pr.driveId, offerDetails: pr.offerDetails, currency: pr.currency, firstName: schema.users.firstName, lastName: schema.users.lastName })
      .from(pr)
      .leftJoin(schema.users, eq(schema.users.id, pr.internId))
      .where(and(ne(pr.status, "draft"), realEmployerId(pr.employerId))),
    db.select({ id: P.id, employerId: P.employerId, status: P.status, gateway: P.gateway, amountMinor: P.amountMinor, currency: P.currency, raw: P.raw, paidAt: P.paidAt }).from(P),
    db.select().from(schema.employerPaymentProposals),
  ]);

  // Received per employer: the "By company" paid figure (checkout orders; a payroll invoice is in Invoices, as there).
  const checkout = orders.filter((o) => (o.raw as { kind?: unknown } | null)?.kind !== MANUAL_INVOICE_KIND);
  const paidOf = new Map(buildCompanyRows({ employers: employers.map((e) => ({ id: e.id, name: e.name })), payments: checkout, dues: new Map() }).map((r) => [r.employerId, r.paid]));
  const drive = new Set(onDrive.map((d) => d.employerId));
  const moneyOf = hireMoney(orders, links);

  const offers: TreeOffer[] = proposals.map((p) => {
    const offer = parseOffer(p.offerDetails, p.currency);
    const fullTime = offer.fullTime !== null;
    const hired = isHiredProposal(p);
    const got = hired ? moneyOf({ id: p.id, employerId: p.employerId, offer, hiredAt: p.hiredAt, internship: !fullTime }) : null;
    return {
      proposalId: p.id,
      employerId: p.employerId,
      drive: p.driveId !== null,
      track: fullTime ? "fulltime" : "internship",
      ppo: isPpoOffer(p.offerDetails, fullTime),
      payroll: isPayrollFullTime(offer),
      hired,
      fee: got?.fee ?? { inr: 0, usd: 0 },
      stipend: got?.stipend ?? { inr: 0, usd: 0 },
      payrollFee: got?.payrollFee ?? { inr: 0, usd: 0 },
      candidate: `${p.firstName ?? ""} ${p.lastName ?? ""}`.trim() || "Candidate",
      role: offer.roleTitle,
      hiredAt: p.hiredAt ? p.hiredAt.toISOString() : null,
    };
  });

  return {
    employers: employers.map((e) => ({
      id: e.id,
      company: e.name?.trim() || "Unknown employer",
      email: e.email,
      phone: phoneText(e.cc, e.phone),
      onboarded: e.onboarded,
      onDrive: drive.has(e.id),
      received: paidOf.get(e.id) ?? { inr: 0, usd: 0 },
    })),
    offers,
  };
}
