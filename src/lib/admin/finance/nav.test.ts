import { test } from "node:test";
import assert from "node:assert/strict";

import { FINANCE_NAV, financeBadges, financeCrumbs } from "./nav.ts";

test("the sidebar group lists the seven Finance entries in order", () => {
  assert.deepEqual(
    FINANCE_NAV.map((n) => [n.label, n.href]),
    [
      ["Finance overview", "/admin/finance"],
      ["Candidates", "/admin/finance/candidates"],
      ["Employers", "/admin/finance/employers"],
      ["Colleges", "/admin/finance/colleges"],
      ["Invoices & billing", "/admin/finance/invoices"],
      ["Promo codes", "/admin/promo-codes"],
      ["Reports", "/admin/reports"],
    ],
  );
  assert.deepEqual(FINANCE_NAV.filter((n) => n.badge).map((n) => n.badge), ["candidates", "employers", "colleges"]);
});

test("badges sum the queues behind each section, with a note", () => {
  const b = financeBadges({ payouts: 3, surplus: 2, proRenewals: 4, collegePayouts: 1, candidates: 9, pipeline: 7 });
  assert.deepEqual(b.candidates, { count: 3, note: "3 stipend payouts due" });
  assert.deepEqual(b.employers, { count: 6, note: "2 timesheet surpluses to decide, 4 Pro renewals due" });
  assert.deepEqual(b.colleges, { count: 1, note: "1 withdrawal to pay" });
});

test("a zero or unknown (null) queue shows nothing, never a 0", () => {
  assert.deepEqual(financeBadges({ payouts: 0, surplus: null, proRenewals: null, collegePayouts: null }), {});
  assert.deepEqual(financeBadges({}), {});
  assert.deepEqual(financeBadges({ surplus: 1, proRenewals: null }).employers, { count: 1, note: "1 timesheet surplus to decide" });
});

test("crumbs: Finance > section > view > filters, each linking to the list so far", () => {
  assert.deepEqual(financeCrumbs("overview"), [{ label: "Finance", href: "/admin/finance" }]);
  assert.deepEqual(financeCrumbs("employers"), [
    { label: "Finance", href: "/admin/finance" },
    { label: "Employers", href: "/admin/finance/employers" },
  ]);
  assert.deepEqual(financeCrumbs("employers", "payments", { currency: "USD" }), [
    { label: "Finance", href: "/admin/finance" },
    { label: "Employers", href: "/admin/finance/employers" },
    { label: "Hiring payments", href: "/admin/finance/employers?view=payments" },
    { label: "USD", href: "/admin/finance/employers?view=payments&currency=USD" },
  ]);
  assert.equal(financeCrumbs("invoices").at(-1)?.label, "Invoices & billing");
});

test("crumbs drop unknown filter values and never show a currency on a candidate view", () => {
  const c = financeCrumbs("candidates", "fees", { currency: "USD", route: "promo", channel: "bogus" });
  assert.deepEqual(c.map((x) => x.label), ["Finance", "Candidates", "Activation fees", "Promo code"]);
  assert.equal(c.at(-1)?.href, "/admin/finance/candidates?view=fees&route=promo");
});
