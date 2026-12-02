import assert from "node:assert/strict";
import { test } from "node:test";

import { toCsv } from "../csv.ts";
import {
  PAYMENT_COLUMN_KEYS,
  PAYMENT_CSV_COLUMNS,
  PAYMENT_HEADER,
  parsePaymentFilters,
  paymentsView,
  upcomingLabel,
  type PaidItem,
  type Person,
  type UpcomingItem,
} from "./intern-payments.ts";

const people: Person[] = [
  { internId: "abhinav", name: "Abhinav", email: "abhinav@x.in", promo: null },
  { internId: "romil", name: "Romil", email: "romil@x.in", promo: "NEW25" },
  { internId: "sana", name: "Sana Kapoor", email: "sana@x.in", promo: null },
  { internId: "new", name: "Newbie", email: "new@x.in", promo: "FIRST" },
];

const paid = (o: Partial<PaidItem> & Pick<PaidItem, "id" | "internId" | "kind" | "amountMinor">): PaidItem => ({ paidAt: "2026-11-20T06:30:00.000Z", referenceId: null, ...o });

const items: PaidItem[] = [
  paid({ id: "r1", internId: "abhinav", kind: "guarantee_refund", amountMinor: 249_900, referenceId: "RFQ12345" }),
  paid({ id: "s1", internId: "romil", kind: "stipend", amountMinor: 1_600_000, paidAt: "2026-10-20T06:30:00.000Z", referenceId: "RF-10001" }),
  paid({ id: "s2", internId: "romil", kind: "stipend", amountMinor: 1_600_000, referenceId: "RF-21377" }),
  paid({ id: "b1", internId: "romil", kind: "completion_bonus", amountMinor: 200_000, paidAt: "2026-09-01T06:30:00.000Z", referenceId: "BON-1" }),
  paid({ id: "p1", internId: "sana", kind: "payroll", amountMinor: 8_000_000, paidAt: "2026-11-25T06:30:00.000Z", referenceId: "PAY-9" }),
  paid({ id: "p2", internId: "sana", kind: "payroll", amountMinor: 8_000_000, paidAt: "2026-10-25T06:30:00.000Z", referenceId: "PAY-8" }),
  paid({ id: "r2", internId: "sana", kind: "refund", amountMinor: 118_000, paidAt: "2026-08-01T06:30:00.000Z", referenceId: "rfnd_9" }),
];
const upcoming: UpcomingItem[] = [
  { id: "u1", internId: "romil", kind: "stipend", amountMinor: 1_600_000, scheduledFor: "2026-12-20", proposalId: "pr1", offer: "internship" },
  { id: "u2", internId: "romil", kind: "completion_bonus", amountMinor: 200_000, scheduledFor: "2026-12-05", proposalId: "pr1", offer: "internship" },
  { id: "u3", internId: "new", kind: "stipend", amountMinor: 900_000, scheduledFor: "2026-12-10", proposalId: "pr9", offer: "fulltime" },
];
const input = { paid: items, upcoming, people };
const none = parsePaymentFilters({});
const sum = (rows: { totalMinor: number }[]) => rows.reduce((n, r) => n + r.totalMinor, 0);

test("parsePaymentFilters keeps only known type and status, and cleans the search", () => {
  assert.deepEqual(parsePaymentFilters({ type: "stipend", status: "pending", q: " rom\u0000il " }), { type: "stipend", status: "pending", q: "romil" });
  assert.deepEqual(parsePaymentFilters({ type: "bogus", status: "completed" }), { q: "" });
  assert.equal(parsePaymentFilters({ type: "bonus" }).type, "bonus");
});

test("one row per candidate: totals, last payment, category, promo, upcoming (the owner's two sketch rows)", () => {
  const { rows } = paymentsView(input, none);
  assert.deepEqual(rows.map((r) => r.internId), ["sana", "abhinav", "romil"], "newest last payment first; a candidate with only an upcoming payment is not in the history");
  const abhinav = rows.find((r) => r.internId === "abhinav")!;
  assert.equal(abhinav.totalMinor, 249_900);
  assert.equal(abhinav.lastMinor, 249_900);
  assert.equal(abhinav.category, "Guarantee refund");
  assert.equal(abhinav.lastReference, "RFQ12345");
  assert.equal(abhinav.upcoming, null);
  assert.equal(abhinav.promo, null);
  const romil = rows.find((r) => r.internId === "romil")!;
  assert.equal(romil.totalMinor, 1_600_000 + 1_600_000 + 200_000);
  assert.equal(romil.lastMinor, 1_600_000);
  assert.equal(romil.category, "Stipend");
  assert.equal(romil.lastReference, "RF-21377");
  assert.equal(romil.promo, "NEW25");
  assert.equal(romil.upcoming?.scheduledFor, "2026-12-05", "the earliest pending payment is the upcoming one");
  assert.equal(rows.find((r) => r.internId === "sana")!.category, "Payroll salary");
});

test("the strip reconciles: Total paid = Refunds + Stipends + Payroll paid + Completion bonuses, and equals the sum of the rows", () => {
  const { strip, rows } = paymentsView(input, none);
  assert.deepEqual(strip, { total: 249_900 + 3_200_000 + 200_000 + 16_000_000 + 118_000, refund: 249_900 + 118_000, stipend: 3_200_000, payroll: 16_000_000, bonus: 200_000 });
  assert.equal(strip.total, strip.refund + strip.stipend + strip.payroll + strip.bonus);
  assert.equal(strip.total, sum(rows));
});

