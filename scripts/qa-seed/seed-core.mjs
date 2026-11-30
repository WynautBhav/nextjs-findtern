// The transaction body of the seed, shared by seed.mjs and the throwaway-database harness. The caller owns BEGIN, COMMIT
// and ROLLBACK. Everything here is read or INSERT.
import { cgpaSqlText } from "../../src/lib/college/cgpa-sql.ts";
import { driveMissReason } from "../../src/lib/college/eligibility.ts";
import { insertRows, naturalKeyConflicts, preflightSchema, snapshot } from "./db.mjs";
import { manifestOf, TABLE_ORDER, uid } from "./plan.mjs";

export async function seedBody(client, plan) {
  const manifest = manifestOf(plan);
  const tables = TABLE_ORDER.filter((t) => plan.tables[t].length);
  // 3. Read-only checks before any insert.
  const before = await snapshot(client, manifest, tables);
  const problems = [...(await preflightSchema(client, Object.fromEntries(tables.map((t) => [t, plan.tables[t]])))), ...(await naturalKeyConflicts(client, plan.tables))];
  if (problems.length) throw new Error(`Preflight failed:\n  - ${problems.join("\n  - ")}`);

  // 4. Insert.
  const result = {};
  for (const t of tables) {
    result[t] = await insertRows(client, t, plan.tables[t]);
    const want = result[t].planned - result[t].existing;
    if (result[t].inserted !== want) throw new Error(`${t}: planned ${want} new rows, inserted ${result[t].inserted} (a unique key swallowed a row)`);
  }

  // 5. After-minus-before must equal the inserts, and no untagged row may have moved.
  const after = await snapshot(client, manifest, tables);
  const rows = [];
  for (const t of tables) {
    const d = after[t].total - before[t].total;
    rows.push({ table: t, before: before[t].total, planned: result[t].planned, existing: result[t].existing, inserted: result[t].inserted, after: after[t].total, delta: d });
    if (d !== result[t].inserted) throw new Error(`${t}: after-before is ${d}, inserted ${result[t].inserted} (another writer touched the table, or a row vanished)`);
    if (after[t].untagged !== before[t].untagged) throw new Error(`${t}: untagged row count moved ${before[t].untagged} -> ${after[t].untagged}`);
  }

  // 6. Proof on the live database that the college CGPA SQL reads every seeded value the way the plan says, and that the
  //    eligibility function then gives the expected verdicts.
  const newestOnboarding = plan.students.map((s) => uid("onboarding", s.key)); // the newest row of each student (a "-old" row exists for p-two)
  const sqlRows = await client.query(
    `SELECT o.user_id, ${cgpaSqlText(`o."extra_data"->'academics'`)} AS cgpa FROM intern_onboarding o WHERE o.id = ANY($1::text[])`, [newestOnboarding],
  );
  const sqlCgpa = new Map(sqlRows.rows.map((r) => [r.user_id, r.cgpa === null ? null : Number(r.cgpa)]));
  const cgpaMismatch = plan.students.filter((s) => sqlCgpa.get(s.id) !== s.expectCgpa).map((s) => `${s.key}: sql ${sqlCgpa.get(s.id)} vs plan ${s.expectCgpa}`);
  if (cgpaMismatch.length) throw new Error(`college CGPA SQL disagrees with the plan:\n  - ${cgpaMismatch.join("\n  - ")}`);
  const verdicts = [];
  for (const d of Object.values(plan.drives)) {
    for (const s of plan.students.filter((x) => x.collegeId === d.row.college_id)) {
      const reason = driveMissReason(
        { userId: s.id, collegeId: s.collegeId, status: s.claimed ? "claimed" : "verified", leftAt: s.leftDays ? new Date() : null, year: s.year, branch: s.branch, degree: s.degree, cgpa: sqlCgpa.get(s.id), score: s.score, semester: s.sem },
        { collegeId: d.row.college_id, kind: d.row.kind, eligibility: d.row.eligibility, includeUserIds: d.row.include_user_ids, excludeUserIds: d.row.exclude_user_ids },
      );
      verdicts.push(reason === null ? 1 : 0);
    }
  }

  return { before, after, rows, verdicts, manifest, tables };
}

export function printSummary(plan, rows, verdicts) {
  console.log("\n  table                      before planned existing inserted   after");
  for (const r of rows) console.log(`  ${r.table.padEnd(26)} ${String(r.before).padStart(6)} ${String(r.planned).padStart(7)} ${String(r.existing).padStart(8)} ${String(r.inserted).padStart(8)} ${String(r.after).padStart(7)}`);
  const totalNew = rows.reduce((a, r) => a + r.inserted, 0);
  console.log(`\n  new rows: ${totalNew} | students ${plan.students.length} | drives ${Object.keys(plan.drives).length} | college CGPA SQL matches plan for ${plan.students.length}/${plan.students.length} | eligible (student,drive) pairs ${verdicts.filter(Boolean).length} of ${verdicts.length}`);
}
