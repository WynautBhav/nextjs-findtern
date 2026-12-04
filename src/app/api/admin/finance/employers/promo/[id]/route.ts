import { and, count, eq, ne } from "drizzle-orm";
import { NextResponse } from "next/server";

import { diffFields, recordAdminAudit } from "@/lib/admin/audit";
import { normalizeCode } from "@/lib/admin/finance/employer-promo";
import { endOfIstDay, promoExpiryDayProblem, promoInputSchema } from "@/lib/admin/finance/employer-promo-input";
import { employerCodeWhere } from "@/lib/admin/finance/employer-promo-load";
import { appliesToFor, codeClashWhere, forbidden, hasUnknownEmployers, mayWritePromos, PROMO_CODE_TAKEN, PROMO_NOT_FOUND } from "@/lib/admin/finance/employer-promo-write";
import { getDb, schema } from "@/lib/db";
import { requireMutation } from "@/lib/guards-mutation";
import { isUniqueViolation, openPromoOrders } from "@/lib/promo";
import { promoRenameProblem } from "@/lib/promo-rules";

type Refusal = { error: string; status: number };

/**
 * Edit an employer code (sketch B's pop-up again, same body as create). Only an Employers code can be edited here: a
 * college or intern code id answers 404. The row is locked for the whole edit, so the max can't drop below the real
 * redemptions while one is being recorded. The allow-list is replaced in the same transaction.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  if (!mayWritePromos(guard.session.permissions)) return forbidden();
  const { id } = await params;

  const parsed = promoInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  const b = parsed.data;
  const employerIds = [...new Set(b.employerIds)];
  if (await hasUnknownEmployers(employerIds)) return NextResponse.json({ error: "One of the picked companies was not found." }, { status: 400 });
  const code = normalizeCode(b.code);
  const p = schema.promoCodes;
  const u = schema.promoCodeUsages;

  try {
    const refusal = await getDb().transaction(async (tx): Promise<Refusal | null> => {
      const [row] = await tx
        .select({ code: p.code, description: p.description, product: p.product, discountType: p.discountType, discountValue: p.discountValue, maxUsages: p.maxUsages, usedCount: p.usedCount, validUntil: p.validUntil, collegeId: p.collegeId, appliesTo: p.appliesTo })
        .from(p)
        .where(and(eq(p.id, id), employerCodeWhere()))
        .limit(1)
        .for("update");
      if (!row || row.collegeId) return { error: PROMO_NOT_FOUND, status: 404 };
      // A fixed-amount or full-waiver code has no percent to edit; those keep their own screens and rules.
      if (row.discountType !== "percentage") return { error: "This code can't be edited here.", status: 409 };
      const expiry = promoExpiryDayProblem(b.expiresOn, new Date(), row.validUntil);
      if (expiry) return { error: expiry, status: 400 };
      const [{ n: redeemed }] = await tx.select({ n: count() }).from(u).where(eq(u.promoCodeId, id));
      const used = Number(redeemed);
      if (b.maxUses < used) return { error: `Already used ${used} ${used === 1 ? "time" : "times"}; the max can't go below that.`, status: 409 };
      if (normalizeCode(row.code) !== code) {
        const renamed = promoRenameProblem({ usedCount: row.usedCount, usageRows: used, openOrders: await openPromoOrders(tx, row.code) });
        if (renamed) return { error: renamed, status: 409 };
      }
      const [clash] = await tx.select({ id: p.id }).from(p).where(and(codeClashWhere(code), ne(p.id, id))).limit(1);
      if (clash) return { error: PROMO_CODE_TAKEN, status: 409 };

      // The product decides the audience: Pro -> subscription, else employer; a legacy 'both' code stays 'both' (interns still use it).
      const appliesTo = b.product === "pro" ? "subscription" : row.appliesTo === "both" ? "both" : appliesToFor(b.product);
      const next = { code, description: b.description, product: b.product, appliesTo, discountValue: b.discountPercent, maxUsages: b.maxUses, validUntil: endOfIstDay(b.expiresOn) };
      await tx.update(p).set({ ...next, updatedAt: new Date() }).where(eq(p.id, id));
      await tx.delete(schema.promoCodeEmployers).where(eq(schema.promoCodeEmployers.promoCodeId, id));
      if (employerIds.length) await tx.insert(schema.promoCodeEmployers).values(employerIds.map((employerId) => ({ promoCodeId: id, employerId })));
      await recordAdminAudit(tx, { adminId: guard.session.uid, action: "promo.update", targetType: "promo_code", targetId: id, meta: { code: row.code, audience: "employer", changes: diffFields(row, next), employers: employerIds.length } }, { strict: true });
      return null;
    });
    if (refusal) return NextResponse.json({ error: refusal.error }, { status: refusal.status });
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (isUniqueViolation(e)) return NextResponse.json({ error: PROMO_CODE_TAKEN }, { status: 409 });
    throw e;
  }
}
