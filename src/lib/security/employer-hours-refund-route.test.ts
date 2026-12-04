import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { todayIst } from "../offer.ts";

/**
 * Billing › Employers › Refunds (Log refund, Refund only, Refund & end contract) through the REAL route with the in-memory
 * fakes. Proves the server, not the form: no transactions:write or not an admin → refused; extra fields (an order, a
 * company, a currency, skipping the credit note) → refused; an amount over the month's charge, another month, a hire that
 * is not running or does not exist → refused; nothing is written when refused.
 */
type Res = { status: number; body: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Route = { POST: (r: Request) => Promise<Res> };

register("../admin/test-support/route-hooks.mjs", import.meta.url);
const fakes = (await import("../admin/test-support/route-fakes.mjs")) as unknown as { reset: () => void };
const route = (await import("../../app/api/admin/finance/employers/refunds/route.ts")) as unknown as Route;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const F = () => (globalThis as any).__fake;
const WRITER = { ok: true, session: { uid: "admin-1", role: "admin", permissions: ["transactions:write"] } };
const READER = { ok: true, session: { uid: "admin-2", role: "admin", permissions: ["transactions:read"] } };
const NOT_ADMIN = { ok: false, response: { status: 403, body: { error: "Forbidden" } } };

const day = (offset: number) => new Date(Date.parse(`${todayIst()}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
type Row = Record<string, unknown>;

/** One running hire (month 1 started 5 days ago, ₹32,000 paid), another company's hire beside it. */
function pg(status = "hired") {
  const writes: string[] = [];
  const start = day(-5);
  const state = {
    proposals: [
      { id: "h1", status, employer_id: "e1", offer_details: { duration: "3m", monthlyAmount: 32_000, monthlyHours: 160, startDate: start }, currency: "INR", hired_at: new Date(`${start}T05:00:00Z`), ended_at: null },
      { id: "h2", status: "hired", employer_id: "e2", offer_details: { duration: "3m", monthlyAmount: 99_000, monthlyHours: 160, startDate: start }, currency: "INR", hired_at: new Date(`${start}T05:00:00Z`), ended_at: null },
    ] as Row[],
    orders: [
      { id: "o1", employer_id: "e1", status: "paid", amount_minor: 3_200_000, currency: "INR", paid_at: new Date(`${start}T06:00:00Z`), raw: { notes: { proposalIds: ["h1"], paymentMode: "monthly" } } },
      { id: "o2", employer_id: "e2", status: "paid", amount_minor: 9_900_000, currency: "INR", paid_at: new Date(`${start}T06:00:00Z`), raw: { notes: { proposalIds: ["h2"], paymentMode: "monthly" } } },
    ] as Row[],
    sheets: [{ proposal_id: "h1", status: "approved", period_start: new Date(`${start}T00:00:00Z`), period_end: new Date(`${day(-1)}T00:00:00Z`), entries: [{ date: start, status: "Present", hours: 8 }] }] as Row[],
  };
  return {
    state,
    writes,
    async query(sql: string, params: unknown[] = []) {
      const q = sql.replace(/\s+/g, " ").trim();
      if (q.startsWith("SELECT p.id")) return { rows: state.proposals.filter((p) => p.id === params[0]).map((p) => ({ ...p, company_name: "Acme" })) };
      if (q.includes("FROM employer_payments WHERE employer_id")) return { rows: state.orders.filter((o) => o.employer_id === params[0]) };
      if (q.includes("FROM timesheets")) return { rows: state.sheets.filter((s) => s.proposal_id === params[0]) };
      if (q.includes("FROM employer_credits")) return { rows: [] };
      if (q.startsWith("UPDATE proposals")) {
        writes.push("END");
        const p = state.proposals.find((r) => r.id === params[0] && r.status === params[2]);
        if (p) Object.assign(p, { status: "completed", ended_at: new Date(), ended_reason: params[1] });
        return { rows: [] };
      }
      if (q.startsWith("INSERT INTO admin_audit_log")) {
        writes.push("AUDIT");
        return { rows: [] };
      }
      writes.push(q.slice(0, 40));
      throw new Error(`unexpected write ${q}`);
    },
  };
}

const body = (over: Record<string, unknown> = {}) => ({ proposalId: "h1", month: 1, amountMinor: 1_000_000, referenceId: "UTR123", ...over });
const post = (b: unknown) => route.POST(new Request("https://example.test/api/admin/finance/employers/refunds", { method: "POST", body: JSON.stringify(b) }));
function setup(guard: unknown, status = "hired") {
  fakes.reset();
  F().guard = guard;
  F().pg = pg(status);
}

test("no transactions:write, or not an admin: refused, nothing written", async () => {
  for (const g of [READER, NOT_ADMIN]) {
    setup(g);
    assert.equal((await post(body({ amountMinor: 0, endContract: true, reason: "Intern left" }))).status, 403);
    assert.deepEqual(F().pg.writes, []);
    assert.equal(F().pg.state.proposals[0].status, "hired");
  }
});

test("mass assignment: an order, a company, a currency or skipping the credit note in the body is refused", async () => {
  for (const extra of [{ orderRowId: "o2" }, { employerId: "e2" }, { currency: "USD" }, { issueCreditNote: false }, { status: "completed" }, { actorId: "someone" }]) {
    setup(WRITER);
    assert.equal((await post(body(extra))).status, 400, JSON.stringify(extra));
    assert.deepEqual(F().pg.writes, []);
  }
});

test("bad input: negative or fractional amounts, an amount over the month's charge, another month", async () => {
  for (const [over, status] of [[{ amountMinor: -1 }, 400], [{ amountMinor: 10.5 }, 400], [{ month: 0 }, 400], [{ amountMinor: 3_200_001 }, 409], [{ month: 2 }, 409], [{ referenceId: "" }, 400]] as const) {
    setup(WRITER);
    assert.equal((await post(body(over))).status, status, JSON.stringify(over));
    assert.deepEqual(F().pg.writes, []);
  }
});

test("a hire of another company is judged on its own order: h2's ₹99,000 never lets h1 refund more", async () => {
  setup(WRITER);
  assert.equal((await post(body({ amountMinor: 5_000_000 }))).status, 409);
  assert.deepEqual(F().pg.writes, []);
});

test("unknown or not-running hire: refused, nothing written", async () => {
  setup(WRITER);
  assert.equal((await post(body({ proposalId: "nope" }))).status, 404);
  setup(WRITER, "completed");
  assert.equal((await post(body({ amountMinor: 0, endContract: true, reason: "Intern left" }))).status, 409);
  assert.deepEqual(F().pg.writes, []);
});

test("end contract without a refund: hire completed with its reason and audited; a reason is required", async () => {
  setup(WRITER);
  assert.equal((await post(body({ amountMinor: 0, referenceId: "", endContract: true, reason: "" }))).status, 400);
  assert.deepEqual(F().pg.writes, []);
  const res = await post(body({ amountMinor: 0, referenceId: "", endContract: true, reason: "Intern left mid-way" }));
  assert.equal(res.status, 200);
  assert.deepEqual(F().pg.writes, ["END", "AUDIT"]);
  assert.equal(F().pg.state.proposals[0].status, "completed");
  assert.equal(F().pg.state.proposals[0].ended_reason, "Intern left mid-way");
  // A second end is refused: the hire is no longer running.
  assert.equal((await post(body({ amountMinor: 0, referenceId: "", endContract: true, reason: "again" }))).status, 409);
});
