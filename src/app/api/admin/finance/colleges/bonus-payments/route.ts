import { and, eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

import { withLock } from "@/lib/advisory-lock";
import { recordAdminAudit } from "@/lib/admin/audit";
import { bonusPaymentProblem } from "@/lib/admin/finance/college-billing";
import { allows } from "@/lib/admin/permissions";
import { mailCollegeOfficers } from "@/lib/college/mail";
import { getDb, schema } from "@/lib/db";
import { emails } from "@/lib/emails";
import { formatMoney } from "@/lib/format";
import { requireMutation } from "@/lib/guards-mutation";

const bodySchema = z.object({
  collegeId: z.string().trim().min(1).max(64),
  amountMinor: z.number().int().positive().max(2_000_000_000),
  referenceId: z.string().trim().min(1).max(64),
});

/**
 * Billing › College › College Bonus › Log bonus payment (owner notebook, 5 Dec 2026): Findtern paid the college part or
 * all of its eligible bonus by bank transfer. Under the college wallet lock: the amount is checked against the wallet
 * balance, then the TPO's open withdrawal (if any) is settled with the amount actually paid, or a paid payout is made
 * when the college had not asked; one payout debit lowers the balance. The college is mailed after the commit.
 */
export async function POST(req: Request) {
  const g = await requireMutation({ req, roles: ["admin"] });
  if (!g.ok) return g.response;
  if (!allows(g.session.permissions, ["transactions:write"])) return NextResponse.json({ error: "Logging a payment needs the Accounts permission (transactions:write)" }, { status: 403 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter an amount above zero and the payment reference." }, { status: 400 });
  const { collegeId, amountMinor, referenceId } = parsed.data;

  const db = getDb();
  const [college] = await db.select({ id: schema.colleges.id, name: schema.colleges.name }).from(schema.colleges).where(eq(schema.colleges.id, collegeId)).limit(1);
  if (!college) return NextResponse.json({ error: "Unknown college" }, { status: 404 });

  const p = schema.collegePayouts;
  const w = schema.collegeWalletEntries;
  const now = new Date();
  const out = await withLock(`college-wallet:${collegeId}`, async (tx) => {
    const [[bal], [open]] = await Promise.all([
      tx.select({ sum: sql<number>`coalesce(sum(${w.amountMinor}), 0)::int` }).from(w).where(eq(w.collegeId, collegeId)),
      tx.select({ id: p.id, amountMinor: p.amountMinor }).from(p).where(and(eq(p.collegeId, collegeId), eq(p.status, "requested"))).limit(1),
    ]);
    const eligible = Math.max(0, Number(bal?.sum ?? 0));
    const problem = bonusPaymentProblem(amountMinor, eligible);
    if (problem) return { error: problem, status: 409 } as const;

    let payoutId: string;
    if (open) {
      // The TPO's request is settled by what was actually paid; a partial payment keeps the asked amount in the notes.
      const notes = open.amountMinor === amountMinor ? null : `Requested ${formatMoney(open.amountMinor, "INR")}, paid ${formatMoney(amountMinor, "INR")}`;
      const [row] = await tx
        .update(p)
        .set({ status: "paid", amountMinor, paidAt: now, referenceId, updatedAt: now, ...(notes ? { notes } : {}) })
        .where(and(eq(p.id, open.id), eq(p.status, "requested")))
        .returning({ id: p.id });
      if (!row) return { error: "The withdrawal changed meanwhile. Reload and try again.", status: 409 } as const;
      payoutId = row.id;
    } else {
      const [row] = await tx
        .insert(p)
        .values({ collegeId, amountMinor, status: "paid", paidAt: now, referenceId, notes: "Paid by Findtern without a request", createdAt: now, updatedAt: now })
        .returning({ id: p.id });
      payoutId = row.id;
    }
    await tx.insert(w).values({ collegeId, kind: "payout", amountMinor: -amountMinor, payoutId, createdBy: g.session.uid });
    await recordAdminAudit(
      tx,
      {
        adminId: g.session.uid,
        action: "college.bonus_paid",
        targetType: "college_payout",
        targetId: payoutId,
        meta: { collegeId, payoutId, amountMinor, referenceId, requestedMinor: open?.amountMinor ?? null, eligibleMinor: eligible },
      },
      { strict: true },
    );
    return { ok: true as const, payoutId, remainingMinor: eligible - amountMinor };
  });
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status });

  await mailCollegeOfficers(collegeId, emails.collegePayoutPaid({ collegeName: college.name, amount: formatMoney(amountMinor, "INR"), referenceId }));
  return NextResponse.json(out);
}
