import test from "node:test";
import assert from "node:assert/strict";

import { diffFields } from "./audit.ts";
import { actorLabel, auditActionLabel, describeAudit, describeAuditItems, describeTarget, emptyNames } from "./audit-details.ts";

const names = emptyNames();
names.intern.set("i1", "Sana Kapoor");
names.company.set("c1", "Acme Pvt Ltd");
names.college.set("col1", "Manipal University");
names.role.set("fb2_viewer", "Viewer");
names.role.set("exec_sales", "Sales");
names.admin.set("a1", "Priya Nair");
names.promo.set("pr1", "FB1INT10");
names.collegeAdmin.set("o1", "Asha Rao (asha@manipal.test)");

test("diffFields keeps only what changed; dates compare as instants, undefined is skipped", () => {
  const d = new Date("2026-11-05T00:00:00.000Z");
  assert.deepEqual(
    diffFields({ description: "a", isActive: true, validFrom: d, note: null }, { description: "b", isActive: true, validFrom: new Date(d), note: undefined, extra: 1 }),
    { description: { from: "a", to: "b" }, extra: { from: null, to: 1 } },
  );
  assert.deepEqual(diffFields({ tags: ["a"] }, { tags: ["a"] }), {});
});

test("an edit shows only the changed fields as field: old → new", () => {
  const out = describeAudit("promo.update", { code: "FB1INT10", discountType: "fixed", changes: { description: { from: "Old", to: "New" }, discountValue: { from: 100000, to: 150000 }, isActive: { from: true, to: false } } });
  assert.equal(out, "Description: Old → New · Discount: ₹1,000 → ₹1,500 · Active: yes → no");
  assert.equal(describeAudit("promo.update", { code: "X", changes: {} }), "No fields changed");
  assert.equal(describeAudit("promo.update", { discountType: "percentage", changes: { discountValue: { from: 10, to: 15 } } }), "Discount: 10% → 15%");
});

test("older rows without a diff list the field names", () => {
  assert.equal(describeAudit("promo.update", { code: "X", fields: ["description", "maxUsages"] }), "Changed: description, max uses");
});

test("role keys show the role's display name, money is ₹ with Indian commas", () => {
  assert.equal(describeAudit("staff.update", { role: { from: "fb2_viewer", to: "exec_sales" } }, names), "Role: Viewer → Sales");
  assert.equal(describeAudit("staff.create", { name: "Asha", role: "exec_sales" }, names), "Name: Asha · Role: Sales");
  assert.equal(describeAudit("staff.update", { credentialsReset: true }), "Password reset: yes");
  assert.equal(describeAudit("payout.mark_paid", { internId: "i1", amountMinor: 300000, referenceId: "UTR-1" }, names), "Candidate: Sana Kapoor · Amount: ₹3,000 · Reference: UTR-1");
  assert.equal(describeAudit("intern.marked_completed", { proposalId: "09a0510b-1111-2222-3333-444455556666", bonusMinor: 1234567 }), "Proposal: 09a0510b · Bonus: ₹12,345.67");
  assert.equal(describeAudit("settings.update", { value: { from: 49900, to: 59900 } }), "Value: ₹499 → ₹599");
  assert.equal(describeAudit("college.password_reset", { collegeId: "col1", email: "t@x.in" }, names), "College: Manipal University · Email: t@x.in");
  assert.equal(describeAudit("x.y", { employerId: "gone-id" }, names), "Company: gone-id");
});

test("list edits show what was added and removed", () => {
  assert.equal(describeAudit("role.update", { changes: { permissions: { from: ["a", "b"], to: ["b", "c"] } } }), "Permissions: added c; removed a");
  assert.equal(describeAudit("role.update", { changes: { permissions: { from: ["a"], to: ["a"] } } }), "No fields changed");
});

test("exports read as 'Exported N rows of <type>', never the filters", () => {
  assert.equal(describeAudit("export.interns", { rows: 153, columns: ["name"], filters: { q: "x" }, fullAccountNumbers: false }), "Exported 153 rows of candidates");
  assert.equal(describeAudit("export.interns", { rows: 1, fullAccountNumbers: true }), "Exported 1 row of candidates · full account numbers included");
  assert.equal(describeAudit("export.payouts", { view: "dues", rows: 4 }), "Exported 4 rows of employer dues");
  assert.equal(describeAudit("export.payouts", { view: "payouts", rows: 9 }), "Exported 9 rows of payouts");
  assert.equal(describeAudit("export.users", { rows: 2 }), "Exported 2 rows of registered users");
  assert.equal(describeAudit("export.hired", { rows: 3 }), "Exported 3 rows of hired candidates");
});

