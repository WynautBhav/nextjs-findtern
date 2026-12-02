import { formatMoney } from "./format.ts";

/**
 * The stipend payment advice an intern downloads for a paid payout, and the admin previews unchanged (one renderer).
 * It is a record of a transfer, not a GST tax invoice: Findtern pays the stipend on the employer's behalf and issues no
 * invoice for it. Client-safe (no env, no DB) and free of staff notes: only fields the intern already sees go in.
 */
export type PayoutReceiptInput = {
  id: string;
  internName: string;
  amountMinor: number;
  currency: string | null;
  paidAt: Date;
  referenceId: string | null;
  paymentId?: string | null;
  /** "Stipend", "Completion bonus" or "Payroll salary". */
  label: string;
  sellerName: string;
};

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
const date = (d: Date) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }).format(d);

/** Receipt number: derived from the payout id, so it is the same on the intern's page and the admin's preview. */
export const payoutReceiptNumber = (id: string) => `PAY-${id.replace(/[^a-z0-9]/gi, "").slice(-8).toUpperCase()}`;

export function payoutReceiptHtml(r: PayoutReceiptInput): string {
  const amount = formatMoney(r.amountMinor, r.currency === "USD" ? "USD" : "INR", { zeroLabel: false });
  const row = (k: string, v: string) => `<div class="row"><span>${esc(k)}</span><span>${esc(v)}</span></div>`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(payoutReceiptNumber(r.id))}</title>
  <style>
    @page { size: A4; margin: 0; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; background: #fff; line-height: 1.5; }
    .band { background: #07513c; color: #fff; padding: 36px 28px 40px; display: flex; justify-content: space-between; align-items: center; gap: 24px; }
    .logo { height: 40px; width: auto; filter: brightness(0) invert(1); }
    .word { font-size: 30px; font-weight: 800; letter-spacing: -0.5px; }
    .body { padding: 32px 28px; }
    .k { font-size: 13px; font-weight: 600; color: #475569; }
    .v { font-size: 15px; margin: 4px 0 20px; overflow-wrap: anywhere; }
    .total { font-size: 32px; font-weight: 800; margin: 4px 0 24px; }
    .row { display: flex; justify-content: space-between; gap: 24px; padding: 12px 16px; font-size: 14px; }
    .row:nth-child(even) { background: #f8fafc; }
    .row span:last-child { font-weight: 600; text-align: right; overflow-wrap: anywhere; }
    .note { font-size: 12px; color: #475569; margin: 20px 16px 0; }
    @media screen and (max-width: 600px) { .band { padding: 24px 16px; } .body { padding: 24px 16px; } }
  </style>
</head>
<body>
  <div class="band"><img class="logo" src="/logo.png" alt="Findtern" /><div class="word">PAYMENT ADVICE</div></div>
  <div class="body">
    <div class="k">Paid to</div><div class="v">${esc(r.internName)}</div>
    <div class="k">${esc(r.label)} paid</div><div class="total">${esc(amount)}</div>
    ${row("Advice no.", payoutReceiptNumber(r.id))}
    ${row("Payment date", date(r.paidAt))}
    ${row("Bank reference", r.referenceId || "-")}
    ${r.paymentId ? row("Payment ID", r.paymentId) : ""}
    ${row("Paid by", r.sellerName)}
    <p class="note">This is a record of a transfer to your bank account. It is not a tax invoice.</p>
  </div>
</body>
</html>`;
}

/**
 * The advice for one paid payout, with its file name: the intern's Earnings page and the admin row (Billing, Payouts,
 * Transactions) both build it here, from the payout row, so the two copies are one document.
 */
export function payoutReceiptOf(
  p: { id: string; amountMinor: number | null; currency: string | null; paidAt: Date | null; createdAt: Date | null; referenceId: string | null; kind?: string | null; raw?: unknown },
  internName: string,
  sellerName: string,
): { html: string; fileName: string; number: string } {
  const paymentId = (p.raw as { paymentId?: unknown } | null | undefined)?.paymentId;
  const number = payoutReceiptNumber(p.id);
  return {
    html: payoutReceiptHtml({
      id: p.id,
      internName: internName.trim() || "Candidate",
      amountMinor: p.amountMinor ?? 0,
      currency: p.currency,
      paidAt: p.paidAt ?? p.createdAt ?? new Date(),
      referenceId: p.referenceId,
      paymentId: typeof paymentId === "string" ? paymentId : null,
      label: p.kind === "completion_bonus" ? "Completion bonus" : p.kind === "payroll" ? "Payroll salary" : "Stipend",
      sellerName,
    }),
    fileName: `${number}.pdf`,
    number,
  };
}
