import assert from "node:assert/strict";
import test from "node:test";

import { orderRefunds } from "../refund-accounting.ts";
import { resolveEmployerCredit, type ResolveInput } from "./employer-credit-resolve.ts";

/**
 * Admin's two choices on a timesheet surplus (owner, 1 Dec 2026): roll it over onto the next payment, or refund it
 * (a manual refund on the order that paid the month). Or dismiss it with a reason. Each decides a pending row once.
 */

type Credit = { id: string; employer_id: string; proposal_id: string; month_index: number; currency: string; amount_minor: number; status: string; parent_id: string | null; applied_payment_id: string | null; reference_id: string | null; reason: string | null; resolved_by: string | null };
type Order = { id: string; employer_id: string; status: string; amount_minor: number; currency: string; raw: Record<string, unknown>; paid_at: Date };

function fake(credits: Credit[], orders: Order[]) {
  const audits: { actor: unknown; action: unknown; meta: Record<string, unknown> }[] = [];
  return {
    audits,
    credits,
    orders,
    async query(sql: string, params: unknown[] = []) {
      const q = sql.replace(/\s+/g, " ").trim();
      if (q.startsWith("SELECT") && q.includes("FROM employer_credits")) {
        assert.match(q, /FOR UPDATE/, "the credit row is locked before it is decided");
        return { rows: credits.filter((c) => c.id === params[0]) };
      }
      if (q.startsWith("SELECT") && q.includes("FROM employer_payments WHERE employer_id")) {
        return { rows: orders.filter((o) => o.employer_id === params[0]) };
      }
      if (q.startsWith("SELECT") && q.includes("FROM employer_payments WHERE id")) {
        assert.match(q, /FOR UPDATE/);
        return { rows: orders.filter((o) => o.id === params[0]) };
      }
      if (q.startsWith("UPDATE employer_payments")) {
        orders.find((o) => o.id === params[0])!.raw = JSON.parse(String(params[1]));
        return { rows: [] };
      }
      if (q.startsWith("UPDATE employer_credits")) {
        const c = credits.find((x) => x.id === params[0])!;
        c.status = String(params[1]);
        c.resolved_by = String(params[2]);
        c.reason = (params[3] as string | null) ?? null;
        c.reference_id = (params[4] as string | null) ?? null;
        c.applied_payment_id = (params[5] as string | null) ?? null;
        return { rows: [] };
      }
      if (q.startsWith("INSERT INTO admin_audit_log")) {
        audits.push({ actor: params[0], action: params[1], meta: JSON.parse(String(params[4])) });
        return { rows: [] };
      }
      throw new Error(`unexpected ${q}`);
    },
  };
}

const credit = (over: Partial<Credit> = {}): Credit => ({ id: "c1", employer_id: "e1", proposal_id: "h1", month_index: 2, currency: "INR", amount_minor: 400_000, status: "pending", parent_id: null, applied_payment_id: null, reference_id: null, reason: null, resolved_by: null, ...over });
const orders = (): Order[] => [
  { id: "o1", employer_id: "e1", status: "paid", amount_minor: 4_900_000, currency: "INR", paid_at: new Date("2026-10-01"), raw: { notes: { proposalIds: ["h1"], paymentMode: "hiring_fee", firstMonthProposalIds: ["h1"] } } },
  { id: "o2", employer_id: "e1", status: "paid", amount_minor: 4_400_000, currency: "INR", paid_at: new Date("2026-11-04"), raw: { notes: { proposalIds: ["h1"], paymentMode: "monthly", dueProposalIds: ["h1"] } } },
];
const base = (over: Partial<ResolveInput>): ResolveInput => ({ creditId: "c1", actorId: "admin-1", action: "rollover", ...over }) as ResolveInput;

test("roll over: the row becomes rolled_over and is audited; nothing is refunded", async () => {
  const c = fake([credit()], orders());
  const out = await resolveEmployerCredit(c, base({ action: "rollover" }));
  assert.equal(out.kind, "done");
  assert.equal(c.credits[0].status, "rolled_over");
  assert.equal(c.credits[0].resolved_by, "admin-1");
  assert.equal(c.audits.map((a) => a.action).join(), "credit.rolled_over");
  assert.equal(orderRefunds({ status: "paid", amountMinor: 4_400_000, currency: "INR", raw: c.orders[1].raw }).refundedMinor, 0);
});

