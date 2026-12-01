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
  assert.equal(lines[0], "id,date,time,description,companyName,internName,type,amount,currency,status,paymentMethod,referenceId,source,createdAt");
  assert.equal(lines.length, 3);
  // Company has a comma, so it is quoted; the time is IST (02:00 on 5 Nov), not UTC.
  assert.equal(lines[1], 'order_AbC123,05/11/2026,02:00:00 am,Employer payment,"Acme, Inc",,credit,2249.1,INR,completed,RAZORPAY,pay_XyZ,employer,2026-11-04T20:30:00.000Z');
  assert.equal(lines[2], "p2,05/11/2026,02:00:00 am,Intern payout,,Asha Rao,debit,5000,INR,pending,BANK,,payout,2026-11-04T20:30:00.000Z");
});

test("a company name that looks like a formula cannot run in the spreadsheet", () => {
  const out = txCsv([row({ company: '=HYPERLINK("http://x","go")' })]);
  assert.match(out, /"'=HYPERLINK/);
});
