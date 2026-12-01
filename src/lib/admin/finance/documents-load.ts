import { and, desc, eq, sql } from "drizzle-orm";

import { loadInvoice } from "@/lib/admin/billing/invoice";
import { loadCollegeOrders } from "@/lib/admin/college-orders-load";
import { loadOrders } from "@/lib/admin/employer-orders-load";
import { loadInternInvoices } from "@/lib/admin/intern-invoices-load";
import { getDb, schema } from "@/lib/db";
import { getInvoiceSeller } from "@/lib/invoice-seller";
import { parseOffer } from "@/lib/offer";
import { MANUAL_INVOICE_KIND } from "@/lib/payroll-invoice";
import { manualInvoiceFacts } from "@/lib/payroll-invoice-view";

import {
  adviceDocRow,
  collectDocuments,
  collegeDocRow,
  employerDocRow,
  internDocRow,
  manualDocRow,
  manualInvoiceDoc,
  renderDocument,
  type DocKind,
  type DocParty,
  type DocumentFilters,
  type DocumentRow,
  type DocumentSource,
  type RenderedDocument,
} from "./documents";

const compact = (rows: (DocumentRow | null)[]) => rows.filter((r): r is DocumentRow => r !== null);

/** Tax invoices of one party, listed from the very rows its own ledger page loads and rendered by `loadInvoice` (the customer's builders). */
function taxInvoiceSource(party: DocParty, loadKind: "employer" | "intern" | "college", rows: () => Promise<DocumentRow[]>): DocumentSource {
  return { kind: "invoice", party, list: rows, render: (id) => loadInvoice(loadKind, id) };
}

const manualSource: DocumentSource = {
  kind: "manual",
  party: "employer",
  async list() {
    const db = getDb();
    const P = schema.employerPayments;
    const rows = await db
      .select({ p: P, company: schema.employers.companyName })
      .from(P)
      .leftJoin(schema.employers, eq(schema.employers.id, P.employerId))
      .where(sql`${P.raw}->>'kind' = ${MANUAL_INVOICE_KIND}`)
      .orderBy(desc(P.createdAt));
    return compact(rows.map(({ p, company }) => manualDocRow(p, company || "Unknown employer")));
  },
  async render(id) {
    const db = getDb();
    const P = schema.employerPayments;
    // Only a payroll invoice: an ordinary order's id is not found here.
    const [row] = await db
      .select({ p: P, employer: schema.employers })
      .from(P)
      .leftJoin(schema.employers, eq(schema.employers.id, P.employerId))
      .where(and(eq(P.id, id), sql`${P.raw}->>'kind' = ${MANUAL_INVOICE_KIND}`))
      .limit(1);
    const proposalId = row ? manualInvoiceFacts(row.p.raw)?.proposalId : null;
    if (!row || !proposalId) return null;
    const [hire] = await db
      .select({ proposal: schema.proposals, first: schema.users.firstName, last: schema.users.lastName, projectName: schema.projects.projectName })
      .from(schema.proposals)
      .leftJoin(schema.users, eq(schema.users.id, schema.proposals.internId))
      .leftJoin(schema.projects, eq(schema.projects.id, schema.proposals.projectId))
      .where(eq(schema.proposals.id, proposalId))
      .limit(1);
    const offer = hire ? parseOffer(hire.proposal.offerDetails, hire.proposal.currency) : null;
    const intern = `${hire?.first ?? ""} ${hire?.last ?? ""}`.trim() || "Intern";
    const role = offer?.roleTitle || hire?.projectName || "Full-time role";
    return manualInvoiceDoc(
      { id: row.p.id, invoiceNumber: row.p.invoiceNumber, status: row.p.status, createdAt: row.p.createdAt, paidAt: row.p.paidAt, amountMinor: row.p.amountMinor, raw: row.p.raw },
      { intern: { name: intern, role }, seller: getInvoiceSeller(), liveBuyer: row.employer },
    );
  },
};

const adviceSource: DocumentSource = {
  kind: "advice",
  party: "candidate",
  async list() {
    const rows = await getDb()
      .select({ p: schema.internPayouts, first: schema.users.firstName, last: schema.users.lastName })
      .from(schema.internPayouts)
      .leftJoin(schema.users, eq(schema.users.id, schema.internPayouts.internId))
      .where(eq(schema.internPayouts.status, "paid"))
      .orderBy(desc(schema.internPayouts.paidAt));
    return rows.map(({ p, first, last }) => adviceDocRow(p, `${first ?? ""} ${last ?? ""}`));
  },
  render: (id) => loadInvoice("payout", id),
};

/**
 * Credit notes and college vouchers come from other workers: add their `DocumentSource` here (a list that returns
 * `DocumentRow`s of kind "credit-note" / "voucher", and a render that returns the customer's own HTML). Until then the
 * filter offers them and they simply have no rows.
 */
const optionalSources: DocumentSource[] = [];

export const financeDocumentSources = (): DocumentSource[] => [
  taxInvoiceSource("employer", "employer", async () => compact((await loadOrders()).rows.map(employerDocRow))),
  taxInvoiceSource("candidate", "intern", async () => compact((await loadInternInvoices()).map(internDocRow))),
  taxInvoiceSource("college", "college", async () => compact((await loadCollegeOrders()).map(collegeDocRow))),
  manualSource,
  adviceSource,
  ...optionalSources,
];

/** The "Invoices & billing" list: every document, filtered, newest first. */
export const listFinanceDocuments = (filters: DocumentFilters = {}): Promise<DocumentRow[]> => collectDocuments(financeDocumentSources(), filters);

/** One document's HTML, or null when no source holds that id for that kind. */
export const loadFinanceDocument = (kind: DocKind, id: string, party?: DocParty): Promise<RenderedDocument | null> => renderDocument(financeDocumentSources(), kind, id, party);
