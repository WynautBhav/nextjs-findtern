import assert from "node:assert/strict";
import { test } from "node:test";

import { allows, requiredPermissions } from "./permissions.ts";

const WRITE = ["POST", "PUT", "PATCH", "DELETE"];

test("every money mutation under /api/admin/orders, /transactions and /refunds needs transactions:write", () => {
  for (const path of ["/api/admin/orders/order_1/received", "/api/admin/orders/order_1/resend-invoice", "/api/admin/transactions", "/api/admin/refunds", "/api/admin/refunds/r1/initiate"]) {
    for (const m of WRITE) assert.deepEqual(requiredPermissions(path, m), ["transactions:write"], `${m} ${path}`);
  }
});

test("reading orders, transactions, refunds and the payments export needs transactions:read", () => {
  for (const path of ["/admin/orders", "/admin/transactions", "/admin/refunds", "/api/admin/orders", "/api/admin/refunds"]) {
    assert.deepEqual(requiredPermissions(path, "GET"), ["transactions:read"], path);
  }
});

test("a read-only finance role can look but not resend an invoice or initiate a refund", () => {
  const readOnly = ["transactions:read", "dashboard:read"] as never;
  assert.equal(allows(readOnly, requiredPermissions("/api/admin/orders/o/resend-invoice", "POST")), false);
  assert.equal(allows(readOnly, requiredPermissions("/api/admin/refunds/r/initiate", "POST")), false);
  assert.equal(allows(readOnly, requiredPermissions("/admin/orders", "GET")), true);
});

test("a role with no money permission cannot open the money pages", () => {
  const none = ["interns:read"] as never;
  for (const path of ["/admin/orders", "/admin/transactions", "/admin/refunds"]) assert.equal(allows(none, requiredPermissions(path, "GET")), false, path);
});

test("Billing: reading lists and invoices needs transactions:read, logging or editing a stipend needs transactions:write", () => {
  assert.deepEqual(requiredPermissions("/admin/billing", "GET"), ["transactions:read"]);
  for (const path of ["/api/admin/billing/records", "/api/admin/billing/invoice", "/api/admin/billing/candidates"]) {
    assert.deepEqual(requiredPermissions(path, "GET"), ["transactions:read"], path);
  }
  for (const path of ["/api/admin/billing/stipends", "/api/admin/billing/stipends/p1"]) {
    for (const m of WRITE) assert.deepEqual(requiredPermissions(path, m), ["transactions:write"], `${m} ${path}`);
  }
  const readOnly = ["transactions:read", "dashboard:read"] as never;
  assert.equal(allows(readOnly, requiredPermissions("/api/admin/billing/stipends", "POST")), false);
  assert.equal(allows(readOnly, requiredPermissions("/admin/billing", "GET")), true);
  assert.equal(allows(["interns:read"] as never, requiredPermissions("/admin/billing", "GET")), false);
});

test("Finance documents: the render route and the CSV export need transactions:read (admin only, no write path)", () => {
  for (const path of ["/api/admin/finance/document", "/api/admin/finance/documents/export"]) {
    assert.deepEqual(requiredPermissions(path, "GET"), ["transactions:read"], path);
    assert.equal(allows(["interns:read"] as never, requiredPermissions(path, "GET")), false, path);
  }
});

test("GST credit notes: reading needs transactions:read, issuing or voiding one needs transactions:write", () => {
  assert.deepEqual(requiredPermissions("/admin/credit-notes", "GET"), ["transactions:read"]);
  for (const path of ["/api/admin/credit-notes", "/api/admin/credit-notes/cn1/void"]) {
    for (const m of WRITE) assert.deepEqual(requiredPermissions(path, m), ["transactions:write"], `${m} ${path}`);
  }
  const readOnly = ["transactions:read"] as never;
  assert.equal(allows(readOnly, requiredPermissions("/api/admin/credit-notes", "POST")), false);
  assert.equal(allows(["interns:write"] as never, requiredPermissions("/admin/credit-notes", "GET")), false);
});
