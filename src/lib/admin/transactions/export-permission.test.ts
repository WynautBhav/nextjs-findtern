import assert from "node:assert/strict";
import { test } from "node:test";

import { allows, requiredPermissions } from "../permissions.ts";

test("the Transactions CSV is a read: transactions:read opens it, a role without it cannot", () => {
  assert.deepEqual(requiredPermissions("/api/admin/transactions/export", "GET"), ["transactions:read"]);
  assert.equal(allows(["transactions:read"], requiredPermissions("/api/admin/transactions/export", "GET")), true);
  assert.equal(allows(["reports:read"], requiredPermissions("/api/admin/transactions/export", "GET")), false);
  assert.equal(allows([], requiredPermissions("/api/admin/transactions/export", "GET")), false);
});
