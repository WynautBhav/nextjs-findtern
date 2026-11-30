import { and, count, desc, eq, inArray, sql, type SQL } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { searchAny } from "@/lib/admin/params";
import { dateRangeConditions } from "@/lib/admin/date-range";
import { actorLabel, auditActionLabel, describeAudit, describeAuditParts, describeAuditItems, describeTarget, emptyNames, type AuditNames } from "@/lib/admin/audit-details";

const L = schema.adminAuditLog;

export type AuditRow = {
  id: string;
  when: Date | null;
  staffName: string | null;
  staffEmail: string | null;
  action: string;
  actionLabel: string;
  targetType: string | null;
  targetId: string | null;
  targetName: string | null;
  targetHref: string | null;
  details: string;
  /** The same details, one readable line each (the table shows them stacked). */
  detailParts: string[];
  /** What a delete or void removed, one line each (message sender, subject, excerpt, date ...). */
  items: string[];
};

/**
 * The name of whatever a row points at, as one searchable value: the candidate, company,
 * college, promo code, staff member or role the target id belongs to, the candidate a
 * payout is for, or the code kept in meta when the promo was deleted.
 */
const targetNameSql = sql`coalesce(
  (select concat_ws(' ', ${schema.users.firstName}, ${schema.users.lastName}) from ${schema.users} where ${schema.users.id} = ${L.targetId}),
  (select ${schema.employers.companyName} from ${schema.employers} where ${schema.employers.id} = ${L.targetId}),
  (select ${schema.colleges.name} from ${schema.colleges} where ${schema.colleges.id} = ${L.targetId}),
  (select ${schema.promoCodes.code} from ${schema.promoCodes} where ${schema.promoCodes.id} = ${L.targetId}),
  (select concat_ws(' ', ${schema.collegeAdmins.name}, ${schema.collegeAdmins.email}) from ${schema.collegeAdmins} where ${schema.collegeAdmins.id} = ${L.targetId}),
  (select coalesce(${schema.admins.name}, ${schema.admins.email}) from ${schema.admins} where ${schema.admins.id} = ${L.targetId}),
  (select ${schema.adminRoles.name} from ${schema.adminRoles} where ${schema.adminRoles.id} = ${L.targetId}),
  (select concat_ws(' ', ${schema.users.firstName}, ${schema.users.lastName}) from ${schema.users} where ${schema.users.id} = ${L.meta}->>'internId'),
  ${L.meta}->>'code'
)`;

/** Filters → WHERE. The date range is in IST days (the page shows IST). */
export function auditConditions(params: Record<string, string>, search = ""): SQL[] {
  return [
    params.action ? eq(L.action, params.action) : undefined,
    params.staff ? eq(L.adminId, params.staff) : undefined,
    // parseDateRange already returns the IST day boundaries as instants (it used to be shifted by 5:30 a second time here).
    ...dateRangeConditions(L.createdAt, params),
    searchAny([sql`${L.action}`, sql`${schema.admins.name}`, sql`${schema.admins.email}`, sql`${L.targetId}`, targetNameSql], search),
  ].filter((c): c is SQL => Boolean(c));
}

