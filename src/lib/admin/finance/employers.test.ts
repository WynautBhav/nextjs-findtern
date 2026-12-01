import assert from "node:assert/strict";
import { test } from "node:test";

import type { AdminInvoiceRow } from "../invoice-rows.ts";
import { INR_PER_USD } from "../billing/currency.ts";
import {
  buildCompanyRows,
  filterCompanies,
  filterPayments,
  filterProRows,
  filterRefunds,
  filterSurplus,
  paidPaymentRow,
  paymentFacets,
  paymentsSummary,
  pendingPaymentRow,
  proFacets,
  proSummary,
  refundSummary,
  surplusSummary,
  type PaymentRow,
} from "./employers.ts";

const raj = { name: "Acme", state: "Rajasthan", country: "India" };
const mh = { name: "Beta", state: "Maharashtra", country: "India" };
const us = { name: "Gamma", country: "United States" };

function order(o: Partial<AdminInvoiceRow> & { id: string }): AdminInvoiceRow {
  return { orderId: `o_${o.id}`, amountMinor: 118000, currency: "INR", status: "paid", createdAt: "2026-11-02T00:00:00Z", partyId: "e1", partyName: "Acme", partyEmail: "a@acme.test", buyer: raj, kind: "Internship", channel: "Normal", paidState: "Paid", hiringFeeMinor: 500000, ...o };
}

const paid: PaymentRow[] = [
  paidPaymentRow(order({ id: "1" }))!,
  paidPaymentRow(order({ id: "2", kind: "Full-time", channel: "Drive", partyId: "e2", partyName: "Beta", buyer: mh }))!,
  paidPaymentRow(order({ id: "3", currency: "USD", amountMinor: 10000, buyer: us, partyId: "e3", partyName: "Gamma", kind: "Mixed", channel: "Mixed" }))!,
];
const offer = (extra: Record<string, unknown> = {}) => ({ currency: "INR", totalPrice: 5000, monthlyAmount: 1000, duration: "3m", ...extra });
const pend = pendingPaymentRow({ id: "p1", employerId: "e4", company: "Delta", candidate: "Asha Rao", driveId: null, offerDetails: offer(), currency: "INR", buyer: mh, at: "2026-11-20T00:00:00Z" }, undefined)!;
const rows = [...paid, pend];

test("paid rows keep hiring orders only and carry GST split, promo audit and invoice link data", () => {
  assert.equal(paidPaymentRow(order({ id: "x", kind: "Pro subscription", channel: null })), null);
  assert.equal(paidPaymentRow(order({ id: "x", paidState: "Pending", status: "created" })), null);
  // A paid order whose hire could not be read is still employer money the overview counts: listed, not dropped.
  assert.equal(paidPaymentRow(order({ id: "o", kind: "Other", channel: null }))?.type, "other");
  const r = paid[0];
  assert.equal(r.state, "paid");
  assert.equal(r.type, "internship");
  assert.equal(r.channel, "normal");
  assert.equal(r.hiringFeeMinor, 500000);
  assert.equal(r.gst.mode, "intra"); // Rajasthan: CGST + SGST
  assert.equal(r.gst.cgstMinor + r.gst.sgstMinor, 18000);
  assert.equal(paid[1].gst.mode, "inter"); // Maharashtra: IGST
  assert.equal(paid[2].gst.mode, "export"); // USD: no GST
  assert.equal(r.invoice?.orderRowId, "1");
  assert.equal(r.promo?.codeLabel, null);
});

test("a pending row is an accepted, unpaid offer: its candidate, channel, type and price come from the offer", () => {
  assert.equal(pend.state, "pending");
  assert.equal(pend.type, "internship");
  assert.equal(pend.channel, "normal");
  assert.equal(pend.invoice, null);
  assert.equal(pend.candidates, "Asha Rao");
  assert.ok(pend.amountMinor > 0);
  const ft = pendingPaymentRow({ id: "p2", employerId: "e4", company: "Delta", candidate: "Ravi", driveId: "d1", offerDetails: offer({ fullTimeOffer: { annualCtc: 600000 } }), currency: "INR", buyer: mh, at: null }, undefined)!;
  assert.equal(ft.type, "fulltime");
  assert.equal(ft.channel, "drive");
});

test("filters: status, type, channel, currency, and a mixed order matches no type", () => {
  assert.equal(filterPayments(rows, { status: "pending" }).length, 1);
  assert.equal(filterPayments(rows, { status: "completed" }).length, 3);
  assert.equal(filterPayments(rows, { type: "internship" }).length, 2);
  assert.equal(filterPayments(rows, { type: "fulltime" }).length, 1);
  assert.equal(filterPayments(rows, { channel: "mixed" }).length, 1);
  assert.equal(filterPayments(rows, { currency: "USD" }).length, 1);
  assert.equal(filterPayments(rows, { q: "beta" }).length, 1);
  assert.equal(filterPayments(rows, { status: "completed", currency: "INR" }).length, 2);
});

test("pill counts equal the list length for that pill (with the other filters kept)", () => {
  for (const f of [{}, { status: "completed" }, { currency: "INR", channel: "normal" }] as const) {
    const facets = paymentFacets(rows, f);
    for (const [key, values] of Object.entries(facets)) {
      for (const [value, n] of Object.entries(values)) {
        const list = filterPayments(rows, { ...f, [key]: value === "all" ? "" : value });
        assert.equal(n, list.length, `${key}=${value} with ${JSON.stringify(f)}`);
      }
    }
  }
  assert.deepEqual(paymentFacets(rows, {}).status, { all: 4, pending: 1, completed: 3 });
});

