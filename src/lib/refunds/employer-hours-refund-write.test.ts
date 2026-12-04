import assert from "node:assert/strict";
import test from "node:test";

import { orderRefunds } from "../refund-accounting.ts";
import { recordHoursRefund, type HoursRefundInput } from "./employer-hours-refund-write.ts";

/**
 * Employers › Refunds writes (owner sketch, 4 Dec 2026): Log refund / Refund only / Refund & end contract. The server
 * works the month out again, caps the amount at that month's charge, refunds a hire-month once, and ends the hire in the
 * same step when asked.
 */

type Row = Record<string, unknown>;
function fake(state: { proposals: Row[]; orders: Row[]; sheets: Row[]; credits: Row[] }) {
  const audits: { action: unknown; meta: Record<string, unknown> }[] = [];
  return {
    audits,
    state,
    async query(sql: string, params: unknown[] = []) {
      const q = sql.replace(/\s+/g, " ").trim();
      if (q.startsWith("SELECT p.id")) {
        assert.match(q, /FOR UPDATE OF p/, "the hire is locked first");
        return { rows: state.proposals.filter((p) => p.id === params[0]).map((p) => ({ ...p, company_name: "Acme" })) };
      }
      if (q.includes("FROM employer_payments WHERE employer_id")) return { rows: state.orders.filter((o) => o.employer_id === params[0]) };
      if (q.includes("FROM employer_payments WHERE id")) {
        assert.match(q, /FOR UPDATE/);
        return { rows: state.orders.filter((o) => o.id === params[0]) };
      }
      if (q.includes("FROM timesheets")) return { rows: state.sheets.filter((s) => s.proposal_id === params[0]) };
      if (q.includes("FROM employer_credits")) return { rows: state.credits.filter((x) => x.proposal_id === params[0]) };
      if (q.startsWith("UPDATE employer_payments")) {
        state.orders.find((o) => o.id === params[0])!.raw = JSON.parse(String(params[1]));
        return { rows: [] };
      }
      if (q.startsWith("UPDATE employer_credits")) {
        const x = state.credits.find((c) => c.id === params[0] && c.status === "pending");
        if (x) Object.assign(x, { status: "refunded", reference_id: params[3], applied_payment_id: params[4] });
        return { rows: [] };
      }
      if (q.startsWith("UPDATE proposals")) {
        const p = state.proposals.find((r) => r.id === params[0] && r.status === params[2]);
        if (p) Object.assign(p, { status: "completed", ended_at: new Date(), ended_reason: params[1] });
        return { rows: [] };
      }
      if (q.startsWith("INSERT INTO admin_audit_log")) {
        audits.push({ action: params[1], meta: JSON.parse(String(params[4])) });
        return { rows: [] };
      }
      throw new Error(`unexpected ${q}`);
    },
  };
}

const DETAILS = { roleTitle: "Designer", duration: "3m", monthlyAmount: 32_000, monthlyHours: 160, paidLeavesPerMonth: 1, startDate: "2026-11-20", candidateScore: 7.2 };
function world(over: { status?: string; sheetStatus?: string; present?: number; orderStatus?: string; credits?: Row[]; ended?: boolean; upfront?: boolean } = {}) {
  const entries = Array.from({ length: over.present ?? 12 }, (_, k) => ({ date: new Date(Date.UTC(2026, 10, 20 + k)).toISOString().slice(0, 10), status: "Present", hours: 8 }));
  return fake({
    proposals: [{ id: "h1", status: over.status ?? "hired", employer_id: "e1", offer_details: DETAILS, currency: "INR", hired_at: new Date("2026-11-18T05:00:00Z"), ended_at: over.ended ? new Date() : null }],
    orders: [
      over.upfront
        ? { id: "o1", employer_id: "e1", status: over.orderStatus ?? "paid", amount_minor: 9_600_000, currency: "INR", paid_at: new Date("2026-11-19"), raw: { notes: { proposalIds: ["h1"], paymentMode: "total" } } }
        : { id: "o1", employer_id: "e1", status: over.orderStatus ?? "paid", amount_minor: 3_200_000, currency: "INR", paid_at: new Date("2026-11-19"), raw: { notes: { proposalIds: ["h1"], paymentMode: "monthly" } } },
      { id: "oX", employer_id: "e2", status: "paid", amount_minor: 9_900_000, currency: "INR", paid_at: new Date("2026-11-19"), raw: { notes: { proposalIds: ["hX"], paymentMode: "monthly" } } },
    ],
    sheets: [{ proposal_id: "h1", status: over.sheetStatus ?? "approved", period_start: new Date("2026-11-20T00:00:00Z"), period_end: new Date("2026-12-19T00:00:00Z"), entries }],
    credits: over.credits ?? [],
  });
}
const input = (over: Partial<HoursRefundInput> = {}): HoursRefundInput => ({ proposalId: "h1", month: 1, amountMinor: 1_280_000, referenceId: "UTR123", endContract: false, reason: "", actorId: "admin1", today: "2026-12-04", issueCreditNote: false, ...over });

