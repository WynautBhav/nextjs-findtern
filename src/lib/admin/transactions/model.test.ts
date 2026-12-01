import test from "node:test";
import assert from "node:assert/strict";

import {
  TX_VIEWS,
  parseTxFilters,
  parseView,
  rowNumber,
  statusGroup,
  totalTransactions,
  txCsv,
  txStatusLabel,
  txType,
  viewSources,
  type TxRow,
  type TxSource,
} from "./model.ts";

const row = (over: Partial<TxRow> = {}): TxRow => ({
  source: "employer",
  id: "p1",
  txId: "order_AbC123",
  reference: "pay_XyZ",
  at: new Date("2026-11-04T20:30:00Z"), // 02:00 IST on 5 Nov
  amountMinor: 224910,
  currency: "INR",
  status: "paid",
  method: "razorpay",
  description: "Employer payment",
  company: "Acme, Inc",
  companyId: "e1",
  person: null,
  email: "ops@acme.test",
  invoiceNumber: "041126-12",
  detail: null,
  raw: null,
  ...over,
});

test("the tab comes from ?view=, and the old ?source= links still land on their tab", () => {
  assert.equal(parseView({}), "all");
  assert.equal(parseView({ view: "payouts" }), "payouts");
  assert.equal(parseView({ view: "college" }), "college");
  assert.equal(parseView({ source: "intern" }), "intern");
  assert.equal(parseView({ source: "college" }), "college");
  assert.equal(parseView({ source: "employer" }), "employer");
  // view wins over the legacy key; junk falls back to All.
  assert.equal(parseView({ view: "employer", source: "intern" }), "employer");
  assert.equal(parseView({ view: "nope", source: "nope" }), "all");
});

test("All is exactly the three payment tabs; payouts are never in it", () => {
  const all = viewSources("all");
  const parts = (["employer", "intern", "college"] as const).flatMap((v) => viewSources(v));
  assert.deepEqual([...all].sort(), [...parts].sort());
  assert.equal(all.includes("payout"), false);
  assert.deepEqual(viewSources("payouts"), ["payout"]);
  assert.equal(new Set(TX_VIEWS).size, 5);
});

test("the Source filter narrows only the All view", () => {
  assert.deepEqual(viewSources("all", "intern"), ["intern"]);
  assert.deepEqual(viewSources("all", "college"), ["college"]);
  assert.deepEqual(viewSources("all", "payout"), ["employer", "intern", "college"]); // not a valid source filter
  assert.deepEqual(viewSources("employer", "intern"), ["employer"]);
});

test("every stored status lands in exactly one of Completed, Pending, Failed", () => {
  const known = ["paid", "refunded", "partially_refunded", "created", "pending", "requested", "failed", "cancelled", "void", "rejected"];
  assert.deepEqual(known.map(statusGroup), ["completed", "completed", "completed", "pending", "pending", "pending", "failed", "failed", "failed", "failed"]);
  assert.equal(statusGroup("something-new"), null);
  assert.equal(txStatusLabel("paid"), "Completed");
  assert.equal(txStatusLabel("created"), "Created");
  assert.equal(txStatusLabel("partially_refunded"), "Partially refunded");
});

test("filters keep only allowed values", () => {
  const f = parseTxFilters({ q: "  acme ", company: " Acme ", currency: "usd", src: "college", status: "completed", sort: "company", dir: "asc", from: "2026-11-01", to: "bad" });
  assert.equal(f.q, "acme");
  assert.equal(f.company, "Acme");
  assert.equal(f.currency, "USD");
  assert.equal(f.src, "college");
  assert.equal(f.status, "completed");
  assert.deepEqual(f.sort, { key: "company", dir: "asc" });
  const bad = parseTxFilters({ currency: "EUR", src: "payout", status: "drop table", sort: "id; --", dir: "up" });
  assert.equal(bad.currency, "");
  assert.equal(bad.src, "");
  assert.equal(bad.status, "");
  assert.deepEqual(bad.sort, { key: "date", dir: "desc" });
});