test("refund: a manual refund for the amount lands on the order that paid that month, and the row points at it", async () => {
  const c = fake([credit()], orders());
  const out = await resolveEmployerCredit(c, base({ action: "refund", referenceId: "UTR9", refundedOn: "2026-11-30", reason: "Short month" }));
  assert.equal(out.kind, "done");
  const v = orderRefunds({ status: "paid", amountMinor: 4_400_000, currency: "INR", raw: c.orders[1].raw });
  assert.equal(v.refundedMinor, 400_000, "month 2 was paid by o2");
  assert.equal(orderRefunds({ status: "paid", amountMinor: 4_900_000, currency: "INR", raw: c.orders[0].raw }).refundedMinor, 0);
  assert.equal(c.credits[0].status, "refunded");
  assert.equal(c.credits[0].applied_payment_id, "o2");
  assert.equal(c.credits[0].reference_id, "UTR9");
  assert.deepEqual(c.audits.map((a) => a.action), ["refund.employer_manual", "credit.refunded"]);
});

test("refund needs a reference and a date; nothing changes without them", async () => {
  const c = fake([credit()], orders());
  assert.equal((await resolveEmployerCredit(c, base({ action: "refund", referenceId: "", refundedOn: "2026-11-30" }))).kind, "invalid");
  assert.equal(c.credits[0].status, "pending");
});

test("refund larger than what is left on that order is refused, and the row stays pending", async () => {
  const o = orders();
  o[1].raw = { ...o[1].raw, refunds: [{ id: "rfnd_1", amountMinor: 4_200_000, status: "processed" }] };
  const c = fake([credit()], o);
  const out = await resolveEmployerCredit(c, base({ action: "refund", referenceId: "UTR9", refundedOn: "2026-11-30" }));
  assert.equal(out.kind, "refused");
  assert.equal(c.credits[0].status, "pending");
});

test("dismiss needs a reason", async () => {
  const c = fake([credit()], orders());
  assert.equal((await resolveEmployerCredit(c, base({ action: "dismiss", reason: " " }))).kind, "invalid");
  assert.equal((await resolveEmployerCredit(c, base({ action: "dismiss", reason: "Agreed with the company" }))).kind, "done");
  assert.equal(c.credits[0].status, "dismissed");
  assert.equal(c.credits[0].reason, "Agreed with the company");
});

test("a row already decided is not decided again (double click, two admins)", async () => {
  const c = fake([credit()], orders());
  assert.equal((await resolveEmployerCredit(c, base({ action: "rollover" }))).kind, "done");
  const again = await resolveEmployerCredit(c, base({ action: "refund", referenceId: "UTR9", refundedOn: "2026-11-30" }));
  assert.equal(again.kind, "already");
  assert.equal(c.audits.length, 1);
});

test("an unknown credit is not found", async () => {
  assert.equal((await resolveEmployerCredit(fake([], orders()), base({}))).kind, "not_found");
});

test("a month already refunded for hours (Employers › Refunds) is never rolled over or refunded again as a credit", async () => {
  for (const action of ["rollover", "refund"] as const) {
    const os = orders();
    // h1's month 2 was paid by o2 and refunded there for hours.
    os[1].raw = { ...os[1].raw, refunds: [{ id: "manual_hours_h1_2", amountMinor: 400_000, status: "processed", source: "manual" }] };
    const c = fake([credit()], os);
    const input = (action === "rollover" ? { creditId: "c1", actorId: "a1", action } : { creditId: "c1", actorId: "a1", action, referenceId: "UTR9", refundedOn: "2026-11-30" }) as ResolveInput;
    const out = await resolveEmployerCredit(c, input);
    assert.equal(out.kind, "refused", action);
    assert.match(out.kind === "refused" ? out.error : "", /refunded for hours/, action);
    assert.equal(c.credits[0].status, "pending", action);
    assert.equal(c.audits.length, 0, action);
  }
});