test("refund only: recorded on the order that paid the month, keyed per hire-month, audited", async () => {
  const c = world();
  const out = await recordHoursRefund(c, input());
  assert.deepEqual(out, { kind: "done", refundedMinor: 1_280_000, ended: false, creditNote: null });
  const o1 = c.state.orders[0];
  const view = orderRefunds({ status: String(o1.status), amountMinor: Number(o1.amount_minor), currency: "INR", raw: o1.raw });
  assert.equal(view.refundedMinor, 1_280_000);
  assert.equal(view.refunds[0].id, "manual_hours_h1_1");
  assert.equal(c.audits[0].action, "refund.employer_hours");
  assert.equal(c.audits[0].meta.workedHours, 96);
  assert.equal(c.state.proposals[0].status, "hired");
  // A second click (or a second admin) refunds nothing more.
  const again = await recordHoursRefund(c, input());
  assert.equal(again.kind, "refused");
  assert.equal(orderRefunds({ status: "paid", amountMinor: 3_200_000, currency: "INR", raw: c.state.orders[0].raw }).refundedMinor, 1_280_000);
});

test("caps: never more than the month was charged; nothing on an unpaid month; the other company's order is untouched", async () => {
  const c = world();
  const over = await recordHoursRefund(c, input({ amountMinor: 3_200_001 }));
  assert.equal(over.kind, "refused");
  assert.equal(over.kind === "refused" && over.status, 409);
  const unpaid = await recordHoursRefund(world({ orderStatus: "created" }), input());
  assert.equal(unpaid.kind, "refused");
  // The admin may refund the whole month (more than the hours rule suggests) but not one paisa more.
  const whole = await recordHoursRefund(c, input({ amountMinor: 3_200_000 }));
  assert.equal(whole.kind, "done");
  assert.deepEqual((c.state.orders[1].raw as Row).refunds, undefined);
});

test("refusals: not running, ended, stale month, missing reference or reason, zero without ending", async () => {
  const cases: [ReturnType<typeof world>, Partial<HoursRefundInput>, number][] = [
    [world({ status: "completed" }), {}, 409],
    [world({ ended: true }), {}, 409],
    [world(), { month: 2 }, 409],
    [world(), { referenceId: "  " }, 400],
    [world(), { endContract: true, reason: "x" }, 400],
    [world(), { amountMinor: 0 }, 400],
    [world(), { proposalId: "nope" }, 404],
  ];
  for (const [c, over, status] of cases) {
    const out = await recordHoursRefund(c, input(over));
    assert.equal(out.kind, "refused", JSON.stringify(over));
    assert.equal(out.kind === "refused" && out.status, status, JSON.stringify(over));
    assert.equal(c.audits.length, 0);
  }
});