test("money in is a credit, a payout is a debit", () => {
  for (const s of ["employer", "intern", "college"] as TxSource[]) assert.equal(txType(row({ source: s })), "credit");
  assert.equal(txType(row({ source: "payout" })), "debit");
});

test("Total transactions counts the payment records, and the parts add up to it", () => {
  const counts: Record<TxSource, number> = { employer: 7, intern: 12, college: 3, payout: 5 };
  assert.equal(totalTransactions(counts), 22);
  assert.equal(totalTransactions(counts), counts.employer + counts.intern + counts.college);
});

test("row numbers continue across pages and pad to two digits", () => {
  assert.equal(rowNumber(0, 0), "01");
  assert.equal(rowNumber(8, 0), "09");
  assert.equal(rowNumber(0, 25), "26");
  assert.equal(rowNumber(99, 100), "200");
});

test("the CSV keeps the old column order, IST date and time, major-unit amounts", () => {
  const out = txCsv([row(), row({ source: "payout", id: "p2", txId: "p2", amountMinor: 500000, status: "pending", company: null, person: "Asha Rao", description: "Intern payout", reference: "", method: "bank" })]);
  const lines = out.replace("﻿", "").trimEnd().split("\r\n");
  assert.equal(lines[0].startsWith("id,date,time,description,companyName,internName,type,amount,currency,status,paymentMethod,referenceId,source,createdAt,"), true, "old columns first, in the old order");
  assert.equal(lines.length, 3);
  // Company has a comma, so it is quoted; the time is IST (02:00 on 5 Nov), not UTC.
  assert.equal(lines[1].startsWith('order_AbC123,05/11/2026,02:00:00 am,Employer payment,"Acme, Inc",,credit,2249.1,INR,completed,RAZORPAY,pay_XyZ,employer,2026-11-04T20:30:00.000Z,'), true);
  assert.equal(lines[2].startsWith("p2,05/11/2026,02:00:00 am,Intern payout,,Asha Rao,debit,5000,INR,pending,BANK,,payout,2026-11-04T20:30:00.000Z,"), true);
});

