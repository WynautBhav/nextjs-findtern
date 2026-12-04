import { NextResponse } from "next/server";

import { recordAdminAudit } from "@/lib/admin/audit";
import { documentAccess } from "@/lib/admin/finance/documents";
import { normalizeCode } from "@/lib/admin/finance/employer-promo";
import { endOfIstDay, promoExpiryDayProblem, promoInputSchema } from "@/lib/admin/finance/employer-promo-input";
import { loadEmployerPromos } from "@/lib/admin/finance/employer-promo-load";
import { appliesToFor, codeClashWhere, forbidden, hasUnknownEmployers, mayWritePromos, PROMO_CODE_TAKEN } from "@/lib/admin/finance/employer-promo-write";
import { getSession } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { requireMutation } from "@/lib/guards-mutation";
import { isUniqueViolation } from "@/lib/promo";

/**
 * Billing › Employers › Promo codes (owner sketches A and B). GET is the list the screen refreshes from: the admin
 * session and the money-read permission, as on the Employers dashboard route.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (session?.role !== "admin") return NextResponse.json({ error: session ? "Your role doesn't allow this" : "Unauthenticated" }, { status: session ? 403 : 401 });
  const refused = documentAccess(session, new URL(req.url).pathname);
  if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });
  try {
    return NextResponse.json({ rows: await loadEmployerPromos() }, { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    console.error("[admin/finance/employers/promo] list failed", e);
    return NextResponse.json({ error: "The promo codes could not load" }, { status: 500 });
  }
}

/** Create a code (sketch B). The body is exactly `PromoInput`; everything else on the row is set here, never by the caller. */
export async function POST(req: Request) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  if (!mayWritePromos(guard.session.permissions)) return forbidden();

  const parsed = promoInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  const b = parsed.data;
  const expiry = promoExpiryDayProblem(b.expiresOn);
  if (expiry) return NextResponse.json({ error: expiry }, { status: 400 });
  const employerIds = [...new Set(b.employerIds)];
  if (await hasUnknownEmployers(employerIds)) return NextResponse.json({ error: "One of the picked companies was not found." }, { status: 400 });

  const code = normalizeCode(b.code);
  const db = getDb();
  const [clash] = await db.select({ id: schema.promoCodes.id }).from(schema.promoCodes).where(codeClashWhere(code)).limit(1);
  if (clash) return NextResponse.json({ error: PROMO_CODE_TAKEN }, { status: 409 });

  try {
    const id = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(schema.promoCodes)
        .values({
          code,
          description: b.description,
          discountType: "percentage",
          discountValue: b.discountPercent,
          maxUsages: b.maxUses,
          product: b.product,
          appliesTo: appliesToFor(b.product),
          isActive: true,
          validFrom: new Date(),
          validUntil: endOfIstDay(b.expiresOn),
        })
        .returning({ id: schema.promoCodes.id });
      if (employerIds.length) await tx.insert(schema.promoCodeEmployers).values(employerIds.map((employerId) => ({ promoCodeId: row.id, employerId })));
      await recordAdminAudit(tx, { adminId: guard.session.uid, action: "promo.create", targetType: "promo_code", targetId: row.id, meta: { code, audience: "employer", product: b.product, discountType: "percentage", discountValue: b.discountPercent, maxUsages: b.maxUses, expiresOn: b.expiresOn, employers: employerIds.length } }, { strict: true });
      return row.id;
    });
    return NextResponse.json({ ok: true, id }, { status: 201 });
  } catch (e) {
    // Two creates of the same name racing past the check above: the unique index decides.
    if (isUniqueViolation(e)) return NextResponse.json({ error: PROMO_CODE_TAKEN }, { status: 409 });
    throw e;
  }
}
