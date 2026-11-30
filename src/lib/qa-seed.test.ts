// The QA seed plan (scripts/qa-seed): no database here. Proves the plan is tagged, deterministic, free of side-effect rows,
// internally consistent (every id it points at exists), and that the real eligibility code gives the verdicts the QA matrix
// promises. The SQL half of the CGPA proof runs inside the seed's own dry run, on the live database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { assertSafeTarget } from "../../scripts/qa-seed/db.mjs";
import { buildPlan, manifestOf, TABLE_ORDER, TAG, TAG_GUARD, uid } from "../../scripts/qa-seed/plan.mjs";
import { parseInviteSheet } from "./college/invite-import.ts";
import { driveMissReason } from "./college/eligibility.ts";
import { parseRoster } from "./college/roster.ts";
import { openStepOf } from "./college/student-readiness.ts";
import { toEmployerProposal } from "./employer-proposal-view.ts";
import type { Proposal } from "./db/schema.ts";

const build = (now = Date.parse("2026-11-30T10:00:00Z"), key = "k".repeat(64)) => buildPlan({ now, seedKey: key, hash: (p: string) => `hash:${p.length}` });
const plan = build();
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const rows = (t: string): Row[] => plan.tables[t];

test("ids are deterministic and unique, and the manifest matches the rows", () => {
  const again = build(Date.parse("2027-01-05T00:00:00Z"), "z".repeat(64));
  assert.deepEqual(manifestOf(again), manifestOf(plan), "ids must not depend on time or seed key");
  for (const t of TABLE_ORDER) {
    const ids = (manifestOf(plan) as Record<string, string[]>)[t];
    assert.equal(new Set(ids).size, ids.length, `${t}: duplicate ids`);
  }
  assert.equal(uid("user", "m-700"), uid("user", "m-700"));
});

test("everything is tagged and nothing can be delivered", () => {
  for (const u of rows("users")) {
    assert.equal(u.last_name, TAG);
    assert.match(u.email, /@example\.invalid$/);
    assert.equal(u.country_code, "+000");
    assert.match(u.phone_number, /^0000\d{6}$/);
    assert.equal(u.email_verified, true);
  }
  for (const t of ["employers", "college_admins", "admins", "contact_messages"]) for (const r of rows(t)) assert.match(String(r.company_email ?? r.email), /@example\.invalid$/, t);
  for (const t of ["colleges", "projects", "college_drives"]) for (const r of rows(t)) assert.ok(JSON.stringify(r).includes(TAG), `${t} row untagged`);
  for (const t of Object.keys(TAG_GUARD)) assert.ok(plan.tables[t]?.length, `${t} has a tag guard but no rows`);
  // The tag lives in the column the cleanup guard reads.
  for (const r of rows("intern_onboarding")) assert.equal(r.extra_data.qaSeed, TAG);
  for (const r of rows("proposals")) assert.equal(r.offer_details.qaSeed, TAG);
  for (const r of rows("notifications")) assert.equal(r.data.qaSeed, TAG);
  for (const r of rows("admin_audit_log")) assert.equal(r.meta.qaSeed, TAG);
  for (const t of ["interviews", "admin_follow_ups", "proposal_withdrawals"]) for (const r of rows(t)) assert.ok(String(r.notes ?? r.note ?? r.reason).includes(TAG), t);
});

test("no payment, order, outbox, push or hired rows; no scheduled meeting within the reminder window", () => {
  assert.deepEqual(TABLE_ORDER.filter((t) => /payment|payout|order|outbox|push|timesheet|wallet|seat|promo|invoice|code/.test(t)), []);
  for (const p of rows("proposals")) assert.ok(["sent", "interview_scheduled", "accepted", "rejected", "withdrawn", "expired"].includes(p.status), p.status);
  assert.ok(rows("proposals").every((p) => p.hired_at === undefined));
  const now = Date.parse("2026-11-30T10:00:00Z");
  for (const i of rows("interviews").filter((r) => r.status === "scheduled")) assert.ok(Date.parse(i.slot1) - now >= 3 * 86_400_000, "scheduled slot too close");
  // Live offers start 14+ days out so the start-day expiry sweep does not flip them.
  for (const p of rows("proposals").filter((r) => ["sent", "interview_scheduled", "accepted"].includes(r.status))) {
    const start = p.offer_details.startDate ?? p.offer_details.fullTimeOffer?.startDate;
    assert.ok(Date.parse(start) - now >= 14 * 86_400_000, `${p.id} starts too soon`);
  }
  for (const m of rows("college_drive_meetings")) assert.ok(Date.parse(m.starts_at) < now, "a call request must not be open");
});

