import assert from "node:assert/strict";
import { test } from "node:test";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

import { AI_CLOSED_STATUSES, aiStatusCase, aiStatusOf, aiTabOf, type AiExpiryInput } from "./ai-interview-expiry.ts";

const SENT = new Date("2026-11-01T10:00:00Z");
const DAY = 86_400_000;
const link = "https://app.incruiter.com/i/1";
const row = (over: Partial<AiExpiryInput> = {}): AiExpiryInput => ({ status: "scheduled", meetingLink: link, linkSentAt: SENT, updatedAt: SENT, ...over });
const at = (days: number) => new Date(SENT.getTime() + days * DAY);

test("no AI interview row: a Findtern score proves the interview, otherwise not applied", () => {
  assert.equal(aiStatusOf(null, true, at(1), 7), "completed");
  assert.equal(aiStatusOf(null, false, at(1), 7), "not_applied");
});

test("a Findtern score above 0 counts as completed whatever the latest row says (owner decision, old behaviour)", () => {
  for (const status of ["missed", "cancelled", "no_show", "waiting", "scheduled", "completed"]) for (const meetingLink of [null, link]) for (const d of [0, 30]) {
    assert.equal(aiStatusOf(row({ status, meetingLink }), true, at(d), 7), "completed", `${status}/${meetingLink}/${d}d`);
  }
});

test("missed, cancelled and no-show read Expired, even when a score exists (the AI Interviews page's meaning)", () => {
  for (const status of ["missed", "cancelled", "canceled", "no_show"]) assert.equal(aiStatusOf(row({ status, meetingLink: null }), false, at(1), 7), "expired", status);
});

// Owner, 30 Nov 2026: "AI interview sent = AI interview scheduled". Students only apply; there is no booking step.
test("a link older than the expiry days reads Expired, a younger one Sent; a scheduled row is Sent too", () => {
  assert.equal(aiStatusOf(row({ status: "waiting" }), false, at(7), 7), "expired");
  assert.equal(aiStatusOf(row({ status: "waiting" }), false, at(6), 7), "sent");
  assert.equal(aiStatusOf(row({ status: "scheduled" }), false, at(2), 7), "sent");
  assert.equal(aiStatusOf(row({ status: "scheduled", meetingLink: null }), false, at(2), 7), "applied");
  assert.equal(aiStatusOf(row({ status: "waiting", meetingLink: null }), false, at(30), 7), "applied");
  assert.equal(aiStatusOf(row({ status: "completed" }), false, at(400), 7), "completed");
});

test("every status agrees with the AI Interviews tab of the same row (20+ rows)", () => {
  const statuses = ["waiting", "pending", "scheduled", "sent", "expired", "completed", "missed", "cancelled", "canceled", "no_show", "Completed", "MISSED"];
  let n = 0;
  for (const status of statuses) for (const meetingLink of [null, "", "  ", link]) for (const days of [0, 3, 8]) {
    const r = row({ status, meetingLink });
    const tab = aiTabOf(r, at(days), 7);
    const s = aiStatusOf(r, false, at(days), 7);
    const ok = { completed: ["completed"], expired: ["expired"], sent: ["sent"], waiting: ["applied"] }[tab];
    assert.ok(ok.includes(s), `${status}/${meetingLink}/${days}d: tab ${tab} vs status ${s}`);
    n++;
  }
  assert.ok(n >= 20);
});

test("the SQL twin has the same branches, the same closed list and the same expiry rule", () => {
  const f = { id: sql`ID`, status: sql`STATUS`, link: sql`LINK`, linkAt: sql`LINKAT`, hasScore: sql`SCORE` };
  const q = new PgDialect().sqlToQuery(aiStatusCase(f, 7));
  const text = q.sql.replace(/\s+/g, " ");
  assert.match(text, /^\(CASE WHEN SCORE THEN 'completed' WHEN ID IS NULL THEN 'not_applied' WHEN STATUS = 'completed'/);
  assert.match(text, /WHEN STATUS = 'completed' THEN 'completed'/);
  assert.match(text, /WHEN STATUS IN \(\$\d(, \$\d)*\) THEN 'expired'/);
  assert.deepEqual(q.params.slice(0, AI_CLOSED_STATUSES.length), [...AI_CLOSED_STATUSES]);
  assert.match(text, /WHEN LINK AND LINKAT \+ make_interval\(days => \$\d::int\) <= \(now\(\) AT TIME ZONE 'UTC'\) THEN 'expired'/);
  assert.match(text, /THEN 'expired' WHEN LINK THEN 'sent' ELSE 'applied' END/);
  assert.doesNotMatch(text, /'scheduled'/);
  assert.equal(q.params.at(-1), 7);
});

test("master data's AI filter offers only statuses the shared rule produces, Expired included", async () => {
  const { STUDENT_FILTERS } = await import("./master-data-pure.ts");
  const f = STUDENT_FILTERS.find((x) => x.key === "ai")!;
  const produced = new Set<string>([aiStatusOf(null, false, at(0), 7), aiStatusOf(null, true, at(0), 7)]);
  for (const status of ["completed", "missed", "scheduled", "waiting"]) for (const meetingLink of [null, link]) for (const d of [0, 9]) produced.add(aiStatusOf(row({ status, meetingLink }), false, at(d), 7));
  const offered = f.options([]).map((o) => o.value);
  assert.deepEqual([...offered].sort(), [...produced].sort());
  assert.equal(f.test({ aiStatus: "expired" } as never, "expired"), true);
});
