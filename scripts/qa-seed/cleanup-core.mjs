// The transaction body of the cleanup, shared by cleanup.mjs and the throwaway-database harness. The caller owns BEGIN,
// COMMIT and ROLLBACK. Deletes only by manifest id (and the tag where the table has one); see cleanup.mjs.
import { q, snapshot } from "./db.mjs";
import { manifestOf, pkOf, TAG_GUARD, TAG_SLUG, EMAIL_DOMAIN, TABLE_ORDER } from "./plan.mjs";

/** [table, column, of, deletable, extra SQL]. `of` names the id set the column points at. */
const DEPENDENTS = [
  ["proposals", "intern_id", "users", true], ["proposals", "employer_id", "employers", true], ["proposals", "drive_id", "drives", true],
  ["interviews", "intern_id", "users", true], ["interviews", "employer_id", "employers", true],
  ["notifications", "recipient_id", "users", true, "recipient_type = 'intern'"], ["notifications", "recipient_id", "employers", true, "recipient_type = 'employer'"],
  ["college_nudges", "user_id", "users", true],
  ["college_drive_meetings", "user_id", "users", true], ["college_drive_meetings", "drive_id", "drives", true],
  ["college_drive_shortlist", "user_id", "users", true], ["college_drive_shortlist", "drive_id", "drives", true],
  ["college_drive_employers", "drive_id", "drives", true], ["college_drive_employers", "employer_id", "employers", true],
  ["drive_activity_logs", "drive_id", "drives", true], ["drive_activity_logs", "employer_id", "employers", true],
  ["college_denials", "user_id", "users", true], ["college_consents", "user_id", "users", true],
  ["push_subscriptions", "user_id", "users", true],
  ["projects", "employer_id", "employers", true],
  ["admin_follow_ups", "admin_id", "admins", true], ["admin_audit_log", "admin_id", "admins", true],
  ["proposal_withdrawals", "proposal_id", "proposals", true],
  // Report only, never deleted: real people can pick a seeded college in the student picker, and those rows are theirs.
  ["college_memberships", "college_id", "colleges", "report"], ["college_presence", "college_id", "colleges", "report"],
  // Money: never deleted.
  ["intern_payments", "intern_id", "users", false], ["intern_payouts", "intern_id", "users", false], ["employer_payments", "employer_id", "employers", false],
  ["timesheets", "intern_id", "users", false], ["timesheets", "employer_id", "employers", false],
];

