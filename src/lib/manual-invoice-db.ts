import { randomUUID } from "node:crypto";

import { and, desc, eq, gte, inArray, lt, ne, sql, type SQL } from "drizzle-orm";

import { recordAdminAudit, redactMeta } from "@/lib/admin/audit";
import { rowSnapshot } from "@/lib/admin/audit-snapshots";
import { gstOf } from "@/lib/admin/gst-split";
import { revenueMinorOf } from "@/lib/admin/revenue";
import { withLock } from "@/lib/advisory-lock";
import { SEAT_PRICE_MINOR, seatBatchProblem } from "@/lib/college/money";
import { rolloverApplied, recordRolloverUse } from "@/lib/college/rollover-db";
import { markSeatBatchPaid, voidSeatBatch } from "@/lib/college/seat-batch-db";
import { seatInvoiceInput } from "@/lib/college/seat-invoice";
import { getDb, schema } from "@/lib/db";
import { withPgTransaction } from "@/lib/db/pg-tx";
import { GST_RATE, type GstSplit } from "@/lib/gst";
import { buyerFromEmployer, invoiceBuyerOf, invoiceBuyerPatch } from "@/lib/invoice-buyer";
import { assignInvoiceNumber } from "@/lib/invoice-number";
import { getInvoiceSeller } from "@/lib/invoice-seller";
import { taxInvoiceHtml } from "@/lib/invoice";
import { payrollInvoiceHtml, type PayrollInvoiceInput } from "@/lib/invoice-premium";
import { frozenGst, manualInvoiceDraft, manualInvoiceHtml, manualInvoicePartyOf, manualInvoiceView, MANUAL_INVOICE_TYPES, type ManualInvoiceInput, type ManualInvoiceType } from "@/lib/manual-invoice";
import { MANUAL_INVOICE_KIND } from "@/lib/payroll-invoice";
import { manualInvoiceStatus, type ManualInvoiceStatus } from "@/lib/payroll-invoice-view";
import { isRealDay, todayIst } from "@/lib/offer";
import { extendSubscriptionIn, OVERRIDE_LOCK } from "@/lib/subscription/override-db";

/**
 * The database side of hand-made invoices (pure rules: manual-invoice.ts). Employer invoices are `employer_payments`
 * rows (`raw.kind = "manual_invoice"`, status created = Due, paid, void); college invoices are `college_seat_batches`
 * rows (pending = Due, paid, void), so a paid one raises the seat cap through the one seat-paid function. A row is
 * money received only once it is paid: the revenue queries count status `paid` and nothing else.
 */

/** A set-off's credit is optional on the way in: left out, it takes all the college's rolled-over credit (never the whole invoice). */
type SetoffInput = Omit<Extract<ManualInvoiceInput, { type: "college_bonus_setoff" }>, "creditMinor"> & { creditMinor?: number };
export type IssueInput = Exclude<ManualInvoiceInput, { type: "college_bonus_setoff" }> | SetoffInput;

export type IssueOut =
  | { ok: true; id: string; invoiceNumber: string | null; totalMinor: number; status: ManualInvoiceStatus; replayed: boolean; instalmentGroup?: string }
  | { ok: false; status: number; error: string };

const fail = (status: number, error: string) => ({ ok: false, status, error }) as const;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const noonIst = (day: string) => new Date(`${day}T12:00:00+05:30`);

/** The one idempotency rule for both kinds of invoice: the same admin and key is the same invoice, found again through the audit trail. */
const ISSUED = "invoice.manual_issued";

/**
 * Issue a hand-made invoice. `key` is one per opened form: a double submit returns the first invoice (`replayed`).
 * `groupId` ties the later parts of an instalment plan to the first (it is created with part 1).
 * An employer invoice is numbered at issue (like payroll); a college seat invoice is numbered when it is paid (the seat flow).
 */