test("a company name that looks like a formula cannot run in the spreadsheet", () => {
  const out = txCsv([row({ company: '=HYPERLINK("http://x","go")' })]);
  assert.match(out, /"'=HYPERLINK/);
});

// ── wave 2: GST split, promo audit, type and channel on the ledger ──

import { parseTxFilters as parse, txAudit, txBuyer, txGst } from "./model.ts";

test("the buyer is the invoice's frozen one: employer snapshot, intern's frozen address, college's GSTIN and state", () => {
  const cols = { gstin: null, state: null, pincode: null, country: null };
  // Employer: the snapshot on the order wins over today's profile.
  const emp = txBuyer(row({ raw: { invoiceBuyer: { name: "Acme", state: "Karnataka" } } }), { ...cols, state: "Rajasthan" });
  assert.equal(emp?.state, "Karnataka");
  assert.equal(txBuyer(row({ raw: null }), { ...cols, state: "Rajasthan" })?.state, "Rajasthan");
  // Intern: the state and PIN frozen on the payment, the profile only for old rows.
  assert.equal(txBuyer(row({ source: "intern", raw: { buyer: { state: "Kerala", pincode: "682001" } } }), { ...cols, state: "Rajasthan", pincode: "302001" })?.state, "Kerala");
  assert.equal(txBuyer(row({ source: "intern", raw: null }), { ...cols, state: "Rajasthan", pincode: "302001" })?.pincode, "302001");
  // College: GSTIN and state of the college, in India.
  assert.deepEqual(txBuyer(row({ source: "college" }), { ...cols, gstin: "08AAAAA0000A1Z5", state: "Rajasthan" }), { gstin: "08AAAAA0000A1Z5", state: "Rajasthan", country: "India" });
  assert.equal(txBuyer(row({ source: "payout" }), cols), null);
});

test("GST per ledger row: CGST + SGST in Rajasthan, IGST elsewhere, Export in dollars, nothing on a payout", () => {
  const raj = row({ amountMinor: 118_000, buyer: { state: "Rajasthan" } });
  assert.deepEqual([txGst(raj)?.cgstMinor, txGst(raj)?.sgstMinor, txGst(raj)?.igstMinor], [9_000, 9_000, 0]);
  const ka = row({ amountMinor: 118_000, buyer: { state: "Karnataka" } });
  assert.deepEqual([txGst(ka)?.cgstMinor, txGst(ka)?.igstMinor], [0, 18_000]);
  assert.equal(txGst(row({ currency: "USD", amountMinor: 50_000, buyer: { country: "United States" } }))?.mode, "export");
  assert.equal(txGst(row({ source: "payout" })), null);
});

test("promo audit per ledger row reads the payment's own record and the code's terms", () => {
  const r = row({ amountMinor: 180_000, raw: { promo: { promoCode: "SAVE10", discountMinor: 20_000 } }, promoTerms: { type: "percentage", value: 10, collegeId: null } });
  const a = txAudit(r)!;
  assert.deepEqual([a.codeLabel, a.discountPercent, a.discountMinor, a.netPayableMinor], ["SAVE10", 10, 20_000, 180_000]);
  assert.equal(txAudit(row({ source: "intern", raw: { promoCode: "JKLU", collegePromo: true } }))?.codeLabel, "College code: JKLU");
  assert.equal(txAudit(row({ source: "intern", raw: null, fallback: { promoCode: "OLD", discountAmountMinor: 5_000 }, amountMinor: 45_000 }))?.discountMinor, 5_000);
  assert.equal(txAudit(row({ source: "payout" })), null);
});

test("Type, Channel and Paid come from the URL, bad values are ignored", () => {
  const f = parse({ type: "fulltime", channel: "drive", paid: "pending" });
  assert.deepEqual([f.type, f.channel, f.paid], ["fulltime", "drive", "pending"]);
  const bad = parse({ type: "x", channel: "y", paid: "z" });
  assert.deepEqual([bad.type, bad.channel, bad.paid], ["", "", ""]);
});

test("the CSV adds type, channel, paid state, the GST split and the promo audit after the old columns; exports are typed Export", () => {
  const out = txCsv([
    row({ amountMinor: 180_000, buyer: { state: "Rajasthan" }, raw: { promo: { promoCode: "SAVE10", discountMinor: 20_000 } }, promoTerms: { type: "percentage", value: 10, collegeId: null }, meta: { kind: "Internship", channel: "Drive", hiringFeeMinor: null, paidState: "Paid" } }),
    row({ id: "u", txId: "u", currency: "USD", amountMinor: 50_000, buyer: { country: "United States" } }),
    row({ source: "payout", id: "p", txId: "p" }),
  ]);
  const [head, a, b, c] = out.replace("﻿", "").trimEnd().split("\r\n").map((l) => l.replace(/"[^"]*"/g, (m) => m.replace(/,/g, ";")).split(","));
  const at = (cells: string[], h: string) => cells[head.indexOf(h)];
  assert.deepEqual(head.slice(14), ["paymentType", "channel", "paidState", "cgst", "sgst", "igst", "totalGst", "gstType", "codeApplied", "discountPercent", "discount", "netPayable"]);
  assert.deepEqual(["paymentType", "channel", "paidState", "cgst", "sgst", "igst", "totalGst", "gstType", "codeApplied", "discountPercent", "discount", "netPayable"].map((h) => at(a, h)), ["Internship", "Drive", "Paid", "137.29", "137.29", "0.00", "274.58", "CGST + SGST", "SAVE10", "10", "200.00", "1800.00"]);
  assert.deepEqual([at(b, "gstType"), at(b, "totalGst"), at(b, "currency")], ["Export", "0.00", "USD"]);
  assert.deepEqual([at(c, "gstType"), at(c, "totalGst"), at(c, "codeApplied")], ["", "", ""]);
});
