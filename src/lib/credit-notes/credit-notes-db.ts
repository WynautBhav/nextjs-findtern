// Postgres wiring for GST credit notes: number, issue, void. Raw SQL over a pg client, no pool (so a refund and its credit note share one
// transaction, and it tests with a fake like employer-refund.ts). Callers must already be authorised (the admin routes check the role and transactions:write).
import type { QueryClient as PgClient } from "../refunds/employer-refund.ts";
import { txBuyer } from "../admin/transactions/model.ts";
import { financialYear, invoiceNumberOf } from "../invoice.ts";
import { orderRefunds } from "../refund-accounting.ts";
import { formatCreditNoteNumber, PARTY_OF, planCreditNote, REASON_CODES, type CreditNoteKind, type OriginalFacts, type PartyType, type ReasonCode } from "./plan.ts";

export const CREDIT_NOTE_AUDIT_SQL = `INSERT INTO admin_audit_log (admin_id, action, target_type, target_id, meta) VALUES ($1,$2,$3,$4,$5::jsonb)`;

/** The party fields a printed credit note shows, from the party's own profile. */
export type PartyDisplay = { name: string; email: string | null; gstin: string | null; city: string | null; state: string | null; country: string | null; pincode: string | null };

/** The invoice a credit note reverses, with the buyer it was taxed on. */
export type Original = OriginalFacts & {
  kind: CreditNoteKind;
  id: string;
  partyType: PartyType;
  partyId: string;
  invoiceNumber: string;
  invoiceDate: Date | null;
  raw: unknown;
  display: PartyDisplay;
};

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Per kind: the query (columns named alike) and the table alias the row lock goes on. `$1` is the invoice row id. */
const ORIGIN_SQL: Record<CreditNoteKind, { select: string; lock: string }> = {
  employer_payment: {
    select: `SELECT p.id, p.employer_id AS party_id, p.status, p.amount_minor, p.currency, p.invoice_number, p.paid_at, p.created_at, p.raw,
                    e.company_name AS name, e.company_email AS email, e.gst_number AS gstin, e.city, e.state, e.country, e.billing_pincode AS pincode
               FROM employer_payments p LEFT JOIN employers e ON e.id = p.employer_id WHERE p.id = $1`,
    lock: "p",
  },
  intern_payment: {
    select: `SELECT p.id, p.intern_id AS party_id, p.status, p.amount_minor, p.currency, p.invoice_number, p.paid_at, p.created_at, p.raw,
                    trim(coalesce(u.first_name,'') || ' ' || coalesce(u.last_name,'')) AS name, u.email, NULL::text AS gstin, o.city, o.state, 'India' AS country, o.pin_code AS pincode
               FROM intern_payments p LEFT JOIN users u ON u.id = p.intern_id LEFT JOIN intern_onboarding o ON o.user_id = p.intern_id WHERE p.id = $1`,
    lock: "p",
  },
  college_seat_batch: {
    select: `SELECT b.id, b.college_id AS party_id, b.status, b.amount_minor, 'INR' AS currency, b.invoice_number, b.paid_at, b.created_at, '{}'::jsonb AS raw,
                    c.name, NULL::text AS email, c.gstin, c.city, c.state, 'India' AS country, NULL::text AS pincode
               FROM college_seat_batches b LEFT JOIN colleges c ON c.id = b.college_id WHERE b.id = $1`,
    lock: "b",
  },
};
const SOURCE_OF: Record<CreditNoteKind, "employer" | "intern" | "college"> = { employer_payment: "employer", intern_payment: "intern", college_seat_batch: "college" };

/** Loads one invoice row; `lock` takes the row lock the cap check relies on (inside a transaction). Null when it does not exist. */
export async function loadOriginal(c: PgClient, kind: CreditNoteKind, id: string, lock = false): Promise<Original | null> {
  const q = ORIGIN_SQL[kind];
  const { rows } = await c.query(`${q.select} LIMIT 1${lock ? ` FOR UPDATE OF ${q.lock}` : ""}`, [id]);
  const r = rows[0];
  if (!r) return null;
  const display: PartyDisplay = { name: str(r.name) ?? "Customer", email: str(r.email), gstin: str(r.gstin), city: str(r.city), state: str(r.state), country: str(r.country), pincode: str(r.pincode) };
  const paidAt = (r.paid_at ?? r.created_at) as Date | null;
  return {
    kind,
    id: r.id as string,
    partyType: PARTY_OF[kind],
    partyId: r.party_id as string,
    status: String(r.status),
    amountMinor: Number(r.amount_minor),
    currency: String(r.currency || "INR").toUpperCase(),
    buyer: txBuyer({ source: SOURCE_OF[kind], raw: r.raw as Record<string, unknown> | null }, { gstin: display.gstin, state: display.state, pincode: display.pincode, country: display.country }),
    invoiceNumber: invoiceNumberOf({ id: r.id as string, invoiceNumber: r.invoice_number as string | null }),
    invoiceDate: paidAt ? new Date(paidAt) : null,
    raw: r.raw,
    display,
  };
}