test("every id a row points at is another row of the plan (there are no foreign keys to catch it)", () => {
  const ids = new Set(Object.values(manifestOf(plan)).flat());
  const check = (t: string, col: string, allow: string[] = []) => { for (const r of rows(t)) { const v = r[col]; if (v === null || v === undefined || allow.includes(v)) continue; assert.ok(ids.has(v), `${t}.${col} -> ${v} is not in the plan`); } };
  for (const [t, cols] of Object.entries({
    projects: ["employer_id"], intern_onboarding: ["user_id"], intern_document: ["user_id"], college_memberships: ["user_id", "college_id"], college_presence: ["user_id", "college_id"], user_presence: ["user_id"],
    presence_minutes: ["user_id"], college_drives: ["college_id", "created_by"], college_drive_employers: ["drive_id", "employer_id"], college_drive_shortlist: ["drive_id", "employer_id", "user_id"],
    college_drive_meetings: ["drive_id", "employer_id", "user_id"], proposals: ["employer_id", "intern_id", "project_id", "drive_id", "interview_id"], proposal_withdrawals: ["proposal_id", "by_id"],
    college_nudges: ["college_id", "admin_id", "user_id"], college_admins: ["college_id"], college_roster: ["college_id"], admin_follow_ups: ["admin_id"], admin_audit_log: ["admin_id", "target_id"],
  } as Record<string, string[]>)) for (const c of cols) check(t, c);
  check("interviews", "employer_id", ["admin"]); // the legacy AI employer row
  check("interviews", "intern_id"); check("interviews", "project_id");
  for (const f of rows("admin_follow_ups")) assert.ok(ids.has(f.target_id), "follow-up target");
  for (const n of rows("notifications")) assert.ok(ids.has(n.recipient_id), "notification recipient");
  const uniq = (t: string, c: string) => { const v = rows(t).map((r) => r[c]).filter(Boolean); assert.equal(new Set(v).size, v.length, `${t}.${c} not unique`); };
  uniq("users", "email"); uniq("users", "phone_number"); uniq("employers", "phone_number"); uniq("colleges", "slug"); uniq("colleges", "code"); uniq("intern_onboarding", "aadhaar_number"); uniq("intern_onboarding", "pan_number"); uniq("college_drives", "token_hash");
  uniq("college_roster", "email");
});

test("coverage: colleges, employers, drive stages, statuses and message types the QA matrix promises", () => {
  assert.ok(new Set(rows("colleges").map((c) => c.city)).size >= 3);
  assert.equal(rows("college_admins").length, 3, "one college has no TPO login (B9)");
  const now = Date.parse("2026-11-30T10:00:00Z");
  const stage = (d: Row) => (d.revoked_at && Date.parse(d.revoked_at) <= now ? "revoked" : now < Date.parse(d.starts_at) ? "upcoming" : now >= Date.parse(d.ends_at) ? "ended" : "live");
  assert.deepEqual([...new Set(rows("college_drives").map(stage))].sort(), ["ended", "live", "revoked", "upcoming"]);
  const kinds = new Set(rows("college_drives").map((d) => d.kind));
  assert.ok(kinds.has("full_time") && kinds.has("internship"));
  assert.equal(rows("college_drives").filter((d) => d.eligibility.minCgpa === 0).length, 1);
  assert.equal(rows("college_drives").filter((d) => d.eligibility.minCgpa === undefined).length > 0, true);
  for (const d of rows("college_drives")) for (const k of ["minCgpa", "minScore"]) if (k in d.eligibility) assert.equal(typeof d.eligibility[k], "number", "eligibility numbers must be JSON numbers");
  assert.deepEqual([...new Set(rows("proposals").map((p) => p.status))].sort(), ["accepted", "expired", "interview_scheduled", "rejected", "sent", "withdrawn"]);
  assert.deepEqual([...new Set(rows("proposals").filter((p) => p.status === "expired").map((p) => p.offer_details.expiredReason))].sort(), ["accepted_elsewhere", "admin_closed", "no_reply_past_start", "unpaid_past_start", "withdrawn"]);
  assert.deepEqual([...new Set(rows("college_drive_meetings").map((m) => m.status))].sort(), ["accepted", "cancelled", "declined", "expired", "requested"]);
  assert.deepEqual([...new Set(rows("admin_follow_ups").map((f) => f.status))].sort(), ["call_1", "call_1_undone", "call_2"]);
  assert.deepEqual([...new Set(rows("college_nudges").map((f) => f.kind))].sort(), ["interview", "meeting", "meeting_reminder", "offer", "online", "open_to_work"]);
  const types = new Set(rows("contact_messages").map((m) => m.query_type));
  for (const t of ["general", "hiring", "intern", "college", "employer", "frozen_hire"]) assert.ok(types.has(t), t);
  for (const role of ["intern", "employer", "college"]) assert.ok(rows("contact_messages").some((m) => new RegExp(`userType: ${role}`).test(m.message)), role);
  const ai = rows("interviews").filter((i) => i.employer_id === "admin");
  for (const st of ["waiting", "pending", "scheduled", "sent", "completed", "missed", "cancelled", "no_show", "expired"]) assert.ok(ai.some((i) => i.status === st), st);
  const scores = plan.students.map((s: Row) => s.score);
  assert.ok(scores.includes(0) && scores.includes(null) && scores.some((s: number | null) => s !== null && s > 0 && s < 6) && scores.some((s: number | null) => s !== null && s >= 6 && s < 8) && scores.some((s: number | null) => s !== null && s >= 8));
  // Presence: never online, recent, stale, one table only, show_activity off.
  const college = new Set(rows("college_presence").map((r) => r.user_id)); const user = new Set(rows("user_presence").map((r) => r.user_id));
  const all = rows("users").map((u) => u.id);
  assert.ok(all.some((i) => !college.has(i) && !user.has(i)));
  assert.ok([...college].some((i) => !user.has(i)) && [...user].some((i) => !college.has(i)));
  assert.ok(rows("user_presence").some((r) => r.show_activity === false));
  assert.equal(rows("intern_onboarding").filter((r) => r.user_id === uid("user", "p-two")).length, 2);
});

