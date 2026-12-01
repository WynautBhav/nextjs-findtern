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
import { listManualInvoices, loadManualInvoiceHtml } from "@/lib/manual-invoice-db";
import { listCreditNotes } from "@/lib/credit-notes/credit-notes-list";
import { loadCreditNotePrint } from "@/lib/credit-notes/credit-note-print";
import { creditNoteHtml } from "@/lib/invoice";

import {
  adviceDocRow,
  collectDocuments,
  collegeDocRow,
  documentHref,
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
      .where(sql`${P.raw}->>'kind' = ${MANUAL_INVOICE_KIND} AND coalesce(${P.raw}->>'invoiceType', 'payroll') = 'payroll'`)
      .orderBy(desc(P.createdAt));
    // Payroll invoices keep their own row (USD, pass-through); every other hand-made employer invoice comes from the
    // manual-invoice engine in its own currency. A college's hand-made invoice is a seat batch, already listed with the
    // college tax invoices.
    const others = (await listManualInvoices({ limit: 500 })).filter((r) => r.type !== "payroll" && r.party.kind === "employer" && r.invoiceNumber);
    return [
      ...compact(rows.map(({ p, company }) => manualDocRow(p, company || "Unknown employer"))),
      ...others.map((r): DocumentRow => ({
        kind: "manual",
        party: "employer",
        partyName: r.party.name,
        number: r.invoiceNumber!,
        date: (r.paidAt ?? r.issuedAt)?.toISOString() ?? null,
        currency: r.currency === "USD" ? "USD" : "INR",
        amountMinor: r.amountMinor,
        gst: { totalMinor: r.amountMinor, ...r.gst },
        status: r.status,
        id: r.id,
        href: documentHref("manual", r.id, "employer"),
      })),
    ];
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
    if (row && !proposalId) {
      // Not payroll: the manual-invoice engine's own renderer (the same one the buyer's copy uses).
      const doc = await loadManualInvoiceHtml(id);
      return doc && row.p.invoiceNumber ? { ...doc, number: row.p.invoiceNumber } : null;
    }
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
const PARTY_OF = { employer: "employer", intern: "candidate", college: "college" } as const;

/** GST credit notes (own CN- series): listed from listCreditNotes, rendered by creditNoteHtml like the buyer's copy. */
const creditNoteSource: DocumentSource = {
  kind: "credit-note",
  async list() {
    const { rows } = await listCreditNotes({ limit: 500 });
    return rows.map((n): DocumentRow => ({
      kind: "credit-note",
      party: PARTY_OF[n.partyType],
      partyName: n.partyName ?? "Unknown",
      number: n.number,
      date: n.createdAt,
      currency: n.currency === "USD" ? "USD" : "INR",
      amountMinor: n.amountMinor,
      gst: { baseMinor: n.baseMinor, cgstMinor: n.cgstMinor, sgstMinor: n.sgstMinor, igstMinor: n.igstMinor, totalMinor: n.amountMinor, mode: n.currency === "USD" ? "export" : n.igstMinor > 0 ? "inter" : "intra" },
      status: n.status,
      id: n.id,
      href: documentHref("credit-note", n.id, PARTY_OF[n.partyType]),
    }));
  },
  async render(id) {
    const found = await loadCreditNotePrint(id);
    return found ? { html: creditNoteHtml(found.input), fileName: `credit-note-${found.note.number}.html`, number: found.note.number } : null;
  },
};

const optionalSources: DocumentSource[] = [creditNoteSource];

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