/**
 * The next credit note number: one atomic upsert on the financial year's counter (two notes issued at once can never share
 * a serial, like assignInvoiceNumber). Call inside the issuing transaction so a rollback also takes the serial back.
 */
export async function assignCreditNoteNumber(c: PgClient, issuedAt: Date = new Date()): Promise<{ number: string; fy: string }> {
  const fy = financialYear(issuedAt);
  const { rows } = await c.query(
    `INSERT INTO credit_note_counters (fy, last) VALUES ($1, 1) ON CONFLICT (fy) DO UPDATE SET last = credit_note_counters.last + 1, updated_at = now() RETURNING last`,
    [fy],
  );
  return { number: formatCreditNoteNumber(issuedAt, Number(rows[0].last)), fy };
}

export type CreditNoteRow = {
  id: string; number: string; fy: string; partyType: PartyType; partyId: string; partyName: string | null;
  againstKind: CreditNoteKind; againstId: string; againstInvoiceNumber: string | null; currency: string;
  amountMinor: number; baseMinor: number; cgstMinor: number; sgstMinor: number; igstMinor: number;
  reasonCode: ReasonCode; reason: string | null; refundId: string | null; employerCreditId: string | null;
  status: "issued" | "void"; createdBy: string; createdAt: string | null; voidReason: string | null; voidedAt: string | null;
};

const iso = (v: unknown) => (v ? new Date(v as Date).toISOString() : null);
export function toRow(r: Record<string, unknown>): CreditNoteRow {
  return {
    id: r.id as string, number: r.number as string, fy: r.fy as string, partyType: r.party_type as PartyType, partyId: r.party_id as string, partyName: (r.party_name as string | null) ?? null,
    againstKind: r.against_kind as CreditNoteKind, againstId: r.against_id as string, againstInvoiceNumber: (r.against_invoice_number as string | null) ?? null, currency: r.currency as string,
    amountMinor: Number(r.amount_minor), baseMinor: Number(r.base_minor), cgstMinor: Number(r.cgst_minor), sgstMinor: Number(r.sgst_minor), igstMinor: Number(r.igst_minor),
    reasonCode: r.reason_code as ReasonCode, reason: (r.reason as string | null) ?? null, refundId: (r.refund_id as string | null) ?? null, employerCreditId: (r.employer_credit_id as string | null) ?? null,
    status: r.status as "issued" | "void", createdBy: r.created_by as string, createdAt: iso(r.created_at), voidReason: (r.void_reason as string | null) ?? null, voidedAt: iso(r.voided_at),
  };
}

export type IssueRequest = {
  kind: CreditNoteKind;
  /** employer_payments.id, intern_payments.id or college_seat_batches.id. */
  id: string;
  amountMinor: number;
  currency: string;
  reasonCode: ReasonCode;
  reason: string;
  /** The refund this documents: a raw.refunds entry id of the order, or a payment_refunds id of the intern fee. */
  refundId?: string | null;
  employerCreditId?: string | null;
  actorId: string;
  /** Same key twice issues once. */
  key: string;
  issuedAt?: Date;
};
export type IssueOutcome =
  | { kind: "issued" | "duplicate"; note: CreditNoteRow }
  | { kind: "invalid" | "not_found" | "not_paid" | "wrong_currency" | "bad_refund" | "refund_has_note" | "bad_credit" | "key_conflict" }
  | { kind: "over_cap"; leftMinor: number };

/**
 * Issues a credit note against one invoice. Call inside one transaction: the row lock on the invoice makes the idempotency
 * check, the cap check and the insert one step, so two clicks (or two admins) at once can never credit more than the invoice
 * charged. `refundIsNew`: the caller is recording the refund itself in this transaction and writes the number onto the entry.
 */
