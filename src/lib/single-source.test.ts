import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

/**
 * Owner request 30 Nov 2026 ("the data is troubling me ... make streamlined paths"; "fix the backend so it's robust"):
 * one fact, one rule. Each fact below used to be re-typed in several files, and the copies drifted, so two screens
 * counted the same students differently. This scan fails when a new hand-typed copy appears outside the rule's home.
 */

const SRC = join(process.cwd(), "src");
function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}
/** Code only: block and line comments removed (a comment that names the old pattern is not a copy of the rule). */
const code = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
const ALL = files(SRC).map((p) => ({ path: relative(process.cwd(), p), text: code(readFileSync(p, "utf8")) }));
const offenders = (pattern: RegExp, allowed: string[]) =>
  ALL.filter((f) => pattern.test(f.text) && !allowed.includes(f.path)).map((f) => f.path);

test("the legacy fee flag is read only through the paid rule (isInternPaid / feePaidSql / feePaidRawSql / legacyFeeFlag)", () => {
  // SQL reads of extra_data.payment.isPaid.
  assert.deepEqual(offenders(/->>\s*'isPaid'/, ["src/lib/fee-paid-rule.ts", "src/lib/fee-paid-sql.ts"]), []);
  // TS reads of payment.isPaid on onboarding data.
  assert.deepEqual(offenders(/payment\??\.isPaid\b/, ["src/lib/payments.ts", "src/lib/admin/fee-flag.ts"]), []);
});

test("which offers an employer order pays for is parsed only by orderProposalIds", () => {
  assert.deepEqual(offenders(/(notes|n)\.(proposalIds|proposal_ids)\b/, ["src/lib/order-ids.ts"]), []);
  // Raw SQL reads of the notes list (the link table employer_payment_proposals is the SQL way).
  assert.deepEqual(offenders(/'notes'\s*->\s*'proposalIds'/, []), []);
});

test("the AI interview's employer id and email are written in one place", () => {
  assert.deepEqual(offenders(/=\s*"ai-interview@findtern\.ai"/, ["src/lib/ai-employer.ts"]), []);
  assert.deepEqual(offenders(/(AI_EMPLOYER_ID|TEST_EMPLOYER_ID)\s*=\s*"admin"/, ["src/lib/ai-employer.ts"]), []);
});

test("hire status is decided only by isHiredProposal / isActiveHire and their SQL twins", () => {
  // A hand-typed test of a stored offer status against "hired" (TS) or 'hired' (SQL). Writes (`status: "hired"`), labels
  // and display-bucket keys (stage === "hired") are not offer-status tests.
  const pattern = /status\)?\s*(===|!==|==|!=)\s*["']hired["']|["']hired["']\s*(===|!==)\s*\w*\.?status\b|status\s*=\s*'hired'|status\s+IN\s*\([^)]*'hired'/i;
  const allowed = [
    "src/lib/hire-status.ts",
    "src/lib/admin/scope.ts",
    "src/lib/employer-visibility.ts", // its own running/ended rule around hiredProposalSql
    "src/lib/proposal-state.ts", // offer state machine: transitions from the stored status, not a hire count
    "src/lib/proposal-timeline.ts", // timeline labels per stored status
    "src/components/employer/proposal-timeline.ts", // employer timeline labels per stored status
    "src/components/employer/proposal-actions.tsx", // which buttons an offer shows in each stored status
    "src/lib/admin/reports/employers-load.ts", // `f.status` is the report's filter value, not an offer status
  ];
  assert.deepEqual(offenders(pattern, allowed), []);
});
