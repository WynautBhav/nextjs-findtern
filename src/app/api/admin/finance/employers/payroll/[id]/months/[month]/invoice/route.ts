import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { documentAccess } from "@/lib/admin/finance/documents";
import { recordAdminAudit } from "@/lib/admin/audit";
import { allows } from "@/lib/admin/permissions";
import { PAYROLL_CURRENCIES, type PayrollInvoicePreview } from "@/lib/admin/payroll/contract";
import { invoiceLines, monthLabel, monthPeriod } from "@/lib/admin/payroll/invoice";
import { checkMonthWindow, isMonthParam } from "@/lib/admin/payroll/month-input";
import { dueDate, monthlyBreakdown } from "@/lib/admin/payroll/schedule";
import { getSession } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { emails } from "@/lib/emails";
import { formatMoney } from "@/lib/format";
import { requireMutation } from "@/lib/guards-mutation";
import { buyerFromEmployer, invoiceBuyerPatch } from "@/lib/invoice-buyer";
import { assignInvoiceNumber } from "@/lib/invoice-number";
import { getInvoiceSeller } from "@/lib/invoice-seller";
import { DEFAULT_SAC, frozenGst } from "@/lib/manual-invoice";
import { loadManualInvoiceHtml } from "@/lib/manual-invoice-db";
import { sendSmtpMail } from "@/lib/mailer";
import { todayIst } from "@/lib/offer";
import { MANUAL_INVOICE_KIND } from "@/lib/payroll-invoice";
import { renderMail } from "@/lib/mail-templates/send";

/** employer_payments.amount_minor is a 32-bit integer. */
const INT32_MAX = 2_147_483_647;

type Params = { params: Promise<{ id: string; month: string }> };
type Payroll = typeof schema.payrolls.$inferSelect;

/** The month of an active payroll must lie between its start month and the current month. Null = fine, else the refusal. */
function monthProblem(payroll: Payroll, month: string, today: string): { error: string; status: number } | null {
  if (payroll.status !== "active") return { error: "Past payroll is read-only", status: 409 };
  const problem = checkMonthWindow(payroll.startDate, month, today);
  return problem ? { error: problem, status: 400 } : null;
}

/**
 * Preview of the month's invoice for the Invoice modal: nothing is saved. Admin with the money-read permission
 * (the `/api/admin/finance` rule). Employer and candidate are read from the payroll row, never from the request.
 */
export async function GET(req: Request, { params }: Params) {
  const session = await getSession();
  if (session?.role !== "admin") return NextResponse.json({ error: session ? "Your role doesn't allow this" : "Unauthenticated" }, { status: session ? 403 : 401 });
  const refused = documentAccess(session, new URL(req.url).pathname);
  if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });
  const { id, month } = await params;
  if (!isMonthParam(month) || id.length < 1 || id.length > 64) return NextResponse.json({ error: "Unknown payroll month" }, { status: 400 });

  const db = getDb();
  const [row] = await db
    .select({
      payroll: schema.payrolls,
      employer: schema.employers,
      first: schema.users.firstName,
      last: schema.users.lastName,
      candidateEmail: schema.users.email,
    })
    .from(schema.payrolls)
    .innerJoin(schema.employers, eq(schema.employers.id, schema.payrolls.employerId))
    .leftJoin(schema.users, eq(schema.users.id, schema.payrolls.candidateId))
    .where(eq(schema.payrolls.id, id))
    .limit(1);
  if (!row) return NextResponse.json({ error: "Payroll not found" }, { status: 404 });
  const today = todayIst();
  const problem = monthProblem(row.payroll, month, today);
  if (problem) return NextResponse.json({ error: problem.error }, { status: problem.status });

  const p = row.payroll;
  const breakdown = monthlyBreakdown(p.annualCtcMinor, p.feeBps);
  const e = row.employer;
  const buyer = buyerFromEmployer(e);
  const preview: PayrollInvoicePreview = {
    sellerName: getInvoiceSeller().name,
    employer: {
      companyName: e.companyName ?? "Customer",
      email: e.companyEmail ?? "",
      address: [buyer.city, buyer.state, buyer.country, buyer.pincode].filter(Boolean).join(", ") || null,
      gstin: e.gstNumber ?? null,
    },
    candidate: { name: `${row.first ?? ""} ${row.last ?? ""}`.trim() || "Candidate", email: row.candidateEmail ?? "" },
    currency: p.currency as PayrollInvoicePreview["currency"],
    month,
    period: monthPeriod(month),
    lines: invoiceLines(breakdown, p.feeBps, month),
    breakdown,
    annualCtcMinor: p.annualCtcMinor,
    feeBps: p.feeBps,
    issueOn: today,
    dueOn: dueDate(month, p.employerTransferDay),
  };
  return NextResponse.json(preview, { headers: { "cache-control": "private, no-store" } });
}