test("an older payout export logged as a candidates export is labelled by its type", () => {
  const meta = { rows: 152, filters: { entity: "payouts" }, fullAccountNumbers: false };
  assert.equal(auditActionLabel("export.interns", meta), "Exported payouts");
  assert.equal(describeAudit("export.interns", meta), "Exported 152 rows of payouts");
  assert.deepEqual(describeTarget("export.interns", "intern", null, meta, names), { name: "Payouts", href: "/admin/payouts" });
  assert.equal(auditActionLabel("export.interns", { rows: 3, filters: { type: "interns" } }), "Exported candidates");
  assert.equal(auditActionLabel("export.interns", { rows: 3, filters: { kind: "fulltime" } }), "Exported candidates");
  assert.equal(auditActionLabel("promo.update", {}), "Edited a promo code");
});

test("redaction still applies to the readable line", () => {
  const out = describeAudit("x.y", { changes: { password: { from: "old-secret", to: "new-secret" }, note: { from: "a/c 123456789012", to: "ok" } } });
  assert.ok(!out.includes("secret") && !out.includes("123456789012"), out);
  assert.ok(out.includes("[hidden]") && out.includes("••••9012"));
});

test("a promo target shows its code, even after the promo was deleted", () => {
  assert.deepEqual(describeTarget("promo.update", "promo_code", "pr1", { code: "OLD" }, names), { name: "FB1INT10", href: "/admin/promo-codes" });
  assert.deepEqual(describeTarget("promo.delete", "promo_code", "gone", { code: "GONE10" }, names), { name: "GONE10", href: "/admin/promo-codes" });
});

test("targets: staff and role rows link to the staff page, exports to their list", () => {
  assert.deepEqual(describeTarget("staff.update", "admin", "a1", {}, names), { name: "Priya Nair", href: "/admin/roles" });
  assert.deepEqual(describeTarget("staff.delete", "admin", "gone", { name: "Old Hand", email: "o@x.in" }, names), { name: "Old Hand", href: "/admin/roles" });
  assert.deepEqual(describeTarget("export.interns", "intern", null, {}, names), { name: "Candidates", href: "/admin/interns" });
  assert.deepEqual(describeTarget("intern.ratings_update", "intern", "i1", {}, names), { name: "Sana Kapoor", href: "/admin/interns/i1" });
  assert.deepEqual(describeTarget("payout.mark_paid", "payout", "p1", { internId: "i1" }, names), { name: "Payout to Sana Kapoor", href: "/admin/interns/i1" });
});

test("a TPO password reset names the college officer, falling back to the email kept in meta", () => {
  assert.deepEqual(describeTarget("college.password_reset", "college_admin", "o1", {}, names), { name: "Asha Rao (asha@manipal.test)", href: "/admin/colleges" });
  assert.deepEqual(describeTarget("college.password_reset", "college_admin", "gone", { email: "x@y.test" }, names), { name: "x@y.test", href: "/admin/colleges" });
});

test("a manual activation payment reads 'Manual payment' with its reference, not the internal order id", () => {
  const out = describeAudit("intern.activation_marked_paid", { orderId: "manual_8c175aaf-e1b7-4c1d-9a0b-123456789abc_1a2b3c4d", amountMinor: 249900, reference: "UTR123" });
  assert.equal(out, "Manual payment · Amount: ₹2,499 · Reference: UTR123");
  assert.ok(!out.includes("manual_"));
});

test("a row written by a job or webhook is attributed to the system, not to deleted staff", () => {
  assert.equal(actorLabel("system"), "Automatic (system)");
  assert.equal(actorLabel("system:refund-webhook"), "Automatic (system)");
  assert.equal(actorLabel("3f1c2b9e-0000-4000-8000-000000000000"), null);
  assert.equal(actorLabel("systemic"), null);
});

test("a waiver or refund amount is shown in the currency the row recorded, INR when it recorded none", () => {
  assert.equal(describeAudit("promo.full_waiver_redeemed", { amountWaivedMinor: 10000, currency: "USD" }), "Amount waived: $100 · Currency: USD");
  assert.equal(describeAudit("promo.full_waiver_redeemed", { amountWaivedMinor: 10000, currency: "INR" }), "Amount waived: ₹100 · Currency: INR");
  assert.equal(describeAudit("promo.full_waiver_redeemed", { amountWaivedMinor: 10000 }), "Amount waived: ₹100");
  // Each amount can name its own currency (expectedMinor → expectedCurrency).
  const out = describeAudit("payment.amount_mismatch", { expectedMinor: 10000, expectedCurrency: "USD", paidMinor: 10000, paidCurrency: "INR" });
  assert.ok(out.includes("Expected: $100") && out.includes("Paid: ₹100"), out);
});

