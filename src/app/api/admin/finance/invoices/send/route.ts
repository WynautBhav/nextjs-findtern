import { NextResponse } from "next/server";
import { z } from "zod";

import { recordAdminAudit } from "@/lib/admin/audit";
import { loadBillingInvoices } from "@/lib/admin/finance/billing-invoices-load";
import { loadFinanceDocument } from "@/lib/admin/finance/documents-load";
import { allows } from "@/lib/admin/permissions";
import { getDb } from "@/lib/db";
import { emails } from "@/lib/emails";
import { formatMoney } from "@/lib/format";
import { requireMutation } from "@/lib/guards-mutation";
import { renderMail } from "@/lib/mail-templates/send";
import { sendSmtpMail } from "@/lib/mailer";
import { limiters } from "@/lib/security/rate-limit";

export const runtime = "nodejs";

const bodySchema = z.object({
  kind: z.enum(["invoice", "manual"]),
  id: z.string().regex(/^[\w.-]{1,64}$/),
  party: z.enum(["employer", "candidate", "college"]),
});

/**
 * Invoices & billing › Send invoice (owner notebook, 5 Dec 2026): the invoice, attached as the same document the customer
 * holds, mailed to its "invoice to" address on record. The browser names only the document; the address, number and
 * amount are looked up here, so the button can't mail an invoice anywhere else. One send per invoice per 10 minutes.
 */
export async function POST(req: Request) {
  const g = await requireMutation({ req, roles: ["admin"] });
  if (!g.ok) return g.response;
  if (!allows(g.session.permissions, ["transactions:write"])) return NextResponse.json({ error: "Sending invoices needs the Accounts permission (transactions:write)." }, { status: 403 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Unknown invoice." }, { status: 400 });
  const { kind, id, party } = parsed.data;

  const row = (await loadBillingInvoices()).find((r) => r.doc.kind === kind && r.doc.id === id && r.doc.party === party);
  if (!row) return NextResponse.json({ error: "Unknown invoice." }, { status: 404 });
  if (!row.toEmail) return NextResponse.json({ error: `${row.to} has no email address on file.` }, { status: 409 });
  const doc = await loadFinanceDocument(kind, id, party);
  if (!doc) return NextResponse.json({ error: "The invoice document could not be built." }, { status: 409 });
  const limitKey = `invoice-send:${kind}:${id}`;
  if (!limiters.reminder.take(limitKey)) return NextResponse.json({ error: "This invoice was just sent. Try again in a few minutes." }, { status: 429 });

  try {
    const mail = await renderMail(emails.invoiceSent({ name: row.party === "college" ? row.to : row.to.split(" ")[0] ?? "", invoiceNumber: row.number, amount: formatMoney(row.totalMinor, row.currency, { zeroLabel: false, decimals: 2 }) }));
    const sent = await sendSmtpMail({ to: row.toEmail, ...mail, attachments: [{ filename: doc.fileName.replace(/\.pdf$/i, ".html"), content: doc.html, contentType: "text/html; charset=utf-8" }] });
    if (!sent.ok) throw new Error(sent.error);
    await recordAdminAudit(getDb(), { adminId: g.session.uid, action: "invoice.sent", targetType: "invoice", targetId: id, meta: { kind, party, number: row.number, to: row.toEmail } });
    return NextResponse.json({ ok: true, to: row.toEmail, logged: sent.mode === "log" });
  } catch (error) {
    console.error("[finance/invoices/send] failed", kind, id, error);
    limiters.reminder.reset(limitKey);
    return NextResponse.json({ error: "The email could not be sent. Try again." }, { status: 502 });
  }
}
