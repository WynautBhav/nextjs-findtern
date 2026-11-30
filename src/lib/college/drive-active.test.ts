import assert from "node:assert/strict";
import test from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";

import { driveActiveSql, isDriveActive } from "./drive-active.ts";
import { driveWindow } from "./access.ts";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const at = (h: number) => new Date(NOW + h * 3_600_000);

test("B14: active = live or upcoming; ended and revoked drives are not", () => {
  assert.equal(isDriveActive({ endsAt: at(5), revokedAt: null }, NOW), true, "live");
  assert.equal(isDriveActive({ endsAt: at(500), revokedAt: null }, NOW), true, "upcoming or long");
  assert.equal(isDriveActive({ endsAt: at(-1), revokedAt: null }, NOW), false, "ended");
  assert.equal(isDriveActive({ endsAt: at(0), revokedAt: null }, NOW), false, "ends this instant");
  assert.equal(isDriveActive({ endsAt: at(5), revokedAt: at(-1) }, NOW), false, "revoked");
  assert.equal(isDriveActive({ endsAt: at(5), revokedAt: at(1) }, NOW), true, "revoked later is open now");
});

test("B14: the JS form agrees with the drive window for every state", () => {
  const cases = [
    { startsAt: at(-5), endsAt: at(5), revokedAt: null },
    { startsAt: at(2), endsAt: at(9), revokedAt: null },
    { startsAt: at(-9), endsAt: at(-2), revokedAt: null },
    { startsAt: at(-5), endsAt: at(5), revokedAt: at(-1) },
    { startsAt: at(2), endsAt: at(9), revokedAt: at(-1) },
  ];
  for (const d of cases) {
    const w = driveWindow(d, NOW);
    assert.equal(isDriveActive(d, NOW), w === "live" || w === "upcoming", JSON.stringify(d));
  }
});

test("B14: the SQL form is the same condition, on the alias given", () => {
  const q = new PgDialect().sqlToQuery(driveActiveSql("d"));
  assert.equal(q.sql, "((d.revoked_at IS NULL OR d.revoked_at > now()) AND d.ends_at > now())");
  assert.throws(() => driveActiveSql("d; drop table x"));
});
