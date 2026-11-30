import { and, count, eq, ne, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

import { diffFields, recordAdminAudit } from "@/lib/admin/audit";
import { allows } from "@/lib/admin/permissions";
import { loadPromoPrices } from "@/lib/admin/promo-prices";
import { FREE_CODE_NEEDS_FINANCE, promoCodeProblem, promoDiscountProblem, promoMakesFree, promoNumberFields } from "@/lib/admin/promo-edit-rules";
import { getDb, schema } from "@/lib/db";
import { isFullWaiver, waiverCodeTail, waiverEditProblem } from "@/lib/full-waiver";
import { requireMutation } from "@/lib/guards-mutation";
import { DUPLICATE_CODE, isUniqueViolation, openPromoOrders } from "@/lib/promo";
import { collegeCodeDeleteProblem, collegeCodeEditProblem, promoDeleteProblem, promoExpiryProblem, promoMaxUsagesProblem, promoRenameProblem, PROMO_APPLIES_TO, promoWindowProblem } from "@/lib/promo-rules";

/** Finance (transactions:write) decides every code that makes a payment free, the same bar as creating a waiver; super admin passes. */
const mayHandleFreeCodes = (permissions: readonly string[] | undefined) => allows(permissions, ["transactions:write"]);

// Omitted = leave as is; null = clear.
const bodySchema = z.object({
  code: z.string().trim().min(2, "Code must be at least 2 characters").optional(),
  description: z.string().nullish(),
  discountType: z.enum(["percentage", "fixed"]).optional(),
  discountValue: promoNumberFields.discountValue.optional(),
  maxUsages: promoNumberFields.maxUsages.nullish(),
  minOrderAmountMinor: promoNumberFields.minOrderAmountMinor.nullish(),
  validFrom: z.string().datetime().nullish(),
  validUntil: z.string().datetime().nullish(),
  isActive: z.boolean().optional(),
  reusable: z.boolean().optional(),
  appliesTo: z.enum(PROMO_APPLIES_TO).optional(),
})
  .refine((b) => b.discountType !== "percentage" || b.discountValue === undefined || b.discountValue <= 100, {
    message: "A percentage discount can't be more than 100",
  })
  // Employer codes may not cover the stipend (C1); fixed amounts are checked at quote time, when the stipend is known.
  // A subscription code can't be 100% either; a free subscription is a full-waiver code scoped to it.
  .refine((b) => b.discountType !== "percentage" || b.discountValue !== 100 || b.appliesTo !== "subscription", {
    message: "A subscription code can't be 100%. To give a subscription away, create a full-waiver code for the subscription.",
  })
  .refine((b) => b.discountType !== "percentage" || b.discountValue !== 100 || b.appliesTo === "intern" || b.appliesTo === undefined || b.appliesTo === "subscription", {
    message: "Only an intern code can be 100%. Employer codes can't cover the whole stipend.",
  });

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });

  const db = getDb();
  const code = parsed.data.code?.toUpperCase();
  if (code) {
    const [clash] = await db
      .select({ id: schema.promoCodes.id })
      .from(schema.promoCodes)
      .where(and(sql`upper(${schema.promoCodes.code}) = ${code}`, ne(schema.promoCodes.id, id)))
      .limit(1);
    if (clash) return NextResponse.json({ error: DUPLICATE_CODE }, { status: 409 });
  }

  const toDate = (v: string | null | undefined) => (v === undefined ? undefined : v === null ? null : new Date(v));
  // The window is checked against whatever the row will hold after the edit.
  const [existing] = await db
    .select({
      validFrom: schema.promoCodes.validFrom,
      validUntil: schema.promoCodes.validUntil,
      code: schema.promoCodes.code,
      collegeId: schema.promoCodes.collegeId,
      discountType: schema.promoCodes.discountType,
      discountValue: schema.promoCodes.discountValue,
      appliesTo: schema.promoCodes.appliesTo,
      maxUsages: schema.promoCodes.maxUsages,
      usedCount: schema.promoCodes.usedCount,
      description: schema.promoCodes.description,
      minOrderAmountMinor: schema.promoCodes.minOrderAmountMinor,
      isActive: schema.promoCodes.isActive,
      reusable: schema.promoCodes.reusable,
    })
    .from(schema.promoCodes)
    .where(eq(schema.promoCodes.id, id))
    .limit(1);
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  // A code that is free now, or would be after this edit, is finance's to change, switch on/off or rename.
  if (!mayHandleFreeCodes(guard.session.permissions)) {
    const prices = await loadPromoPrices();
    const after = { discountType: parsed.data.discountType ?? existing.discountType, discountValue: parsed.data.discountValue ?? existing.discountValue, appliesTo: parsed.data.appliesTo ?? existing.appliesTo };
    if (promoMakesFree(existing, prices) || promoMakesFree(after, prices)) return NextResponse.json({ error: FREE_CODE_NEEDS_FINANCE }, { status: 403 });
  }
  // A college's code keeps its discount, audience and cap; those change on the college screen.
  const locked = collegeCodeEditProblem(existing, parsed.data);
  if (locked) return NextResponse.json({ error: locked }, { status: 403 });
  // A full-waiver code can be turned on or off, nothing else: its caps can't be walked up one edit at a time.
  const waiverLocked = waiverEditProblem(existing, parsed.data);
  if (waiverLocked) return NextResponse.json({ error: waiverLocked }, { status: 403 });
  // A cap can't be lowered below the uses already made (the code would read as exhausted with orders still on it).
  if (parsed.data.maxUsages !== undefined) {
    const lowered = promoMaxUsagesProblem(parsed.data.maxUsages, existing.usedCount);
    if (lowered) return NextResponse.json({ error: lowered }, { status: 400 });
  }
  // The same discount rules as create, on the row as it will be after this edit (an edit may send only one field).
  const d = parsed.data;
  if (d.discountType !== undefined || d.discountValue !== undefined || d.appliesTo !== undefined) {
    const problem = promoDiscountProblem({
      discountType: d.discountType ?? existing.discountType,
      discountValue: d.discountValue ?? existing.discountValue,
      appliesTo: d.appliesTo ?? existing.appliesTo,
    });
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  }
  if (code && code !== existing.code?.toUpperCase()) {
    const bad = promoCodeProblem(code);
    if (bad) return NextResponse.json({ error: bad }, { status: 400 });
    const [{ n: usageRows }] = await db.select({ n: count() }).from(schema.promoCodeUsages).where(eq(schema.promoCodeUsages.promoCodeId, id));
    const rename = promoRenameProblem({ usedCount: existing.usedCount, usageRows, openOrders: await openPromoOrders(db, existing.code) });
    if (rename) return NextResponse.json({ error: rename }, { status: 409 });
  }
  const nextFrom = toDate(parsed.data.validFrom);
  const nextUntil = toDate(parsed.data.validUntil);
  const window = promoWindowProblem(
    nextFrom === undefined ? existing.validFrom : nextFrom,
    nextUntil === undefined ? existing.validUntil : nextUntil,
  );
  if (window) return NextResponse.json({ error: window }, { status: 400 });
  // A new expiry in the past is refused; the date the row already holds is left alone.
  const expired = promoExpiryProblem(nextUntil, existing.validUntil);
  if (expired) return NextResponse.json({ error: expired }, { status: 400 });
  const next = {
    ...parsed.data,
    code,
    validFrom: toDate(parsed.data.validFrom),
    validUntil: toDate(parsed.data.validUntil),
  };
  try {
    await db.update(schema.promoCodes).set({ ...next, updatedAt: new Date() }).where(eq(schema.promoCodes.id, id));
  } catch (e) {
    if (isUniqueViolation(e)) return NextResponse.json({ error: DUPLICATE_CODE }, { status: 409 });
    throw e;
  }
  await recordAdminAudit(db, { adminId: guard.session.uid, action: "promo.update", targetType: "promo_code", targetId: id, meta: { ...(isFullWaiver(existing) ? { codeTail: waiverCodeTail(existing.code) } : { code: existing.code }), discountType: next.discountType ?? existing.discountType, changes: diffFields(existing, next) } });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  const db = getDb();
  const [row] = await db.select({ collegeId: schema.promoCodes.collegeId, code: schema.promoCodes.code, usedCount: schema.promoCodes.usedCount, discountType: schema.promoCodes.discountType, discountValue: schema.promoCodes.discountValue, appliesTo: schema.promoCodes.appliesTo }).from(schema.promoCodes).where(eq(schema.promoCodes.id, id)).limit(1);
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!mayHandleFreeCodes(guard.session.permissions) && promoMakesFree(row, await loadPromoPrices())) return NextResponse.json({ error: FREE_CODE_NEEDS_FINANCE }, { status: 403 });
  const locked = collegeCodeDeleteProblem(row.collegeId);
  if (locked) return NextResponse.json({ error: locked }, { status: 403 });
  // A code with history is turned off, never deleted: its redemptions are the record behind real orders.
  const [{ n: usageRows }] = await db.select({ n: count() }).from(schema.promoCodeUsages).where(eq(schema.promoCodeUsages.promoCodeId, id));
  const blocked = promoDeleteProblem({ usedCount: row.usedCount, usageRows, openOrders: await openPromoOrders(db, row.code) });
  if (blocked) return NextResponse.json({ error: blocked }, { status: 409 });
  await db.delete(schema.promoCodes).where(eq(schema.promoCodes.id, id));
  await recordAdminAudit(db, { adminId: guard.session.uid, action: "promo.delete", targetType: "promo_code", targetId: id, meta: { ...(isFullWaiver(row) ? { codeTail: waiverCodeTail(row.code), fullWaiver: true } : { code: row.code }), discountType: row.discountType, discountValue: row.discountValue, appliesTo: row.appliesTo } });
  return NextResponse.json({ ok: true });
}