test("the new export actions read as 'Exported N rows of <type>' and point at their list", () => {
  assert.equal(describeAudit("export.companies", { rows: 8, filters: { type: "companies" } }), "Exported 8 rows of companies");
  assert.equal(describeAudit("export.projects", { rows: 1 }), "Exported 1 row of internship postings");
  assert.equal(describeAudit("export.proposals", { rows: 14 }), "Exported 14 rows of offers");
  assert.equal(describeAudit("export.cgpa", { rows: 3, filters: { filter: "pending" } }), "Exported 3 rows of CGPA checks");
  assert.equal(describeAudit("export.payments", { rows: 2, filters: { type: "payments" } }), "Exported 2 rows of employer payments");
  assert.deepEqual(describeTarget("export.cgpa", "intern", null, {}, names), { name: "CGPA checks", href: "/admin/cgpa-verifications" });
  assert.deepEqual(describeTarget("export.companies", "employer", null, {}, names), { name: "Companies", href: "/admin/companies" });
});

test("admin sign-in and sign-out rows are labelled and link to the staff member", () => {
  assert.equal(auditActionLabel("auth.admin_login", {}), "Signed in to the admin");
  assert.equal(auditActionLabel("auth.admin_logout", {}), "Signed out of the admin");
  assert.equal(describeAudit("auth.admin_login", { ip: "203.0.113.9" }), "IP address: 203.0.113.9");
});

test("a delete row lists what was deleted: sender, subject, excerpt and date, one line per message", () => {
  const meta = {
    count: 2,
    items: [
      { sender: "Asha Rao <asha@x.test>", subject: "Refund", excerpt: "I was charged twice", createdAt: "2026-11-18T09:15:00.000Z" },
      { sender: "Ravi <ravi@acme.test>", subject: "Hiring", excerpt: "Need 3 interns", createdAt: "2026-11-19T04:00:00.000Z" },
    ],
  };
  assert.equal(describeAudit("message.delete", meta), "Count: 2");
  const lines = describeAuditItems(meta);
  assert.equal(lines.length, 2);
  assert.ok(lines[0].includes("Asha Rao <asha@x.test>") && lines[0].includes("Subject: Refund") && lines[0].includes("I was charged twice") && /18 Nov|18\/11|Nov/.test(lines[0]), lines[0]);
  assert.deepEqual(describeAuditItems({ count: 1 }), []);
  assert.deepEqual(describeAuditItems("nope"), []);
});

test("item lines stay redacted", () => {
  const lines = describeAuditItems({ items: [{ excerpt: "pay to a/c 123456789012", password: "Hunter2!" }] });
  assert.ok(!lines.join().includes("123456789012") && !lines.join().includes("Hunter2!"), lines.join());
});

test("the new admin actions read in plain words with names, not ids", () => {
  assert.equal(
    describeAudit("proposal.admin_close", { proposalId: "09a0510b-1111-2222-3333-444455556666", employerId: "c1", internId: "i1", from: "accepted", to: "withdrawn", reason: "Company asked" }, names),
    "Proposal: 09a0510b · Company: Acme Pvt Ltd · Candidate: Sana Kapoor · From: accepted · To: withdrawn · Reason: Company asked",
  );
  assert.equal(
    describeAudit("interview.link_update", { internId: "i1", changes: { meetingLink: { from: null, to: "https://meet.google.com/abc" } } }, names),
    "Candidate: Sana Kapoor · Meeting link: none → https://meet.google.com/abc",
  );
  assert.equal(describeAudit("google.connect", { slot: "drive" }), "Slot: drive");
});

test("a voided amount reads in the currency its own row recorded, and Google rows link to settings", () => {
  const out = describeAuditItems({ items: [{ amountMinor: 250000, currency: "USD", createdAt: "2026-11-06T09:00:00.000Z" }] });
  assert.ok(out[0].startsWith("Amount: $2,500"), out[0]);
  assert.deepEqual(describeTarget("google.connect", "google", null, { slot: "drive" }, names), { name: "Google connection", href: "/admin/settings" });
});

test("an undone send reads as title, type, how many were removed and how many had already been read", () => {
  assert.equal(
    describeAudit("notification.unsend", { batchId: "3f1c2b4e-8a6d-4e0f-9b1a-2c3d4e5f6a7b", title: "Hello", type: "custom", removed: 12, alreadyRead: 3 }),
    "Batch: 3f1c2b4e · Title: Hello · Type: custom · Removed: 12 · Already read: 3",
  );
});

test("a completion bonus edit reads in rupees per band, against the setting's own name", () => {
  const out = describeAudit("settings.update", { changes: { bonus8UpMinor: { from: 300000, to: 320000 } } });
  assert.match(out, /Bonus, 8 and up/);
  assert.match(out, /₹3,000/);
  assert.match(out, /₹3,200/);
  assert.equal(describeTarget("settings.update", "platform_setting", "completion_bonus_bands", {}, emptyNames()).name, "Completion bonus");
});