/**
 * Issue the month's invoice and email it to the company. The invoice is the existing manual-invoice row
 * (`employer_payments`, raw.kind manual_invoice, gateway manual, numbered at issue); it carries `payrollId`, not `proposalId`,
 * so the one-per-placement-per-month unique index (drizzle/0049, keyed on raw->>'proposalId') never sees it (NULLs are distinct):
 * the one-invoice-per-month rule is held here instead, under the payroll row lock. The email is sent after the commit; if it
 * fails the invoice stays and `emailed` is false.
 */
export async function POST(req: Request, { params }: Params) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  if (!allows(guard.session.permissions, ["transactions:write"])) {
    return NextResponse.json({ error: "Issuing an invoice needs the Accounts permission (transactions:write)" }, { status: 403 });
  }
  const { id, month } = await params;
  if (!isMonthParam(month) || id.length < 1 || id.length > 64) return NextResponse.json({ error: "Unknown payroll month" }, { status: 400 });

  const R = schema.payrolls;
  const M = schema.payrollMonths;
  const P = schema.employerPayments;
  const now = new Date();
  const today = todayIst(now);

  const issued = await getDb().transaction(async (tx) => {
    // Locking the payroll serialises two admins issuing the same month.
    const [payroll] = await tx.select().from(R).where(eq(R.id, id)).for("update").limit(1);
    if (!payroll) return { error: "Payroll not found", status: 404 } as const;
    const problem = monthProblem(payroll, month, today);
    if (problem) return problem;
    if (!(PAYROLL_CURRENCIES as readonly string[]).includes(payroll.currency)) return { error: "Unknown payroll currency", status: 409 } as const;

    const [existing] = await tx
      .select({ paymentId: P.id, status: P.status })
      .from(M)
      .innerJoin(P, eq(P.id, M.invoicePaymentId))
      .where(and(eq(M.payrollId, id), eq(M.month, month)))
      .limit(1);
    if (existing && existing.status !== "void") return { error: "This month already has an invoice. Void it first to issue another.", status: 409 } as const;

    const [employer] = await tx.select().from(schema.employers).where(eq(schema.employers.id, payroll.employerId)).limit(1);
    if (!employer) return { error: "The company of this payroll no longer exists", status: 409 } as const;

    const breakdown = monthlyBreakdown(payroll.annualCtcMinor, payroll.feeBps);
    if (breakdown.totalMinor > INT32_MAX) return { error: "This month's total is too large for one invoice.", status: 400 } as const;
    const lines = invoiceLines(breakdown, payroll.feeBps, month);
    const period = monthPeriod(month);
    const dueOn = dueDate(month, payroll.employerTransferDay);
    const [row] = await tx
      .insert(P)
      .values({
        employerId: payroll.employerId,
        gateway: "manual",
        orderId: `manual_${randomUUID()}`,
        amountMinor: breakdown.totalMinor,
        currency: payroll.currency,
        status: "created",
        raw: {
          kind: MANUAL_INVOICE_KIND,
          invoiceType: "payroll_engagement",
          payrollId: id,
          month,
          period,
          lines: lines.map((l) => ({ ...l, description: l.label, sac: DEFAULT_SAC, quantity: 1, unitMinor: l.amountMinor })),
          creditMinor: 0,
          dueOn,
          note: "",
          // The salary is passed on to the candidate: collected, but not Findtern's revenue (revenue.ts passThroughMinorOf).
          passThroughMinor: breakdown.salaryMinor,
          issuedBy: guard.session.uid,
          issuedAt: now.toISOString(),
          ...invoiceBuyerPatch(employer),
          // No GST on payroll (owner, 4 Dec 2026: these are clients hiring full-time). The place of supply is kept, the tax is zero,
          // so finance reports that read the frozen split show no GST for these rows.
          gst: { ...frozenGst(breakdown.totalMinor, payroll.currency, buyerFromEmployer(employer)), baseMinor: breakdown.totalMinor, cgstMinor: 0, sgstMinor: 0, igstMinor: 0, totalMinor: breakdown.totalMinor },
        },
      })
      .returning({ id: P.id });
    const number = await assignInvoiceNumber("employer", row.id, now, tx);
    await tx
      .insert(M)
      .values({ payrollId: id, month, invoicePaymentId: row.id, invoiceSentAt: now, lastFollowUpAt: now })
      .onConflictDoUpdate({ target: [M.payrollId, M.month], set: { invoicePaymentId: row.id, invoiceSentAt: now, lastFollowUpAt: now, nudgeCount: 0, updatedAt: now } });
    await recordAdminAudit(
      tx,
      {
        adminId: guard.session.uid,
        action: "payroll.invoice_issued",
        targetType: "employer_payments",
        targetId: row.id,
        meta: { payrollId: id, employerId: payroll.employerId, month, currency: payroll.currency, totalMinor: breakdown.totalMinor, invoiceNumber: number },
      },
      { strict: true },
    );
    return { paymentId: row.id, number, totalMinor: breakdown.totalMinor, currency: payroll.currency, dueOn, employerName: employer.companyName ?? "", to: employer.companyEmail ?? "" } as const;
  });
  if ("error" in issued) return NextResponse.json({ error: issued.error }, { status: issued.status });

  // After the commit: a mail failure never undoes the invoice. Everything goes through the mailer (MAIL_MODE=log writes to logs/mail).
  let error: string | null = null;
  try {
    const doc = await loadManualInvoiceHtml(issued.paymentId);
    if (!issued.to) error = "The company has no email address on file.";
    else if (!doc) error = "The invoice document could not be built.";
    else {
      const mail = await renderMail(
        emails.payrollInvoiceIssued({
          employerName: issued.employerName,
          invoiceNumber: issued.number ?? "",
          month: monthLabel(month),
          amount: formatMoney(issued.totalMinor, issued.currency, { zeroLabel: false, decimals: 2 }),
          dueOn: issued.dueOn,
        }),
      );
      const sent = await sendSmtpMail({ to: issued.to, ...mail, attachments: [{ filename: doc.fileName, content: doc.html, contentType: "text/html; charset=utf-8" }] });
      if (!sent.ok) error = sent.error;
    }
  } catch (err) {
    console.error("[admin/payroll] invoice email failed", issued.paymentId, err);
    error = "The email could not be sent.";
  }
  if (error) {
    // Not sent: do not leave "sent" on the month, and free the reminder (which then acts as "resend") from the 10-minute wait.
    await getDb()
      .update(schema.payrollMonths)
      .set({ invoiceSentAt: null, lastFollowUpAt: null, updatedAt: new Date() })
      .where(and(eq(schema.payrollMonths.payrollId, id), eq(schema.payrollMonths.month, month)))
      .catch((err) => console.error("[admin/payroll] could not clear invoice_sent_at", err));
  }
  return NextResponse.json(
    { paymentId: issued.paymentId, number: issued.number, emailed: !error, ...(error ? { error } : {}) },
    { status: 201 },
  );
}
