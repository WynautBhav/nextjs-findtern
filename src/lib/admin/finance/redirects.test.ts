import { test } from "node:test";
import assert from "node:assert/strict";

import { LEGACY_FINANCE_ROUTES } from "./contract.ts";
import { legacyFinanceRedirects } from "./redirects.ts";

test("every legacy row makes exactly one permanent redirect to its destination", () => {
  const out = legacyFinanceRedirects();
  assert.equal(out.length, LEGACY_FINANCE_ROUTES.length);
  for (const row of LEGACY_FINANCE_ROUTES) {
    const hits = out.filter((r) => r.source === row.from && (row.tab ? r.has?.[0]?.value === row.tab : !r.has));
    assert.equal(hits.length, 1, `${row.from} ${row.tab ?? ""}`);
    assert.equal(hits[0].destination, row.to);
    assert.equal(hits[0].permanent, true);
  }
});

test("a tab entry matches ?tab= on the query and sits before the generic entry of its path", () => {
  const out = legacyFinanceRedirects();
  const bonuses = out.find((r) => r.source === "/admin/payouts" && r.has);
  assert.deepEqual(bonuses?.has, [{ type: "query", key: "tab", value: "payouts" }]);
  for (const src of new Set(out.map((r) => r.source))) {
    const own = out.filter((r) => r.source === src);
    const firstGeneric = own.findIndex((r) => !r.has);
    assert.ok(own.slice(firstGeneric).every((r) => !r.has), `${src}: tab entries first`);
  }
  assert.ok(out.findIndex((r) => !r.has) > out.map((r) => !!r.has).lastIndexOf(true), "all tab entries come first");
});

test("the old Billing › Employer tab still opens the payments list, not the new Employers dashboard", () => {
  const row = LEGACY_FINANCE_ROUTES.find((r) => r.from === "/admin/billing" && r.tab === "employer");
  assert.equal(row?.to, "/admin/finance/employers?view=payments");
});