test("summary keeps rupees and dollars apart and combines at the fixed rate; counts are the list", () => {
  const s = paymentsSummary(rows);
  assert.deepEqual(s.paid, { inr: 236000, usd: 10000 });
  assert.equal(s.paidCombined.minor, 236000 + 10000 * INR_PER_USD);
  assert.equal(s.paidCombined.approx, true);
  assert.deepEqual(s.counts, { paid: 3, pending: 1, total: 4 });
  assert.equal(s.pending.usd, 0);
  assert.ok(s.pending.inr > 0);
  assert.equal(s.gst.cgstMinor, 9000);
  assert.equal(paymentsSummary(filterPayments(rows, { currency: "INR", status: "completed" })).paid.usd, 0);
});

const surplus = [
  { id: "s1", status: "pending", employerId: "e1", companyName: "Acme", currency: "INR", amountMinor: 1000, gstMinor: 180 },
  { id: "s2", status: "rolled_over", employerId: "e3", companyName: "Gamma", currency: "USD", amountMinor: 500, gstMinor: 0 },
  { id: "s3", status: "pending", employerId: "e3", companyName: "Gamma", currency: "USD", amountMinor: 200, gstMinor: 0 },
] as never[];

test("surplus filters and summary", () => {
  assert.equal(filterSurplus(surplus, { status: "pending" }).length, 2);
  assert.equal(filterSurplus(surplus, { currency: "USD" }).length, 2);
  assert.equal(filterSurplus(surplus, { status: "pending", currency: "USD" }).length, 1);
  assert.deepEqual(surplusSummary(surplus).total, { inr: 1000, usd: 700 });
  assert.equal(surplusSummary(surplus).counts.pending, 2);
});

const refunds = [
  { refundId: "r1", employerId: "e1", companyName: "Acme", currency: "INR", amountMinor: 300 },
  { refundId: "r2", employerId: "e3", companyName: "Gamma", currency: "USD", amountMinor: 50 },
] as never[];

test("refunds filter by currency; summary splits per currency", () => {
  assert.equal(filterRefunds(refunds, { currency: "USD" }).length, 1);
  assert.deepEqual(refundSummary(refunds), { total: { inr: 300, usd: 50 }, count: 2, companies: 2 });
});

const subs = [
  { employerId: "e1", company: "Acme", email: "", status: "active", active: true, endsAt: "2027-06-01T00:00:00Z", currency: "INR" },
  { employerId: "e2", company: "Beta", email: "", status: "expiring", active: true, endsAt: "2026-12-10T00:00:00Z", currency: "USD" },
  { employerId: "e3", company: "Gamma", email: "", status: "expired", active: false, endsAt: "2026-11-20T00:00:00Z", currency: "INR" },
  { employerId: "e5", company: "Eps", email: "", status: "expired", active: false, endsAt: "2026-01-01T00:00:00Z", currency: "INR" },
] as never[];
const now = new Date("2026-12-01T00:00:00Z");

test("pro: status pills (active, expiring, renewals, expired) equal their list lengths", () => {
  const f = proFacets(subs, {}, now);
  for (const s of ["active", "expiring", "renewals", "expired"] as const) assert.equal(f.status[s], filterProRows(subs, { status: s }, now).length, s);
  assert.equal(f.status.active, 2);
  assert.equal(f.status.expiring, 1);
  assert.equal(f.status.renewals, 2); // expiring Beta + lapsed Gamma (within the window); Eps lapsed long ago
  assert.equal(f.currency.USD, 1);
  assert.equal(proSummary(subs, now).expired, 2);
});

const pays = [
  { employerId: "e1", status: "paid", gateway: "razorpay", amountMinor: 1000, currency: "INR", raw: { refunds: [{ id: "x", amountMinor: 200, status: "processed" }] } },
  { employerId: "e1", status: "paid", gateway: "razorpay", amountMinor: 500, currency: "INR", raw: {} },
  { employerId: "e3", status: "paid", gateway: "razorpay", amountMinor: 300, currency: "USD", raw: {} },
  { employerId: "e3", status: "created", gateway: "razorpay", amountMinor: 999, currency: "USD", raw: {} },
  { employerId: "e6", status: "paid", gateway: "promo_full_waiver", amountMinor: 0, currency: "INR", raw: {} },
] as never[];
const companies = buildCompanyRows({
  employers: [{ id: "e1", name: "Acme" }, { id: "e3", name: "Gamma" }, { id: "e6", name: "Waived" }, { id: "e7", name: "DuesOnly" }, { id: "e8", name: "Nothing" }],
  payments: pays,
  dues: new Map([["e7", { inr: 0, usd: 700 }], ["e1", { inr: 400, usd: 0 }]]),
});

test("companies: paid per currency, combined, refunds, dues and the currency each pays in", () => {
  const acme = companies.find((c) => c.employerId === "e1")!;
  assert.deepEqual(acme.paid, { inr: 1500, usd: 0 });
  assert.deepEqual(acme.refunded, { inr: 200, usd: 0 });
  assert.deepEqual(acme.dues, { inr: 400, usd: 0 });
  assert.deepEqual(acme.currencies, ["INR"]);
  const gamma = companies.find((c) => c.employerId === "e3")!;
  assert.equal(gamma.combinedMinor, 300 * INR_PER_USD);
  assert.deepEqual(gamma.currencies, ["USD"]);
  assert.deepEqual(companies.find((c) => c.employerId === "e7")!.currencies, ["USD"]); // pays in what it owes
  assert.equal(companies.some((c) => c.employerId === "e8"), false); // no money at all
  assert.equal(companies.some((c) => c.employerId === "e6"), false); // a waiver moved no money
  assert.equal(filterCompanies(companies, { currency: "USD" }).length, 2);
  assert.equal(filterCompanies(companies, { currency: "INR" }).length, 1);
});