export async function loadAudit(params: Record<string, string>, search: string, page: { limit: number; offset: number } | null) {
  const db = getDb();
  const where = and(...auditConditions(params, search));
  let q = db
    .select({
      id: L.id,
      when: L.createdAt,
      adminId: L.adminId,
      staffName: schema.admins.name,
      staffEmail: schema.admins.email,
      action: L.action,
      targetType: L.targetType,
      targetId: L.targetId,
      meta: L.meta,
    })
    .from(L)
    .leftJoin(schema.admins, eq(schema.admins.id, L.adminId))
    .where(where)
    .orderBy(desc(L.createdAt), desc(L.id))
    .$dynamic();
  if (page) q = q.limit(page.limit).offset(page.offset);
  const [raw, [total]] = await Promise.all([
    q,
    db.select({ c: count() }).from(L).leftJoin(schema.admins, eq(schema.admins.id, L.adminId)).where(where),
  ]);

  // Names for the ids on this page only (a few small lookups).
  // Top-level keys, the same keys inside `changes` diffs, and bulk `ids` lists, so every name the details print is looked up.
  const metaStr = (meta: unknown, ...keys: string[]) => {
    const m = (meta ?? {}) as Record<string, unknown>;
    const ch = (m.changes ?? {}) as Record<string, { from?: unknown; to?: unknown } | undefined>;
    return keys.flatMap((k) => [m[k], ch[k]?.from, ch[k]?.to]).filter((v): v is string => typeof v === "string");
  };
  const bulkIds = [...new Set(raw.flatMap((r) => { const ids = (r.meta as Record<string, unknown> | null)?.ids; return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string").slice(0, 50) : []; }))];
  const collect = (type: string, ...metaKeys: string[]) =>
    [...new Set(raw.flatMap((r) => [...(r.targetType === type && r.targetId ? [r.targetId] : []), ...metaStr(r.meta, ...metaKeys)]))];
  const internIds = [...new Set([...collect("intern", "internId", "studentId", "accountId"), ...bulkIds])];
  const employerIds = collect("employer", "employerId", "companyId", "accountId");
  const collegeIds = collect("college", "collegeId");
  const adminIds = collect("admin");
  const promoIds = collect("promo_code");
  const officerIds = collect("college_admin");
  const [users, employers, colleges, admins, promos, roles, officers] = await Promise.all([
    internIds.length ? db.select({ id: schema.users.id, a: schema.users.firstName, b: schema.users.lastName }).from(schema.users).where(inArray(schema.users.id, internIds)) : [],
    employerIds.length ? db.select({ id: schema.employers.id, a: schema.employers.companyName }).from(schema.employers).where(inArray(schema.employers.id, employerIds)) : [],
    collegeIds.length ? db.select({ id: schema.colleges.id, a: schema.colleges.name }).from(schema.colleges).where(inArray(schema.colleges.id, collegeIds)) : [],
    adminIds.length ? db.select({ id: schema.admins.id, a: schema.admins.name, b: schema.admins.email }).from(schema.admins).where(inArray(schema.admins.id, adminIds)) : [],
    promoIds.length ? db.select({ id: schema.promoCodes.id, code: schema.promoCodes.code }).from(schema.promoCodes).where(inArray(schema.promoCodes.id, promoIds)) : [],
    db.select({ id: schema.adminRoles.id, key: schema.adminRoles.key, name: schema.adminRoles.name }).from(schema.adminRoles),
    officerIds.length ? db.select({ id: schema.collegeAdmins.id, a: schema.collegeAdmins.name, b: schema.collegeAdmins.email }).from(schema.collegeAdmins).where(inArray(schema.collegeAdmins.id, officerIds)) : [],
  ]);
  // An action an employer tripped (automatic completion on final approval) has no staff row: name the company instead.
  const actorIds = [...new Set(raw.filter((r) => r.staffName == null && r.staffEmail == null && !actorLabel(r.adminId)).map((r) => r.adminId))];
  const actors = new Map<string, string>();
  if (actorIds.length) {
    for (const e of await db.select({ id: schema.employers.id, a: schema.employers.companyName }).from(schema.employers).where(inArray(schema.employers.id, actorIds))) actors.set(e.id, `Employer: ${e.a}`);
  }
  const names: AuditNames = emptyNames();
  for (const u of users) names.intern.set(u.id, [u.a, u.b].filter(Boolean).join(" ") || "Candidate");
  for (const e of employers) names.company.set(e.id, e.a);
  for (const c of colleges) names.college.set(c.id, c.a);
  for (const a of admins) names.admin.set(a.id, a.a || a.b);
  for (const p of promos) names.promo.set(p.id, p.code);
  for (const o of officers) names.collegeAdmin.set(o.id, `${o.a} (${o.b})`);
  for (const r of roles) {
    names.role.set(r.key, r.name);
    names.role.set(r.id, r.name);
  }

  const rows: AuditRow[] = raw.map((r) => {
    const target = describeTarget(r.action, r.targetType, r.targetId, r.meta, names);
    return {
      id: r.id,
      when: r.when,
      staffName: r.staffName ?? actorLabel(r.adminId) ?? actors.get(r.adminId) ?? null,
      staffEmail: r.staffEmail,
      action: r.action,
      actionLabel: auditActionLabel(r.action, r.meta),
      targetType: r.targetType,
      targetId: r.targetId,
      targetName: target.name,
      targetHref: target.href,
      details: describeAudit(r.action, r.meta, names),
      detailParts: describeAuditParts(r.action, r.meta, names),
      items: describeAuditItems(r.meta, names),
    };
  });
  return { rows, total: Number(total?.c ?? 0) };
}
