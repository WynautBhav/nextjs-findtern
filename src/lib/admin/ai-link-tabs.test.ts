import assert from "node:assert/strict";
import { test } from "node:test";

import { aiTabRows, handleAiTabExport, type AiTabRow } from "./ai-link-tabs.ts";

const NOW = new Date("2026-11-26T04:30:00Z");
const DAY = 86_400_000;
const ago = (d: number) => new Date(NOW.getTime() - d * DAY);

const row = (id: string, over: Partial<AiTabRow> = {}): AiTabRow => ({
  interviewId: id,
  internId: `u${id}`,
  name: `Cand ${id}`,
  email: `${id}@example.com`,
  phone: "+91 98765 43210",
  status: "pending",
  meetingLink: null,
  createdAt: ago(3),
  updatedAt: ago(3),
  linkSentAt: null,
  paid: true,
  promo: false,
  ...over,
});

const ALL = [
  row("w1", { createdAt: ago(1) }),
  row("w2", { createdAt: ago(5) }),
  row("unpaid", { paid: false }),
  row("s1", { status: "scheduled", meetingLink: "https://app.incruiter.com/i/1", linkSentAt: ago(2), createdAt: ago(4) }),
  row("s2", { status: "scheduled", meetingLink: "https://app.incruiter.com/i/2", linkSentAt: ago(1), createdAt: ago(9) }),
  row("old", { status: "scheduled", meetingLink: "https://app.incruiter.com/i/3", linkSentAt: ago(20) }),
  row("c1", { status: "completed", meetingLink: "https://app.incruiter.com/i/4", linkSentAt: ago(30) }),
  row("gone", { status: "cancelled" }),
];

const deps = (perms: string[] | null = ["interns:read"], rows = ALL) => ({
  session: async () => (perms ? { role: "admin", permissions: perms } : null),
  load: async () => ({ rows, days: 7 }),
  now: () => NOW,
});
const get = (qs: string, d = deps()) => handleAiTabExport(new Request(`http://x/api/admin/ai-interviews/export?${qs}`), d);
const lines = async (res: Response) => (await res.text()).replace(/^﻿/, "").trim().split("\r\n");

test("tabs: every interview is in exactly one tab, and waiting is paid only", () => {
  const t = aiTabRows(ALL, "", NOW, 7);
  assert.deepEqual(t.waiting.map((r) => r.interviewId), ["w2", "w1"]);
  assert.equal(t.unpaid, 1);
  assert.deepEqual(t.sent.map((r) => r.interviewId), ["s1", "s2"]);
  assert.deepEqual(t.completed.map((r) => r.interviewId), ["c1"]);
  assert.deepEqual(t.expired.map((r) => r.interviewId).sort(), ["gone", "old"]);
});

test("export rows are the tab's rows: same order, same search, never another tab", async () => {
  for (const [tab, q] of [["waiting", ""], ["sent", ""], ["completed", ""], ["waiting", "w2"], ["sent", "s1"]] as const) {
    const res = await get(`filter=${tab}&q=${q}`);
    assert.equal(res.status, 200);
    const want = aiTabRows(ALL, q, NOW, 7)[tab].map((r) => r.email);
    const got = (await lines(res)).slice(1).map((l) => l.split(",")[1]);
    assert.deepEqual(got, want, `${tab} q=${q}`);
  }
});

test("export columns are the ones the tab shows; days waiting only on Waiting", async () => {
  const waiting = await lines(await get("filter=waiting"));
  assert.equal(waiting[0], "Candidate,Email,Phone,Applied on,Days waiting,Payment");
  const sent = await lines(await get("filter=sent"));
  assert.equal(sent[0], "Candidate,Email,Phone,Applied on,Payment");
});

test("export names the file and is an attachment", async () => {
  const res = await get("filter=sent");
  assert.match(res.headers.get("content-disposition") ?? "", /^attachment; filename="ai-interviews-link-sent-2026-11-26\.csv"$/);
});

test("export guards a formula in a name", async () => {
  const res = await get("filter=waiting", deps(["interns:read"], [row("x", { name: '=HYPERLINK("http://evil")' })]));
  assert.match(await res.text(), /"'=HYPERLINK/);
});

test("export refuses: no session 401, no interns:read 403, expired or unknown tab 400", async () => {
  assert.equal((await get("filter=waiting", deps(null))).status, 401);
  assert.equal((await get("filter=waiting", deps(["companies:read"]))).status, 403);
  assert.equal((await get("filter=expired")).status, 400);
  assert.equal((await get("filter=nope")).status, 400);
});