export async function issueManualInvoice(args: { input: IssueInput; partyId: string; actorId: string; key: string; groupId?: string; now?: Date }): Promise<IssueOut> {
  const type: string = args.input.type; // the wire is untyped: payroll and unknown names are refused here
  if (!MANUAL_INVOICE_TYPES.includes(type as ManualInvoiceType) || type === "payroll") return fail(400, "Choose an invoice type.");
  return manualInvoicePartyOf(type as ManualInvoiceType) === "college" ? issueCollege(args) : issueEmployer(args);
}

async function issueEmployer(args: { input: IssueInput; partyId: string; actorId: string; key: string; groupId?: string; now?: Date }): Promise<IssueOut> {
  const { partyId, actorId, key } = args;
  const now = args.now ?? new Date();
  const P = schema.employerPayments;
  const A = schema.adminAuditLog;
  return withLock(`manual-invoice:${actorId}:${key}`, async (tx): Promise<IssueOut> => {
    const [prior] = await tx.select({ id: A.targetId }).from(A).where(and(eq(A.action, ISSUED), eq(A.adminId, actorId), sql`${A.meta}->>'idempotencyKey' = ${key}`)).limit(1);
    if (prior?.id) {
      const [row] = await tx.select({ id: P.id, invoiceNumber: P.invoiceNumber, amountMinor: P.amountMinor, status: P.status, raw: P.raw }).from(P).where(eq(P.id, prior.id)).limit(1);
      if (row) return { ok: true, id: row.id, invoiceNumber: row.invoiceNumber, totalMinor: row.amountMinor, status: manualInvoiceStatus(row.status), replayed: true, instalmentGroup: text(obj(row.raw).instalmentGroup) || undefined };
    }
    const [employer] = await tx.select().from(schema.employers).where(eq(schema.employers.id, partyId)).limit(1);
    if (!employer) return fail(404, "Unknown company");

    // An instalment plan: the first part opens a group; the later parts must match it, and never add past the total (checked under the group's lock).
    let input = args.input as ManualInvoiceInput;
    let group: string | undefined;
    if (input.type === "instalment") {
      group = args.groupId ?? randomUUID();
      const { partNo, totalMinor, parts: planParts, currency } = input;
      if (args.groupId) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`manual-invoice-group:${group}`}))`);
        const parts = await tx
          .select({ amountMinor: P.amountMinor, currency: P.currency, raw: P.raw })
          .from(P)
          .where(and(eq(P.employerId, partyId), sql`${P.raw}->>'kind' = ${MANUAL_INVOICE_KIND}`, sql`${P.raw}->>'instalmentGroup' = ${group}`, ne(P.status, "void")));
        const plan = obj(obj(parts[0]?.raw).instalment);
        if (!parts.length) return fail(404, "Unknown instalment plan for this company.");
        if (Number(plan.totalMinor) !== totalMinor || Number(plan.parts) !== planParts || parts[0].currency !== currency) return fail(409, "These figures do not match the first part of the plan.");
        if (parts.some((p) => Number(obj(obj(p.raw).instalment).partNo) === partNo)) return fail(409, `Part ${partNo} of this plan is already invoiced.`);
        input = { ...input, invoicedMinor: parts.reduce((sum, p) => sum + p.amountMinor, 0) };
      } else {
        input = { ...input, invoicedMinor: 0 };
      }
    }

    const r = manualInvoiceDraft(input, now);
    if (!r.ok) return fail(400, r.error);
    const d = r.draft;
    const paidAt = d.offline ? noonIst(d.offline.receivedOn) : null;
    const [row] = await tx
      .insert(P)
      .values({
        employerId: partyId,
        gateway: "manual",
        orderId: `manual_${randomUUID()}`,
        amountMinor: d.totalMinor,
        currency: d.currency,
        status: d.offline ? "paid" : "created",
        paidAt,
        raw: {
          kind: MANUAL_INVOICE_KIND,
          invoiceType: d.type,
          lines: d.lines,
          creditMinor: 0,
          dueOn: d.dueOn,
          note: d.note,
          issuedBy: actorId,
          issuedAt: now.toISOString(),
          ...invoiceBuyerPatch(employer),
          // Frozen with the buyer: a later change of the company's state never changes the tax on an invoice that is out.
          gst: frozenGst(d.totalMinor, d.currency, buyerFromEmployer(employer)),
          ...(d.extensionDays ? { extensionDays: d.extensionDays } : {}),
          ...(d.instalment ? { instalment: d.instalment, instalmentGroup: group } : {}),
          ...(d.offline ? { wireReference: d.offline.reference, receivedAt: paidAt!.toISOString(), receivedBy: actorId, offline: true } : {}),
        },
      })
      .returning({ id: P.id });
    const invoiceNumber = await assignInvoiceNumber("employer", row.id, now, tx);
    await recordAdminAudit(
      tx,
      { adminId: actorId, action: ISSUED, targetType: "employer_payments", targetId: row.id, meta: { type: d.type, employerId: partyId, currency: d.currency, totalMinor: d.totalMinor, invoiceNumber, idempotencyKey: key, ...(group ? { instalmentGroup: group } : {}), ...(d.offline ? { reference: d.offline.reference } : {}) } },
      { strict: true },
    );
    return { ok: true, id: row.id, invoiceNumber, totalMinor: d.totalMinor, status: d.offline ? "paid" : "due", replayed: false, ...(group ? { instalmentGroup: group } : {}) };
  });
}

async function issueCollege(args: { input: IssueInput; partyId: string; actorId: string; key: string; now?: Date }): Promise<IssueOut> {
  const { partyId, actorId, key } = args;
  const now = args.now ?? new Date();
  const input = args.input;
  if (input.type !== "college_seats" && input.type !== "college_bonus_setoff") return fail(400, "Choose an invoice type.");
  const seatsProblem = seatBatchProblem(input.seats);
  if (seatsProblem) return fail(400, seatsProblem);
  return withPgTransaction<IssueOut>(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`manual-invoice:${actorId}:${key}`]);
    const prior = await c.query("SELECT b.id, b.invoice_number, b.amount_minor, b.status FROM admin_audit_log a JOIN college_seat_batches b ON b.id = a.target_id WHERE a.action = $1 AND a.admin_id = $2 AND a.meta->>'idempotencyKey' = $3 LIMIT 1", [ISSUED, actorId, key]);
    if (prior.rows[0]) return { ok: true, id: String(prior.rows[0].id), invoiceNumber: (prior.rows[0].invoice_number as string | null) ?? null, totalMinor: Number(prior.rows[0].amount_minor), status: manualInvoiceStatus(String(prior.rows[0].status) === "pending" ? "created" : String(prior.rows[0].status)), replayed: true };
    const col = await c.query("SELECT is_partner FROM colleges WHERE id = $1", [partyId]);
    if (!col.rows[0]) return fail(404, "Unknown college");
    if (!col.rows[0].is_partner) return fail(400, "Only partner colleges can buy seats");

    const unit = input.unitMinor ?? SEAT_PRICE_MINOR;
    let creditMinor = 0;
    if (input.type === "college_bonus_setoff") {
      // The credit is the college's rolled-over bonus, taken under the wallet lock, never more than is left and never the whole invoice, used once (rollover-db.ts).
      const available = await rolloverApplied(c, { collegeId: partyId, orderAmountMinor: input.seats * unit - 1 });
      if (available <= 0) return fail(409, "This college has no rolled-over bonus credit to set off.");
      creditMinor = input.creditMinor ?? available;
      if (creditMinor > available) return fail(409, `That is more than the credit available (${(available / 100).toFixed(2)} rupees).`);
    }
    const r = manualInvoiceDraft({ ...input, ...(input.type === "college_bonus_setoff" ? { creditMinor } : {}) } as ManualInvoiceInput, now);
    if (!r.ok) return fail(400, r.error);
    const d = r.draft;
    // The batch stores the seat price before GST (what the seat flow stores: 80000 for a standard seat); the amount is the GST-inclusive net.
    const ins = await c.query("INSERT INTO college_seat_batches (college_id, seats, unit_price_minor, amount_minor, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id", [partyId, input.seats, Math.round(unit / (1 + GST_RATE)), d.totalMinor, actorId]);
    const batchId = String(ins.rows[0].id);
    await recordRolloverUse(c, { collegeId: partyId, orderId: batchId, amountMinor: creditMinor, adminId: actorId });
    const meta = redactMeta({ type: d.type, collegeId: partyId, seats: input.seats, currency: "INR", totalMinor: d.totalMinor, creditMinor, idempotencyKey: key });
    await c.query("INSERT INTO admin_audit_log (admin_id, action, target_type, target_id, meta) VALUES ($1,$2,$3,$4,$5::jsonb)", [actorId, ISSUED, "college_seat_batches", batchId, JSON.stringify(meta)]);
    return { ok: true, id: batchId, invoiceNumber: null, totalMinor: d.totalMinor, status: "due", replayed: false };
  });
}

export type SettleAction =
  | { kind: "paid"; reference: string; /** The day the money arrived (YYYY-MM-DD, India); today when left out. */ receivedOn?: string; /** A college's way of paying; bank when left out. */ method?: "bank" | "upi" | "cheque" }
  | { kind: "void"; reason: string };
export type SettleOut = { ok: true; invoiceStatus: "paid" | "void"; extendedDays?: number } | { ok: false; status: number; error: string };

/**
 * The only two changes an issued invoice allows. "paid" records the money (and never runs a checkout settlement: nothing is hired,
 * no promo used); a paid Pro invoice extends the company's access in the same transaction, a paid seat invoice raises the college's
 * seat cap through the seat flow. "void" cancels an unpaid one, keeps its number and gives back a set-off's credit.
 */
export async function settleManualInvoice(args: { id: string; action: SettleAction; actorId: string; now?: Date }): Promise<SettleOut> {
  const now = args.now ?? new Date();
  const { id, action, actorId } = args;
  if (action.kind === "paid" && action.receivedOn && (!isRealDay(action.receivedOn) || action.receivedOn > todayIst(now))) return fail(400, "The received date is not a real day, or is in the future.");
  const P = schema.employerPayments;
  const [peek] = await getDb().select({ type: sql<string>`${P.raw}->>'invoiceType'` }).from(P).where(and(eq(P.id, id), sql`${P.raw}->>'kind' = ${MANUAL_INVOICE_KIND}`)).limit(1);
  if (!peek) return settleCollege(args, now);

  // A Pro invoice also writes the subscription override, so the whole change runs under that lock.
  const run = <T>(fn: (tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0]) => Promise<T>) => (peek.type === "pro_subscription" ? withLock(OVERRIDE_LOCK, fn) : getDb().transaction(fn));
  return run(async (tx): Promise<SettleOut> => {
    const [row] = await tx
      .select({ id: P.id, status: P.status, invoiceNumber: P.invoiceNumber, employerId: P.employerId, amountMinor: P.amountMinor, currency: P.currency, createdAt: P.createdAt, raw: P.raw })
      .from(P)
      .where(and(eq(P.id, id), sql`${P.raw}->>'kind' = ${MANUAL_INVOICE_KIND}`))
      .for("update")
      .limit(1);
    if (!row) return fail(404, "Not found");
    // Both changes start from "created" only: a paid invoice is never voided and a void one never paid.
    if (row.status !== "created") return fail(409, `This invoice is already ${row.status}.`);
    const type = text(obj(row.raw).invoiceType);

    if (action.kind === "void") {
      await tx.update(P).set({ status: "void", updatedAt: now, raw: sql`${P.raw} || ${JSON.stringify({ voidedAt: now.toISOString(), voidedBy: actorId, voidReason: action.reason })}::jsonb` }).where(eq(P.id, id));
      await recordAdminAudit(tx, { adminId: actorId, action: "invoice.manual_voided", targetType: "employer_payments", targetId: id, meta: { invoiceNumber: row.invoiceNumber, employerId: row.employerId, type, reason: action.reason, items: [rowSnapshot({ invoiceNumber: row.invoiceNumber, amountMinor: row.amountMinor, currency: row.currency, createdAt: row.createdAt }, ["invoiceNumber"])] } }, { strict: true });
      return { ok: true, invoiceStatus: "void" };
    }

    const days = Number(obj(row.raw).extensionDays);
    let extendedDays: number | undefined;
    if (type === "pro_subscription" && days > 0) {
      const ext = await extendSubscriptionIn(tx, row.employerId, actorId, days, `Pro invoice ${row.invoiceNumber ?? id}: ${days} days`, now);
      if (!ext.ok) return ext;
      extendedDays = days;
    }
    // The money is dated at noon India time, so it lands on that day in IST and in UTC.
    const receivedAt = action.receivedOn ? noonIst(action.receivedOn) : now;
    await tx
      .update(P)
      .set({ status: "paid", paidAt: receivedAt, updatedAt: now, raw: sql`${P.raw} || ${JSON.stringify({ receivedAt: receivedAt.toISOString(), receivedBy: actorId, wireReference: action.reference })}::jsonb` })
      .where(eq(P.id, id));
    await recordAdminAudit(tx, { adminId: actorId, action: "invoice.manual_paid", targetType: "employer_payments", targetId: id, meta: { invoiceNumber: row.invoiceNumber, type, reference: action.reference, receivedAt: receivedAt.toISOString() } }, { strict: true });
    return { ok: true, invoiceStatus: "paid", ...(extendedDays ? { extendedDays } : {}) };
  });
}

async function settleCollege(args: { id: string; action: SettleAction; actorId: string }, now: Date): Promise<SettleOut> {
  const { id, action, actorId } = args;
  const B = schema.collegeSeatBatches;
  const [batch] = await getDb().select({ collegeId: B.collegeId, status: B.status, driveOrderId: B.driveOrderId }).from(B).where(eq(B.id, id)).limit(1);
  // A drive-order batch is paid through the drive order, never as a hand-made invoice.
  if (!batch || batch.driveOrderId) return fail(404, "Not found");
  const gone = async () => {
    const [cur] = await getDb().select({ status: B.status }).from(B).where(eq(B.id, id)).limit(1);
    return fail(409, `This invoice is already ${cur?.status ?? "changed"}.`);
  };
  if (action.kind === "void") {
    const row = await voidSeatBatch(batch.collegeId, id);
    if (!row) return gone();
    await recordAdminAudit(getDb(), { adminId: actorId, action: "invoice.manual_voided", targetType: "college_seat_batches", targetId: id, meta: { collegeId: batch.collegeId, reason: action.reason, items: [rowSnapshot(row, ["seats"])] } }, { strict: true });
    return { ok: true, invoiceStatus: "void" };
  }
  const out = await markSeatBatchPaid({ collegeId: batch.collegeId, batchId: id, method: action.method ?? "bank", referenceId: action.reference, adminId: actorId, paidAt: action.receivedOn ? noonIst(action.receivedOn) : now });
  return out ? { ok: true, invoiceStatus: "paid" } : gone();
}

export type ManualInvoiceFilters = {
  party?: "employer" | "college";
  type?: ManualInvoiceType;
  status?: ManualInvoiceStatus;
  /** One company's or college's id. */
  partyId?: string;
  /** Invoice number or party name, part of it. */
  search?: string;
  /** Issued in [from, to). */
  from?: Date;
  to?: Date;
  /** Newest first; 200 by default, 500 at most. */
  limit?: number;
};

export type ManualInvoiceListRow = {
  id: string;
  party: { kind: "employer" | "college"; id: string; name: string };
  type: ManualInvoiceType;
  status: ManualInvoiceStatus;
  invoiceNumber: string | null;
  currency: string;
  /** What the buyer pays (GST included, after any credit). */
  amountMinor: number;
  creditMinor: number;
  gst: Pick<GstSplit, "mode" | "baseMinor" | "cgstMinor" | "sgstMinor" | "igstMinor">;
  dueOn: string | null;
  issuedAt: Date | null;
  paidAt: Date | null;
  reference: string | null;
  note: string;
  /** What counts as revenue: the amount once paid (a payroll invoice less its pass-through), nothing while due or void. */
  revenueMinor: number;
  extensionDays?: number;
  seats?: number;
  instalment?: { groupId: string; partNo: number; parts: number; totalMinor: number };
};

const text = (v: unknown) => (typeof v === "string" ? v : "");
const gstView = (s: GstSplit) => ({ mode: s.mode, baseMinor: s.baseMinor, cgstMinor: s.cgstMinor, sgstMinor: s.sgstMinor, igstMinor: s.igstMinor });
const STATUS_ROW = { due: "created", paid: "paid", void: "void" } as const;
const STATUS_BATCH = { due: "pending", paid: "paid", void: "void" } as const;

/** Every hand-made invoice, newest first: employers' (payroll included) and colleges' seat invoices. The UI's list. */
export async function listManualInvoices(f: ManualInvoiceFilters = {}): Promise<ManualInvoiceListRow[]> {
  const limit = Math.min(Math.max(Math.trunc(f.limit ?? 200), 1), 500);
  const like = f.search?.trim() ? `%${f.search.trim().replace(/[\\%_]/g, "\\$&")}%` : null;
  const db = getDb();
  const rows: ManualInvoiceListRow[] = [];

  // A college invoice has no `type` of its own: it is a set-off when a rollover credit was used on it.
  if (f.party !== "employer" && (!f.type || manualInvoicePartyOf(f.type) === "college")) {
    const B = schema.collegeSeatBatches;
    const C = schema.colleges;
    const where: SQL[] = [sql`${B.driveOrderId} IS NULL`];
    if (f.status) where.push(eq(B.status, STATUS_BATCH[f.status]));
    if (f.partyId) where.push(eq(B.collegeId, f.partyId));
    if (f.from) where.push(gte(B.createdAt, f.from));
    if (f.to) where.push(lt(B.createdAt, f.to));
    if (like) where.push(sql`(${C.name} ILIKE ${like} OR coalesce(${B.invoiceNumber}, '') ILIKE ${like})`);
    const batches = await db
      .select({ b: B, name: C.name, gstin: C.gstin, state: C.state })
      .from(B)
      .innerJoin(C, eq(C.id, B.collegeId))
      .where(and(...where))
      .orderBy(desc(B.createdAt))
      .limit(limit);
    const uses = batches.length ? await db.select({ orderId: schema.collegeRolloverUses.orderId, amountMinor: schema.collegeRolloverUses.amountMinor }).from(schema.collegeRolloverUses).where(inArray(schema.collegeRolloverUses.orderId, batches.map((x) => x.b.id))) : [];
    const credit = new Map(uses.map((u) => [u.orderId, u.amountMinor]));
    for (const { b, name, gstin, state } of batches) {
      const creditMinor = credit.get(b.id) ?? 0;
      const type: ManualInvoiceType = creditMinor > 0 ? "college_bonus_setoff" : "college_seats";
      if (f.type && f.type !== type) continue;
      rows.push({
        id: b.id,
        party: { kind: "college", id: b.collegeId, name },
        type,
        status: manualInvoiceStatus(b.status === "pending" ? "created" : b.status),
        invoiceNumber: b.invoiceNumber,
        currency: "INR",
        amountMinor: b.amountMinor,
        creditMinor,
        gst: gstView(gstOf(b.amountMinor, "INR", { gstin, state, country: "India" })),
        dueOn: null,
        issuedAt: b.createdAt,
        paidAt: b.paidAt,
        reference: b.referenceId,
        note: "",
        revenueMinor: b.status === "paid" ? b.amountMinor : 0,
        seats: b.seats,
      });
    }
  }

  if (f.party !== "college" && (!f.type || manualInvoicePartyOf(f.type) === "employer")) {
    const P = schema.employerPayments;
    const E = schema.employers;
    const where: SQL[] = [sql`${P.raw}->>'kind' = ${MANUAL_INVOICE_KIND}`];
    if (f.status) where.push(eq(P.status, STATUS_ROW[f.status]));
    if (f.type) where.push(sql`${P.raw}->>'invoiceType' = ${f.type}`);
    if (f.partyId) where.push(eq(P.employerId, f.partyId));
    if (f.from) where.push(gte(P.createdAt, f.from));
    if (f.to) where.push(lt(P.createdAt, f.to));
    if (like) where.push(sql`(${E.companyName} ILIKE ${like} OR coalesce(${P.invoiceNumber}, '') ILIKE ${like})`);
    const found = await db.select({ p: P, name: E.companyName }).from(P).leftJoin(E, eq(E.id, P.employerId)).where(and(...where)).orderBy(desc(P.createdAt)).limit(limit);
    for (const { p, name } of found) {
      const raw = obj(p.raw);
      const type = (MANUAL_INVOICE_TYPES as readonly string[]).includes(text(raw.invoiceType)) ? (text(raw.invoiceType) as ManualInvoiceType) : "payroll";
      const plan = obj(raw.instalment);
      const g = obj(raw.gst);
      rows.push({
        id: p.id,
        party: { kind: "employer", id: p.employerId, name: name ?? "Unknown company" },
        type,
        status: manualInvoiceStatus(p.status),
        invoiceNumber: p.invoiceNumber,
        currency: p.currency,
        amountMinor: p.amountMinor,
        creditMinor: Number(raw.creditMinor) || 0,
        // The tax frozen at issue; invoices from before it (payroll) are USD exports, so the same function gives the same answer.
        gst: typeof g.mode === "string" ? (g as unknown as GstSplit) : gstView(gstOf(p.amountMinor, p.currency, invoiceBuyerOf(p.raw, null))),
        dueOn: text(raw.dueOn) || null,
        issuedAt: text(raw.issuedAt) ? new Date(text(raw.issuedAt)) : p.createdAt,
        paidAt: p.paidAt,
        reference: text(raw.wireReference) || null,
        note: text(raw.note),
        revenueMinor: p.status === "paid" ? revenueMinorOf({ amountMinor: p.amountMinor, raw: p.raw }) : 0,
        ...(Number(raw.extensionDays) > 0 ? { extensionDays: Number(raw.extensionDays) } : {}),
        ...(plan.partNo ? { instalment: { groupId: text(raw.instalmentGroup), partNo: Number(plan.partNo), parts: Number(plan.parts), totalMinor: Number(plan.totalMinor) } } : {}),
      });
    }
  }

  return rows.sort((a, b) => (b.issuedAt?.getTime() ?? 0) - (a.issuedAt?.getTime() ?? 0)).slice(0, limit);
}

/** Billing › Employers › Payroll invoices (no GST): printed with the payroll layout, in the payroll's currency. */
async function payrollEngagementInvoiceInput(
  p: typeof schema.employerPayments.$inferSelect,
  employer: typeof schema.employers.$inferSelect | undefined,
  seller: ReturnType<typeof getInvoiceSeller>,
): Promise<PayrollInvoiceInput> {
  const r = obj(p.raw);
  const period = obj(r.period);
  const [candidate] = await getDb()
    .select({ first: schema.users.firstName, last: schema.users.lastName })
    .from(schema.payrolls)
    .innerJoin(schema.users, eq(schema.users.id, schema.payrolls.candidateId))
    .where(eq(schema.payrolls.id, text(r.payrollId)))
    .limit(1);
  const buyer = invoiceBuyerOf(p.raw, employer);
  const issued = text(r.issuedAt) ? new Date(text(r.issuedAt)) : null;
  return {
    invoiceNo: p.invoiceNumber ?? "",
    issuedOn: issued && !Number.isNaN(issued.getTime()) ? issued : (p.createdAt ?? new Date(0)),
    dueOn: text(r.dueOn),
    period: { start: text(period.start), end: text(period.end) },
    status: manualInvoiceStatus(p.status),
    paidOn: p.paidAt,
    wireReference: text(r.wireReference) || null,
    currency: p.currency === "USD" ? "USD" : "INR",
    lines: (Array.isArray(r.lines) ? r.lines : []).map((l) => {
      const line = obj(l);
      return { label: text(line.label) || text(line.description), detail: text(line.detail) || null, amountMinor: Number(line.amountMinor) || 0 };
    }),
    note: text(r.note) || null,
    intern: { name: candidate ? `${candidate.first} ${candidate.last}`.trim() : "Candidate", role: "full-time hire" },
    seller,
    buyer: { name: buyer.name, email: buyer.email, city: buyer.city, state: buyer.state, country: buyer.country },
  };
}

/** The printable invoice of one hand-made invoice (HTML for print or PDF), or null when it is unknown, a payroll invoice (it has its own viewer) or has no number yet. */
export async function loadManualInvoiceHtml(id: string): Promise<{ html: string; fileName: string } | null> {
  const db = getDb();
  const P = schema.employerPayments;
  const seller = getInvoiceSeller();
  const [p] = await db.select().from(P).where(and(eq(P.id, id), sql`${P.raw}->>'kind' = ${MANUAL_INVOICE_KIND}`)).limit(1);
  if (p) {
    if (text(obj(p.raw).invoiceType) === "payroll") return null;
    const [employer] = await db.select().from(schema.employers).where(eq(schema.employers.id, p.employerId)).limit(1);
    if (text(obj(p.raw).invoiceType) === "payroll_engagement") {
      if (!p.invoiceNumber) return null;
      const html = payrollInvoiceHtml(await payrollEngagementInvoiceInput(p, employer, seller));
      return { html, fileName: `invoice-${p.invoiceNumber}.html` };
    }
    const view = manualInvoiceView(p, { seller, liveBuyer: employer });
    return view ? { html: manualInvoiceHtml(view), fileName: `invoice-${view.invoiceNo}.html` } : null;
  }
  const B = schema.collegeSeatBatches;
  const [b] = await db.select().from(B).where(and(eq(B.id, id), sql`${B.driveOrderId} IS NULL`)).limit(1);
  if (!b || !b.invoiceNumber) return null;
  const [college] = await db.select({ name: schema.colleges.name, gstin: schema.colleges.gstin, city: schema.colleges.city, state: schema.colleges.state }).from(schema.colleges).where(eq(schema.colleges.id, b.collegeId)).limit(1);
  if (!college) return null;
  const [use] = await db.select({ amountMinor: schema.collegeRolloverUses.amountMinor }).from(schema.collegeRolloverUses).where(eq(schema.collegeRolloverUses.orderId, b.id)).limit(1);
  // The seat invoice builder the college's own page uses; a set-off adds its credit line.
  const html = taxInvoiceHtml(seatInvoiceInput(b, college, seller, use ? [{ label: "Bonus credit set off", minor: use.amountMinor }] : undefined));
  return { html, fileName: `invoice-${b.invoiceNumber}.html` };
}