export async function cleanupBody(client, plan, { commit, includeDependents }) {
  const manifest = manifestOf(plan);
  const tables = TABLE_ORDER.filter((t) => manifest[t].length);
  const idSets = { users: plan.students.map((s) => s.id), employers: Object.values(plan.emp).map((e) => e.id), drives: Object.values(plan.drives).map((d) => d.id), colleges: Object.values(plan.college).map((c) => c.id), admins: [plan.adminId], proposals: plan.tables.proposals.map((p) => p.id) };
  const before = await snapshot(client, manifest, tables);

  // Money rows on seeded accounts: stop before anything is deleted.
  for (const [t, col, of, , extra] of DEPENDENTS.filter((d) => d[3] === false)) {
    const r = await client.query(`SELECT count(*)::int AS n FROM ${q(t)} WHERE ${q(col)} = ANY($1::text[])${extra ? ` AND ${extra}` : ""}`, [idSets[of]]);
    if (r.rows[0].n) throw new Error(`${t}.${col}: ${r.rows[0].n} money row(s) point at seeded accounts. Not deleting them; ask Vaibhav.`);
  }

  // Tag guard: every manifest id that exists must carry the tag where the table has a tag column.
  for (const t of tables) {
    const guard = TAG_GUARD[t];
    if (!guard) continue;
    const r = await client.query(`SELECT count(*) FILTER (WHERE ${q(pkOf(t))} = ANY($1::text[]))::int AS ids, count(*) FILTER (WHERE ${q(pkOf(t))} = ANY($1::text[]) AND (${guard}))::int AS tagged FROM ${q(t)}`, [manifest[t]]);
    if (r.rows[0].ids !== r.rows[0].tagged) throw new Error(`${t}: ${r.rows[0].ids - r.rows[0].tagged} manifest id(s) match a row WITHOUT the tag. Stopping.`);
  }

  const plannedDeletes = {};
  const lines = [];
  for (const t of [...tables].reverse()) {
    const pk = pkOf(t);
    const m = await client.query(`SELECT count(*)::int AS n FROM ${q(t)} WHERE ${q(pk)} = ANY($1::text[])`, [manifest[t]]);
    plannedDeletes[t] = m.rows[0].n;
  }
  // College-roster rows the college portal's CSV import added for seeded colleges are tagged by email.
  const rosterImported = (await client.query(`SELECT count(*)::int AS n FROM college_roster WHERE email LIKE '${TAG_SLUG}.%@${EMAIL_DOMAIN}' AND id <> ALL($1::text[])`, [manifest.college_roster])).rows[0].n;

  const dependents = [];
  for (const [t, col, of, deletable, extra] of DEPENDENTS.filter((d) => d[3] !== false)) {
    const own = manifest[t] ?? [];
    const r = await client.query(`SELECT count(*)::int AS n FROM ${q(t)} WHERE ${q(col)} = ANY($1::text[])${extra ? ` AND ${extra}` : ""} AND ${q(pkOf(t))} <> ALL($2::text[])`, [idSets[of], own]);
    if (r.rows[0].n) dependents.push({ t, col, of, n: r.rows[0].n, extra, deletable: deletable === true });
  }

  if (commit) {
    for (const t of [...tables].reverse()) {
      const dep = includeDependents ? dependents.filter((d) => d.t === t && d.deletable) : [];
      for (const d of dep) await client.query(`DELETE FROM ${q(t)} WHERE ${q(d.col)} = ANY($1::text[])${d.extra ? ` AND ${d.extra}` : ""} AND ${q(pkOf(t))} <> ALL($2::text[])`, [idSets[d.of], manifest[t] ?? []]);
      const r = await client.query(`DELETE FROM ${q(t)} WHERE ${q(pkOf(t))} = ANY($1::text[])${TAG_GUARD[t] ? ` AND (${TAG_GUARD[t]})` : ""}`, [manifest[t]]);
      if (r.rowCount !== plannedDeletes[t]) throw new Error(`${t}: expected to delete ${plannedDeletes[t]}, deleted ${r.rowCount}. Rolled back.`);
    }
    if (includeDependents) {
      for (const d of dependents.filter((x) => x.deletable && !tables.includes(x.t))) await client.query(`DELETE FROM ${q(d.t)} WHERE ${q(d.col)} = ANY($1::text[])${d.extra ? ` AND ${d.extra}` : ""}`, [idSets[d.of]]);
      if (rosterImported) await client.query(`DELETE FROM college_roster WHERE email LIKE '${TAG_SLUG}.%@${EMAIL_DOMAIN}'`);
    }
  }
  const after = await snapshot(client, manifest, tables);
  for (const t of tables) {
    lines.push(`  ${t.padEnd(26)} ${String(before[t].total).padStart(6)} ${String(plannedDeletes[t]).padStart(8)} ${String(after[t].total).padStart(7)}`);
    if (commit && after[t].seeded !== 0) throw new Error(`${t}: ${after[t].seeded} seeded rows are still there after the delete.`);
    if (commit && !includeDependents && after[t].untagged !== before[t].untagged) throw new Error(`${t}: untagged row count moved ${before[t].untagged} -> ${after[t].untagged}`);
  }
  console.log("\n  table                      before to-delete   after");
  for (const l of [...lines].reverse()) console.log(l);
  const total = Object.values(plannedDeletes).reduce((a, b) => a + b, 0);
  console.log(`\n  seeded rows found: ${total}${total === 0 ? " (nothing seeded here: a clean database)" : ""}`);
  if (dependents.length || rosterImported) {
    console.log(`  rows that point at seeded ids but were not seeded (${includeDependents ? "deleted" : "LEFT IN PLACE; add --include-dependents to remove"}):`);
    for (const d of dependents) console.log(`    ${d.t}.${d.col} -> ${d.of}: ${d.n}${d.deletable ? "" : " (report only, never deleted)"}`);
    if (rosterImported) console.log(`    college_roster (tagged by email, from a CSV import): ${rosterImported}`);
  }

  return { before, after, plannedDeletes, dependents, rosterImported, lines, total: Object.values(plannedDeletes).reduce((a, b) => a + b, 0) };
}
