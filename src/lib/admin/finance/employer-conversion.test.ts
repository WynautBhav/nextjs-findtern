import { test } from "node:test";
import assert from "node:assert/strict";

import { conversionRows, conversionSummary, type ConversionOffer, type ConversionOrder } from "./employer-conversion.ts";

const ppo = (ctc: number, extra: Record<string, unknown> = {}) => ({ currency: "INR", roleTitle: "Engineer", fullTimeOffer: { annualCtc: ctc, jobTitle: "Engineer", baseProposalId: "base", ...extra } });
const offer = (i: number, status: string, details: unknown = ppo(600_000), over: Partial<ConversionOffer> = {}): ConversionOffer => ({
  proposalId: `p${i}`, status, hiredAt: null, employerId: `e${i % 5}`, company: `Co ${i % 5}`, fpoc: `Ravi ${i % 5}`, candidate: `Asha ${i}`, offerDetails: details, currency: "INR", sentAt: `2026-11-${String((i % 28) + 1).padStart(2, "0")}T05:00:00Z`, ...over,
});
const paidFor = (i: number, over: Partial<ConversionOrder> = {}): ConversionOrder => ({ id: `o${i}`, employerId: `e${i % 5}`, status: "paid", amountMinor: 0, currency: "INR", raw: { notes: { proposalIds: [`p${i}`] } }, paidAt: "2026-11-30T05:00:00Z", ...over });

test("only conversions: a plain full-time hire and an internship are left out", () => {
  const plainFt = { currency: "INR", fullTimeOffer: { annualCtc: 600_000, jobTitle: "Dev" } };
  const internship = { currency: "INR", duration: "3m", monthlyAmount: 10_000 };
  const rows = conversionRows([offer(1, "sent"), offer(2, "sent", plainFt), offer(3, "hired", internship)], []);
  assert.deepEqual(rows.map((r) => r.proposalId), ["p1"]);
});

test("fee is checkout's: CTC × the offer's rate (8.33% standard, the stamped rate otherwise), to the rupee", () => {
  const [std] = conversionRows([offer(1, "accepted")], []);
  assert.equal(std.ctcMinor, 60_000_000);
  assert.equal(std.feeMinor, 4_998_000); // 8.33% of ₹6,00,000
  const [drive] = conversionRows([offer(2, "accepted", ppo(600_000, { feeRate: 0.01 }))], []);
  assert.equal(drive.feeMinor, 600_000); // 1%
});

test("status: offer sent, awaiting payment, paid (with its order), hired with no payment, declined", () => {
  const rows = conversionRows(
    [offer(1, "sent"), offer(2, "accepted"), offer(3, "hired", ppo(600_000), { hiredAt: "2026-11-30T05:00:00Z" }), offer(4, "hired", ppo(600_000), { hiredAt: "2026-11-30T05:00:00Z" }), offer(5, "withdrawn")],
    [paidFor(3), paidFor(9), paidFor(4, { status: "created" })],
  );
  const by = Object.fromEntries(rows.map((r) => [r.proposalId, r]));
  assert.equal(by.p1.status, "offered");
  assert.equal(by.p2.status, "awaiting");
  assert.equal(by.p3.status, "paid");
  assert.equal(by.p3.orderRowId, "o3");
  assert.equal(by.p4.status, "unpaid_hire"); // its only order never paid
  assert.equal(by.p5.status, "closed");
  // Open money first.
  assert.deepEqual(rows.map((r) => r.status), ["awaiting", "unpaid_hire", "offered", "paid", "closed"]);
});

test("24 offers over 5 companies: summary keeps ₹ and $ apart and counts each status", () => {
  const offers: ConversionOffer[] = [];
  const orders: ConversionOrder[] = [];
  for (let i = 1; i <= 24; i += 1) {
    const usd = i % 6 === 0;
    const details = usd ? { ...ppo(60_000), currency: "USD" } : ppo(600_000);
    const status = i % 4 === 0 ? "hired" : i % 4 === 1 ? "accepted" : i % 4 === 2 ? "sent" : "rejected";
    offers.push(offer(i, status, details, { currency: usd ? "USD" : "INR" }));
    if (i % 8 === 0) orders.push(paidFor(i, { currency: usd ? "USD" : "INR" }));
  }
  const rows = conversionRows(offers, orders);
  assert.equal(rows.length, 24);
  const s = conversionSummary(rows);
  assert.equal(s.counts.paid, 3);
  assert.equal(s.counts.unpaid_hire, 3);
  assert.equal(s.counts.awaiting, 6);
  const fee = (r: (typeof rows)[number]) => r.feeMinor;
  assert.equal(s.paid.inr + s.paid.usd, rows.filter((r) => r.status === "paid").reduce((a, r) => a + fee(r), 0));
  assert.equal(s.due.usd, rows.filter((r) => r.currency === "USD" && (r.status === "awaiting" || r.status === "unpaid_hire")).reduce((a, r) => a + fee(r), 0));
  assert.ok(s.due.usd > 0 && s.due.inr > 0);
});
