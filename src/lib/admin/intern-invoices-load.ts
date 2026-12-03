import { desc, eq, sql } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import type { AdminInvoiceRow } from "@/lib/admin/invoice-rows";
import { discountLabel, paymentPromo } from "@/lib/admin/payment-promo";
import { loadPromoTerms } from "@/lib/admin/payment-audit-load";
import { internInvoiceRow } from "@/lib/intern-invoice";
import { legacyFeeFlagSql } from "@/lib/fee-paid-sql";

export async function loadInternInvoices(): Promise<AdminInvoiceRow[]> {
  const db = getDb();

  const rawInvoices = await db
    .select({
      id: schema.internPayments.id,
      invoiceNumber: schema.internPayments.invoiceNumber,
      internId: schema.internPayments.internId,
      orderId: schema.internPayments.orderId,
      paymentId: schema.internPayments.paymentId,
      gateway: schema.internPayments.gateway,
      amountMinor: schema.internPayments.amountMinor,
      currency: schema.internPayments.currency,
      status: schema.internPayments.status,
      paidAt: schema.internPayments.paidAt,
      createdAt: schema.internPayments.createdAt,
      firstName: schema.users.firstName,
      lastName: schema.users.lastName,
      email: schema.users.email,
      countryCode: schema.users.countryCode,
      phoneNumber: schema.users.phoneNumber,
      pinCode: schema.internOnboarding.pinCode,
      state: schema.internOnboarding.state,
      raw: schema.internPayments.raw,
      // Legacy keeps the code and discount on the onboarding row (ADM-02).
      onboardingPayment: sql<Record<string, unknown> | null>`${schema.internOnboarding.extraData}->'payment'`,
    })
    .from(schema.internPayments)
    .leftJoin(schema.users, eq(schema.users.id, schema.internPayments.internId))
    .leftJoin(schema.internOnboarding, eq(schema.internOnboarding.userId, schema.internPayments.internId))
    // A college-paid waiver is not an invoice. IS DISTINCT FROM keeps legacy rows whose gateway is null.
    .where(sql`${schema.internPayments.gateway} IS DISTINCT FROM 'college_drive'`)
    .orderBy(desc(schema.internPayments.createdAt));

  // Interns marked paid only by the profile flag (legacy/admin) have no
  // payment row; list them too so the ledger matches who is actually paid.
  const withRow = new Set(rawInvoices.filter((i) => i.status === "paid").map((i) => i.internId));
  const flagged = await db
    .select({
      internId: schema.internOnboarding.userId,
      payment: sql<Record<string, unknown> | null>`${schema.internOnboarding.extraData}->'payment'`,
      firstName: schema.users.firstName,
      lastName: schema.users.lastName,
      email: schema.users.email,
      countryCode: schema.users.countryCode,
      phoneNumber: schema.users.phoneNumber,
      pinCode: schema.internOnboarding.pinCode,
      state: schema.internOnboarding.state,
    })
    .from(schema.internOnboarding)
    .leftJoin(schema.users, eq(schema.users.id, schema.internOnboarding.userId))
    .where(legacyFeeFlagSql(schema.internOnboarding.extraData));

  const flagRows: AdminInvoiceRow[] = flagged
    .filter((f) => !withRow.has(f.internId))
    .map((f) => {
      const p = f.payment ?? {};
      const name = `${f.firstName || ""} ${f.lastName || ""}`.trim() || "Candidate";
      const minor = Number(p.finalAmountMinor ?? p.amountMinor ?? 0);
      const amountMinor = Number.isFinite(minor) ? minor : 0;
      const promo = paymentPromo(p, undefined, amountMinor);
      return {
        id: `flag-${f.internId}`,
        partyId: f.internId,
        partyName: name,
        partyEmail: f.email || "-",
        partyPhone: f.phoneNumber ? `${f.countryCode ?? ""} ${f.phoneNumber}`.trim() : null,
        orderId: String(p.orderId ?? p.razorpayOrderId ?? "Marked paid"),
        paymentId: typeof p.paymentId === "string" ? p.paymentId : null,
        gateway: typeof p.gateway === "string" ? p.gateway : null,
        amountMinor,
        currency: "INR",
        status: "paid",
        paidAt: typeof p.paidAt === "string" ? p.paidAt : null,
        createdAt: typeof p.paidAt === "string" ? p.paidAt : null,
        promoCode: promo.code,
        discountMinor: promo.discountMinor,
        discountLabel: discountLabel(promo, amountMinor),
        flagOnly: true,
        buyer: { name, email: f.email, pincode: f.pinCode, state: f.state },
      };
    });

  const rows: AdminInvoiceRow[] = rawInvoices.map((r) => ({ ...internInvoiceRow(r), partyPhone: r.phoneNumber ? `${r.countryCode ?? ""} ${r.phoneNumber}`.trim() : null }));
  // Each code's own row: its percent, and whether it is a college's.
  const terms = await loadPromoTerms([...rows, ...flagRows].map((r) => r.promoCode));
  return [...rows, ...flagRows].map((r) => ({ ...r, promoTerms: r.promoCode ? (terms.get(r.promoCode.toLowerCase()) ?? null) : null }));
}