// What each CGPA student must read as, for each drive, by the real rule (>= inclusive; NULL reads as 0.0).
const stat = (key: string) => plan.students.find((s: Row) => s.key === key)!;
const verdict = (key: string, drive: string) => {
  const s = stat(key); const d = (plan.drives as Record<string, Row>)[drive];
  return driveMissReason(
    { userId: s.id, collegeId: s.collegeId, status: s.claimed ? "claimed" : "verified", leftAt: s.leftDays ? new Date() : null, year: s.year, branch: s.branch, degree: s.degree, cgpa: s.expectCgpa, score: s.score, semester: s.sem },
    { collegeId: d.row.college_id, kind: d.row.kind, eligibility: d.row.eligibility, includeUserIds: d.row.include_user_ids, excludeUserIds: d.row.exclude_user_ids },
  );
};

test("CGPA matrix against drives: >= is inclusive, NULL reads as 0.0", () => {
  const in7 = { "m-700": null, "m-699": "cgpa", "m-690": "cgpa", "m-701": null, "m-750": null, "m-849": null, "m-850": null, "m-920": null, "m-null": "cgpa", "m-zero": "cgpa" } as const;
  for (const [k, want] of Object.entries(in7)) assert.equal(verdict(k, "cgpa-7"), want, `${k} vs 7.00`);
  const in85 = { "m-700": "cgpa", "m-750": "cgpa", "m-849": "cgpa", "m-850": null, "m-920": null, "m-null": "cgpa", "m-zero": "cgpa" } as const;
  for (const [k, want] of Object.entries(in85)) assert.equal(verdict(k, "cgpa-8.5"), want, `${k} vs 8.5`);
  for (const k of ["m-700", "m-699", "m-690", "m-null", "m-zero", "m-920"]) assert.equal(verdict(k, "cgpa-none"), null, `${k} with no cut-off`);
  for (const k of ["m-700", "m-699", "m-null", "m-zero", "m-920"]) assert.equal(verdict(k, "cgpa-0"), null, `${k} vs min 0 (NULL passes, 0.0 passes)`);
  // Raw edge values, as the college SQL reads them.
  assert.equal(stat("e-6995").expectCgpa, 7); assert.equal(verdict("e-6995", "cgpa-7"), null);
  assert.equal(stat("e-7996").expectCgpa, 8);
  for (const k of ["e-slash", "e-space", "e-legacy"]) assert.equal(stat(k).expectCgpa, null);
});

