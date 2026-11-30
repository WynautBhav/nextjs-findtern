import assert from "node:assert/strict";
import test from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";

import { revokeDriveLink } from "./link.ts";

test("B17: revoking only touches a drive that is not revoked yet, so a second DELETE cannot move revoked_at", async () => {
  let set: Record<string, unknown> | null = null;
  let where: SQL | undefined;
  const tx = { update: () => ({ set: (v: Record<string, unknown>) => ((set = v), { where: (w: SQL) => ((where = w), Promise.resolve()) }) }) };
  const now = new Date("2026-11-30T10:00:00Z");
  await revokeDriveLink(tx as never, "drive-1", now);
  assert.equal((set as unknown as { revokedAt: Date }).revokedAt, now);
  assert.equal((set as unknown as { linkKey: unknown }).linkKey, null);
  const q = new PgDialect().sqlToQuery(where!);
  assert.match(q.sql, /"id" = \$1/);
  assert.match(q.sql, /"revoked_at" is null/);
  assert.deepEqual(q.params, ["drive-1"]);
});