test("a month already given back as a timesheet credit is refused; a pending credit is settled by the refund", async () => {
  const done = world({ credits: [{ id: "c1", proposal_id: "h1", month_index: 1, status: "rolled_over" }] });
  assert.equal((await recordHoursRefund(done, input())).kind, "refused");
  const pending = world({ credits: [{ id: "c2", proposal_id: "h1", month_index: 1, status: "pending" }] });
  assert.equal((await recordHoursRefund(pending, input())).kind, "done");
  assert.equal(pending.state.credits[0].status, "refunded");
  assert.equal(pending.state.credits[0].applied_payment_id, "o1");
});

test("refund & end contract: refund recorded, hire completed with ended_at and the reason, audited; ending alone needs no amount", async () => {
  const c = world();
  const out = await recordHoursRefund(c, input({ endContract: true, reason: "Intern left mid-way" }));
  assert.equal(out.kind, "done");
  assert.equal(c.state.proposals[0].status, "completed");
  assert.ok(c.state.proposals[0].ended_at);
  assert.equal(c.state.proposals[0].ended_reason, "Intern left mid-way");
  assert.deepEqual(c.audits.map((a) => a.action), ["refund.employer_hours", "proposal.ended"]);
  const onlyEnd = world();
  const o2 = await recordHoursRefund(onlyEnd, input({ amountMinor: 0, referenceId: "", endContract: true, reason: "Company closed the role" }));
  assert.deepEqual(o2, { kind: "done", refundedMinor: 0, ended: true, creditNote: null });
  assert.equal(onlyEnd.state.proposals[0].status, "completed");
  assert.equal(orderRefunds({ status: "paid", amountMinor: 3_200_000, currency: "INR", raw: onlyEnd.state.orders[0].raw }).refundedMinor, 0);
});

test("a refund refused mid-way ends nothing", async () => {
  const c = world();
  const out = await recordHoursRefund(c, input({ amountMinor: 9_000_000, endContract: true, reason: "Intern left" }));
  assert.equal(out.kind, "refused");
  assert.equal(c.state.proposals[0].status, "hired");
});

test("an unfinished month: Refund only is refused; Refund & end contract settles it now", async () => {
  const partial = () => {
    const c = world({ present: 5 });
    c.state.sheets[0].period_end = new Date("2026-11-26T00:00:00Z"); // only the first week is approved
    return c;
  };
  const only = partial();
  const refused = await recordHoursRefund(only, input());
  assert.equal(refused.kind, "refused");
  assert.match(refused.kind === "refused" ? refused.error : "", /not all approved/);
  assert.equal(only.audits.length, 0);
  const end = partial();
  const out = await recordHoursRefund(end, input({ amountMinor: 2_200_000, endContract: true, reason: "Intern left in week 2" }));
  assert.equal(out.kind, "done");
  assert.equal(end.state.proposals[0].status, "completed");
});

test("upfront contract: refund keyed once per hire, capped at what is left on the contract; Refund & end contract ends it", async () => {
  const c = world({ upfront: true });
  const out = await recordHoursRefund(c as never, input({ amountMinor: 500_000 }));
  assert.equal(out.kind, "done");
  const ids = orderRefunds({ status: "paid", amountMinor: 9_600_000, currency: "INR", raw: c.state.orders[0].raw }).refunds.map((e) => e.id);
  assert.deepEqual(ids, ["manual_hours_h1_upfront"]);
  assert.equal(c.audits.find((a) => a.action === "refund.employer_hours")?.meta.plan, "upfront");
  // The same contract again: refused, nothing more recorded.
  const again = await recordHoursRefund(c as never, input({ amountMinor: 1_000, referenceId: "UTR2" }));
  assert.equal(again.kind, "refused");
  assert.equal(c.state.proposals[0].status, "hired", "Refund alone keeps the contract running");

  const big = world({ upfront: true });
  const over = await recordHoursRefund(big as never, input({ amountMinor: 9_600_001 }));
  assert.equal(over.kind, "refused");

  const end = world({ upfront: true });
  const ended = await recordHoursRefund(end as never, input({ amountMinor: 500_000, endContract: true, reason: "Intern left early" }));
  assert.equal(ended.kind, "done");
  assert.equal(end.state.proposals[0].status, "completed");
});