test("compound failures at CGPA 8.8 each name their own first failing rule", () => {
  const want = { "c88-ok": null, "c88-degree": "degree", "c88-year": "year", "c88-both": "year", "c88-unverified": "unverified", "c88-left": "left", "c88-excluded": "excluded", "c88-final": "year" } as const;
  for (const [k, w] of Object.entries(want)) assert.equal(verdict(k, "compound-8.8"), w, k);
  assert.equal(verdict("m-849", "compound-8.8"), "cgpa", "8.49 is below 8.5 even with year and degree right");
  assert.equal(verdict("c88-ok", "ft-live"), "not_final_year");
  assert.equal(verdict("c88-final", "ft-live"), null);
  assert.equal(verdict("m-690", "hand-picks"), null, "a hand-picked 6.90 passes a 9.5 cut-off");
  assert.equal(verdict("c88-unverified", "hand-picks"), null, "the college vouches for an unverified hand-pick");
  assert.equal(verdict("m-920", "hand-picks"), "cgpa");
});

test("the pipeline states read as the QA matrix says (employer pool readiness, first reason wins)", () => {
  const camel = (r: Row) => ({ userId: r.user_id, pinCode: r.pin_code, state: r.state, city: r.city, aadhaarNumber: r.aadhaar_number, panNumber: r.pan_number, bio: r.bio, experienceJson: r.experience_json, skills: r.skills, locationTypes: r.location_types, preferredLocations: r.preferred_locations, hasLaptop: r.has_laptop, previewSummary: r.preview_summary, extraData: r.extra_data });
  const step = (k: string) => openStepOf(camel(rows("intern_onboarding").find((r) => r.id === uid("onboarding", k))!) as never, { hasPanImage: true, hasPhoto: true, hasAadhaarImage: false } as never);
  for (const s of plan.students) {
    const r = step(s.key);
    if (s.key === "p-incomplete") assert.notEqual(r.openStep, null, "p-incomplete must be incomplete");
    else if (s.key === "e-slash") assert.equal(r.openStep, 1, "8.5/10 is rejected by the Academics step");
    else assert.equal(r.openStep, null, `${s.key} must be a complete profile`);
  }
});

test("intern pay never reaches an employer view", () => {
  const withStipend = rows("proposals").filter((p) => p.offer_details.internStipendMonthly !== undefined);
  assert.ok(withStipend.length >= 8, "internship offers carry the intern-only stipend");
  for (const p of rows("proposals")) {
    const shown = toEmployerProposal({ id: p.id, employerId: p.employer_id, internId: p.intern_id, offerDetails: p.offer_details, status: p.status } as unknown as Proposal);
    assert.equal((shown.offerDetails as Row).internStipendMonthly, undefined);
    assert.equal(JSON.stringify(shown).includes("internStipendMonthly"), false);
    assert.equal("completionBonusAt" in shown, false);
  }
  assert.ok(rows("proposals").every((p) => p.completion_bonus_at === undefined && p.completion_bonus_by === undefined));
});

test("the CSV samples are accepted by the real import parsers", () => {
  const roster = parseRoster(readFileSync(new URL("../../scripts/qa-seed/sample-roster.csv", import.meta.url), "utf8"));
  assert.deepEqual(roster.errors, []);
  assert.equal(roster.rows.length, 5);
  for (const r of roster.rows) assert.match(r.email, /^qa-seed-2026-11\..+@example\.invalid$/);
  const invites = parseInviteSheet(readFileSync(new URL("../../scripts/qa-seed/sample-employer-invites.csv", import.meta.url), "utf8"));
  assert.deepEqual(invites.errors, []);
  assert.equal(invites.rows.length, 3);
});

test("the target gate refuses everything but the one Supabase project", () => {
  const ref = "abcdefghijklmnopqrst";
  const good = `postgresql://postgres.${ref}:pw@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres`;
  assert.equal(assertSafeTarget(good, ref).host, "supabase");
  assert.throws(() => assertSafeTarget("postgresql://u:p@147.93.27.44:5432/findtern", ref), /bare IP/);
  assert.throws(() => assertSafeTarget("postgresql://u:p@127.0.0.1:5435/x", ref), /bare IP/);
  assert.throws(() => assertSafeTarget("postgresql://u:p@example.com:5432/x", ref), /not a Supabase/);
  assert.throws(() => assertSafeTarget(good, "zzzzzzzzzzzzzzzzzzzz"), /not the expected one/);
  assert.throws(() => assertSafeTarget(good, undefined as unknown as string), /--expect-ref/);
  assert.throws(() => assertSafeTarget(good.replace("ap-southeast-1", "us-east-1"), ref), /ap-southeast-1/);
  assert.throws(() => assertSafeTarget("not a url", ref), /does not parse/);
  // The refusal text never contains the password.
  try { assertSafeTarget("postgresql://u:topsecret@147.93.27.44:5432/x", ref); } catch (e) { assert.equal(String((e as Error).message).includes("topsecret"), false); }
});