test("a type filter keeps candidates with a payment of that type, and the columns follow it", () => {
  const { rows, strip } = paymentsView(input, parsePaymentFilters({ type: "refund" }));
  assert.deepEqual(rows.map((r) => r.internId).sort(), ["abhinav", "sana"]);
  const sana = rows.find((r) => r.internId === "sana")!;
  assert.equal(sana.totalMinor, 118_000, "Total payments is that type's sum only");
  assert.equal(sana.lastMinor, 118_000);
  assert.equal(sana.category, "Refund");
  assert.equal(sana.lastReference, "rfnd_9");
  assert.equal(sum(rows), strip.refund, "the selected figure is the sum of the whole list");
  // The other figures stay what clicking them would show: they ignore the type filter.
  assert.equal(strip.stipend, 3_200_000);
  for (const t of ["stipend", "payroll", "bonus"] as const) {
    assert.equal(sum(paymentsView(input, parsePaymentFilters({ type: t })).rows), strip[t], t);
  }
});

test("a type with no payments is an empty list with a real zero", () => {
  const view = paymentsView({ ...input, paid: items.filter((i) => i.kind !== "payroll") }, parsePaymentFilters({ type: "payroll" }));
  assert.equal(view.rows.length, 0);
  assert.equal(view.strip.payroll, 0);
});

test("status=pending lists candidates with an upcoming payment of that type, soonest first, first-timers included", () => {
  const all = paymentsView(input, parsePaymentFilters({ status: "pending" }));
  assert.deepEqual(all.rows.map((r) => r.internId), ["romil", "new"]);
  const stipends = paymentsView(input, parsePaymentFilters({ status: "pending", type: "stipend" }));
  assert.deepEqual(stipends.rows.map((r) => r.internId), ["new", "romil"]);
  const newbie = stipends.rows[0];
  assert.equal(newbie.totalMinor, 0, "nothing paid yet is a real zero");
  assert.equal(newbie.lastMinor, null);
  assert.equal(newbie.category, null);
  assert.equal(newbie.upcoming?.id, "u3");
  assert.equal(stipends.rows[1].upcoming?.id, "u1", "Romil's upcoming under the stipend type is the stipend, not the earlier bonus");
  const bonuses = paymentsView(input, parsePaymentFilters({ status: "pending", type: "bonus" }));
  assert.deepEqual(bonuses.rows.map((r) => r.internId), ["romil"]);
  assert.equal(paymentsView(input, parsePaymentFilters({ status: "pending", type: "refund" })).rows.length, 0);
});

test("search matches name, email and any payment reference", () => {
  assert.deepEqual(paymentsView(input, parsePaymentFilters({ q: "sana kap" })).rows.map((r) => r.internId), ["sana"]);
  assert.deepEqual(paymentsView(input, parsePaymentFilters({ q: "romil@x" })).rows.map((r) => r.internId), ["romil"]);
  assert.deepEqual(paymentsView(input, parsePaymentFilters({ q: "RFQ12345" })).rows.map((r) => r.internId), ["abhinav"]);
  assert.deepEqual(paymentsView(input, parsePaymentFilters({ q: "rf-10001" })).rows.map((r) => r.internId), ["romil"]);
  // The strip follows the search.
  assert.equal(paymentsView(input, parsePaymentFilters({ q: "sana" })).strip.total, 16_118_000);
});

test("upcoming pay type is said in words: internship offer or FTE offer", () => {
  assert.equal(upcomingLabel({ kind: "stipend", offer: "internship" }), "Pay against internship offer");
  assert.equal(upcomingLabel({ kind: "stipend", offer: "fulltime" }), "Pay against FTE offer");
  assert.equal(upcomingLabel({ kind: "completion_bonus", offer: "internship" }), "Completion bonus against internship offer");
  assert.equal(upcomingLabel({ kind: "stipend", offer: null }), "Stipend");
});

test("the CSV has exactly the on-screen columns in the sketch order, and the rows of the list", () => {
  assert.deepEqual(PAYMENT_COLUMN_KEYS.map((k) => PAYMENT_HEADER[k]), [
    "Name", "Total payments", "Last paid amount", "Category", "Last payment date", "Upcoming payment", "Candidate promo used", "Upcoming pay types", "Upcoming pay date", "Last payment reference ID",
  ]);
  assert.deepEqual(PAYMENT_CSV_COLUMNS.map((c) => c.header), PAYMENT_COLUMN_KEYS.map((k) => PAYMENT_HEADER[k]));
  const { rows } = paymentsView(input, none);
  const lines = toCsv(rows, PAYMENT_CSV_COLUMNS).replace("﻿", "").trim().split("\r\n");
  assert.equal(lines.length, rows.length + 1);
  assert.equal(lines[2], "Abhinav,2499.00,2499.00,Guarantee refund,2026-11-20,,,,,RFQ12345");
  assert.equal(lines[3], "Romil,34000.00,16000.00,Stipend,2026-11-20,2000.00,NEW25,Completion bonus against internship offer,2026-12-05,RF-21377");
});
