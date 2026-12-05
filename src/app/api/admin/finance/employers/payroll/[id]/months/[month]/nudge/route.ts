import { and, eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { recordAdminAudit } from "@/lib/admin/audit";
import { allows } from "@/lib/admin/permissions";
import { daysOverdue, monthLabel, nudgeWaitMinutes } from "@/lib/admin/payroll/invoice";
import { isMonthParam } from "@/lib/admin/payroll/month-input";
import { getDb, schema } from "@/lib/db";
import { emails } from "@/lib/emails";
import { formatMoney } from "@/lib/format";
import { requireMutation } from "@/lib/guards-mutation";
import { sendSmtpMail } from "@/lib/mailer";
import { todayIst } from "@/lib/offer";
import { renderMail } from "@/lib/mail-templates/send";

type Params = { params: Promise<{ id: string; month: string }> };

/**
 * Payment reminder for a month's unpaid invoice. The invoice, amount and due date are read from the stored invoice, never
 * from the request. At most one reminder per 10 minutes (the invoice itself counts as the first follow-up), held in
 * payroll_months.last_follow_up_at so it works across servers. The mail goes through the mailer (MAIL_MODE=log writes to logs/mail).
 */
export async function POST(req: Request, { params }: Params) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  if (!allows(guard.session.permissions, ["transactions:write"])) {
    return NextResponse.json({ error: "Sending a reminder needs the Accounts permission (transactions:write)" }, { status: 403 });
  }
  const { id, month } = await params;
  if (!isMonthParam(month) || id.length < 1 || id.length > 64) return NextResponse.json({ error: "Unknown payroll month" }, { status: 400 });

  const R = schema.payrolls;
  const M = schema.payrollMonths;
  const P = schema.employerPayments;
  const now = new Date();

  // Claim the reminder slot first (row lock + stamp in one transaction) so two quick clicks send one mail.
  const claimed = await getDb().transaction(async (tx) => {
    const [payroll] = await tx.select().from(R).where(eq(R.id, id)).for("update").limit(1);
    if (!payroll) return { error: "Payroll not found", status: 404 } as const;
    if (payroll.status !== "active") return { error: "Past payroll is read-only", status: 409 } as const;
    const [m] = await tx.select().from(M).where(and(eq(M.payrollId, id), eq(M.month, month))).for("update").limit(1);
    if (!m?.invoicePaymentId) return { error: "There is no invoice for this month yet.", status: 409 } as const;
    // The payment must be this company's manual invoice for this payroll (never an id taken from the client).
    const [inv] = await tx
      .select({ id: P.id, status: P.status, number: P.invoiceNumber, amountMinor: P.amountMinor, currency: P.currency, raw: P.raw })
      .from(P)
      .where(and(eq(P.id, m.invoicePaymentId), eq(P.employerId, payroll.employerId), sql`${P.raw}->>'payrollId' = ${id}`))
      .limit(1);
    if (!inv) return { error: "There is no invoice for this month yet.", status: 409 } as const;
    if (inv.status === "paid") return { error: "This invoice is already paid.", status: 409 } as const;
    if (inv.status === "void") return { error: "This invoice was voided.", status: 409 } as const;
    const wait = nudgeWaitMinutes(m.lastFollowUpAt, now);
    if (wait > 0) return { error: `A reminder was just sent. Try again in ${wait} ${wait === 1 ? "minute" : "minutes"}.`, status: 429 } as const;

    const [employer] = await tx.select({ name: schema.employers.companyName, email: schema.employers.companyEmail }).from(schema.employers).where(eq(schema.employers.id, payroll.employerId)).limit(1);
    const dueOn = typeof (inv.raw as { dueOn?: unknown } | null)?.dueOn === "string" ? (inv.raw as { dueOn: string }).dueOn : "";
    const nudgeCount = m.nudgeCount + 1;
    await tx.update(M).set({ lastFollowUpAt: now, nudgeCount, updatedAt: now }).where(eq(M.id, m.id));
    await recordAdminAudit(
      tx,
      {
        adminId: guard.session.uid,
        action: "payroll.invoice_nudged",
        targetType: "employer_payments",
        targetId: inv.id,
        meta: { payrollId: id, employerId: payroll.employerId, month, invoiceNumber: inv.number, nudgeCount },
      },
      { strict: true },
    );
    return { inv, dueOn, employer, previous: { lastFollowUpAt: m.lastFollowUpAt, nudgeCount: m.nudgeCount }, mId: m.id, nudgeCount } as const;
  });
  if ("error" in claimed) return NextResponse.json({ error: claimed.error }, { status: claimed.status });

  const { inv, dueOn, employer } = claimed;
  let error: string | null = null;
  try {
    if (!employer?.email) error = "The company has no email address on file.";
    else {
      const mail = await renderMail(
        emails.payrollInvoiceReminder({
          employerName: employer.name ?? "",
          invoiceNumber: inv.number ?? "",
          month: monthLabel(month),
          amount: formatMoney(inv.amountMinor, inv.currency, { zeroLabel: false, decimals: 2 }),
          dueOn,
          daysOverdue: dueOn ? daysOverdue(dueOn, todayIst(now)) : 0,
        }),
      );
      const sent = await sendSmtpMail({ to: employer.email, ...mail });
      if (!sent.ok) error = sent.error;
    }
  } catch (err) {
    console.error("[admin/payroll] reminder email failed", inv.id, err);
    error = "The email could not be sent.";
  }
  if (error) {
    // Not sent: give the slot back so the admin can try again at once.
    await getDb()
      .update(M)
      .set({ lastFollowUpAt: claimed.previous.lastFollowUpAt, nudgeCount: claimed.previous.nudgeCount, updatedAt: new Date() })
      .where(eq(M.id, claimed.mId))
      .catch((e) => console.error("[admin/payroll] could not restore the reminder slot", e));
    return NextResponse.json({ error }, { status: 502 });
  }
  return NextResponse.json({ ok: true, nudgeCount: claimed.nudgeCount });
}