export async function issueCreditNote(c: PgClient, req: IssueRequest, opts: { refundIsNew?: boolean } = {}): Promise<IssueOutcome> {
  if (!REASON_CODES.includes(req.reasonCode) || !req.key.trim() || !req.actorId.trim() || !req.reason.trim()) return { kind: "invalid" };
  const original = await loadOriginal(c, req.kind, req.id, true);
  if (!original) return { kind: "not_found" };

  const dupe = await c.query(`SELECT * FROM credit_notes WHERE idempotency_key = $1 LIMIT 1`, [req.key]);
  if (dupe.rows[0]) return dupe.rows[0].against_id === original.id && dupe.rows[0].against_kind === original.kind ? { kind: "duplicate", note: toRow(dupe.rows[0]) } : { kind: "key_conflict" };

  const credited = await c.query(`SELECT coalesce(sum(amount_minor), 0)::bigint AS n FROM credit_notes WHERE against_kind = $1 AND against_id = $2 AND status = 'issued'`, [original.kind, original.id]);
  const plan = planCreditNote(original, Number(credited.rows[0].n), req);
  if (plan.kind !== "ok") return plan;

  const refundId = req.refundId?.trim() || null;
  if (refundId) {
    if (!opts.refundIsNew) {
      if (original.kind === "employer_payment") {
        const entry = orderRefunds({ status: original.status, amountMinor: original.amountMinor, currency: original.currency, raw: original.raw }).refunds.find((e) => e.id === refundId);
        if (!entry || req.amountMinor > entry.amountMinor) return { kind: "bad_refund" };
        if (entry.creditNote) return { kind: "refund_has_note" };
      } else if (original.kind === "intern_payment") {
        if (!(await c.query(`SELECT 1 FROM payment_refunds WHERE id = $1 AND intern_payment_id = $2 LIMIT 1`, [refundId, original.id])).rows[0]) return { kind: "bad_refund" };
      } else return { kind: "bad_refund" };
    }
    if ((await c.query(`SELECT 1 FROM credit_notes WHERE refund_id = $1 AND status = 'issued' LIMIT 1`, [refundId])).rows[0]) return { kind: "refund_has_note" };
  }
  const creditId = req.employerCreditId?.trim() || null;
  if (creditId) {
    const own = original.kind === "employer_payment" && (await c.query(`SELECT 1 FROM employer_credits WHERE id = $1 AND employer_id = $2 LIMIT 1`, [creditId, original.partyId])).rows[0];
    if (!own) return { kind: "bad_credit" };
  }

  const { number, fy } = await assignCreditNoteNumber(c, req.issuedAt);
  const s = plan.split;
  const { rows } = await c.query(
    `INSERT INTO credit_notes (number, fy, party_type, party_id, against_kind, against_id, against_invoice_number, currency, amount_minor, base_minor, cgst_minor, sgst_minor, igst_minor,
                               reason_code, reason, refund_id, employer_credit_id, idempotency_key, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING *`,
    [number, fy, original.partyType, original.partyId, original.kind, original.id, original.invoiceNumber, original.currency, req.amountMinor, s.baseMinor, s.cgstMinor, s.sgstMinor, s.igstMinor,
      req.reasonCode, req.reason.trim(), refundId, creditId, req.key, req.actorId],
  );
  if (refundId && !opts.refundIsNew && original.kind === "employer_payment") {
    await c.query(
      `UPDATE employer_payments SET updated_at = now(), raw = jsonb_set(raw, '{refunds}', (
         SELECT jsonb_agg(CASE WHEN e->>'id' = $2 THEN jsonb_set(e, '{creditNote}', to_jsonb($3::text)) ELSE e END ORDER BY ord) FROM jsonb_array_elements(raw->'refunds') WITH ORDINALITY AS t(e, ord))) WHERE id = $1`,
      [original.id, refundId, number],
    );
  }
  await c.query(CREDIT_NOTE_AUDIT_SQL, [
    req.actorId, "credit_note.issued", "credit_notes", rows[0].id,
    JSON.stringify({ number, againstKind: original.kind, againstId: original.id, againstInvoiceNumber: original.invoiceNumber, partyType: original.partyType, partyId: original.partyId, amountMinor: req.amountMinor, currency: original.currency, reasonCode: req.reasonCode, reason: req.reason.trim(), refundId, employerCreditId: creditId }),
  ]);
  return { kind: "issued", note: toRow(rows[0]) };
}

export type VoidOutcome = { kind: "voided"; note: CreditNoteRow } | { kind: "invalid" | "not_found" | "already_void" };

/**
 * Voids an issued credit note: it keeps its number (never reused), stops counting toward the invoice's cap, and a refund entry
 * that showed it goes back to "credit note needed". Call inside one transaction.
 */
export async function voidCreditNote(c: PgClient, req: { id: string; reason: string; actorId: string }): Promise<VoidOutcome> {
  if (!req.reason.trim() || !req.actorId.trim()) return { kind: "invalid" };
  const found = await c.query(`SELECT * FROM credit_notes WHERE id = $1 LIMIT 1 FOR UPDATE`, [req.id]);
  const note = found.rows[0];
  if (!note) return { kind: "not_found" };
  if (note.status === "void") return { kind: "already_void" };
  if (note.refund_id && note.against_kind === "employer_payment") {
    await c.query(
      `UPDATE employer_payments SET updated_at = now(), raw = jsonb_set(raw, '{refunds}', (
         SELECT jsonb_agg(CASE WHEN e->>'id' = $2 AND e->>'creditNote' = $3 THEN jsonb_set(e, '{creditNote}', 'null'::jsonb) ELSE e END ORDER BY ord) FROM jsonb_array_elements(raw->'refunds') WITH ORDINALITY AS t(e, ord)))
       WHERE id = $1 AND jsonb_typeof(raw->'refunds') = 'array'`,
      [note.against_id, note.refund_id, note.number],
    );
  }
  const { rows } = await c.query(`UPDATE credit_notes SET status = 'void', void_reason = $2, voided_by = $3, voided_at = now() WHERE id = $1 RETURNING *`, [req.id, req.reason.trim(), req.actorId]);
  await c.query(CREDIT_NOTE_AUDIT_SQL, [req.actorId, "credit_note.voided", "credit_notes", req.id, JSON.stringify({ number: note.number, againstKind: note.against_kind, againstId: note.against_id, amountMinor: Number(note.amount_minor), currency: note.currency, reason: req.reason.trim() })]);
  return { kind: "voided", note: toRow(rows[0]) };
}
