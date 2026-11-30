import type { Metadata } from "next";
import Link from "next/link";
import { and, desc, count, eq, sql } from "drizzle-orm";
import { searchAny } from "@/lib/admin/params";
import { AUTO_NOTIFICATION_TYPES, PICKER_LIMIT, SEARCH_LIMIT } from "@/lib/admin/notification-types";
import { realEmployers } from "@/lib/admin/scope";

import { getDb, schema } from "@/lib/db";
import { AdminEmpty, AdminLoadError, AdminPageHeader, Panel, PanelHeader, PanelBody } from "@/components/admin/panel";
import { StatusBadge, humanizeStatus } from "@/components/admin/status-badge";
import { NotificationComposer } from "@/components/admin/notification-composer";
import { UndoSendButton } from "@/components/admin/notification-undo";
import { BATCH_KEY, audienceLabel } from "@/lib/admin/notification-batch";

export const metadata: Metadata = { title: "Notifications" };

/**
 * Broadcast composer.
 *
 * The legacy admin had this: a composer with recipient selection (all interns,
 * all employers, or a picked list), a title, a message, and a history table
 * beside it. `POST /api/admin/notifications` and
 * `GET /api/admin/notifications/history` both exist in this build and nothing
 * called them, so the only way to tell a user something had changed was for
 * them to notice on their own.
 *
 * The roster is read here and passed down as ids, so sending "everyone" is one
 * request with an explicit list rather than a server-side fan-out that would
 * be impossible to review or undo.
 */
export default async function AdminNotifications({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const params = await searchParams;
  const query = Array.isArray(params.q) ? params.q[0] : (params.q ?? "");

  const header = (
    <AdminPageHeader
      title="Send notification"
      subtitle="It shows in their bell; nothing is emailed."
    />
  );

  try {
    return await render(query, header);
  } catch (error) {
    console.error("admin notifications load failed", error);
    return (
      <div className="space-y-6">
        {header}
        <Panel>
          <AdminLoadError what="the recipient lists" retryHref="/admin/notifications" />
        </Panel>
      </div>
    );
  }
}

async function render(query: string, header: React.ReactNode) {
  const db = getDb();
  // Names as well as emails, every word must match (legacy picker behaviour).
  const internSearch = searchAny([sql`${schema.users.firstName}`, sql`${schema.users.lastName}`, sql`${schema.users.email}`], query);
  const employerSearch = searchAny(
    [sql`${schema.employers.companyName}`, sql`${schema.employers.name}`, sql`${schema.employers.companyEmail}`],
    query,
  );

  const [[internTotal], [employerTotal]] = await Promise.all([
    db.select({ c: count() }).from(schema.users).where(and(eq(schema.users.role, "intern"), eq(schema.users.isActive, true))),
    db.select({ c: count() }).from(schema.employers).where(and(realEmployers(), eq(schema.employers.isActive, true))),
  ]);
  const [interns, employers, history] = await Promise.all([
    query.trim()
      ? db
          .select({
            id: schema.users.id,
            name: schema.users.firstName,
            last: schema.users.lastName,
            email: schema.users.email,
          })
          .from(schema.users)
          .where(and(eq(schema.users.role, "intern"), internSearch))
          .orderBy(desc(schema.users.createdAt))
          .limit(SEARCH_LIMIT)
      : db
          .select({
            id: schema.users.id,
            name: schema.users.firstName,
            last: schema.users.lastName,
            email: schema.users.email,
          })
          .from(schema.users)
          .where(and(eq(schema.users.role, "intern"), eq(schema.users.isActive, true)))
          .orderBy(desc(schema.users.createdAt))
          .limit(PICKER_LIMIT),
    query.trim()
      ? db
          .select({
            id: schema.employers.id,
            name: schema.employers.companyName,
            last: schema.employers.name,
            email: schema.employers.companyEmail,
          })
          .from(schema.employers)
          .where(and(realEmployers(), employerSearch))
          .orderBy(desc(schema.employers.createdAt))
          .limit(SEARCH_LIMIT)
      : db
          .select({
            id: schema.employers.id,
            name: schema.employers.companyName,
            last: schema.employers.name,
            email: schema.employers.companyEmail,
          })
          .from(schema.employers)
          .where(and(realEmployers(), eq(schema.employers.isActive, true)))
          .orderBy(desc(schema.employers.createdAt))
          .limit(PICKER_LIMIT),
    recentSends(db),
  ]);

  return (
    <div className="space-y-6">
      {header}

      <NotificationComposer
        interns={interns.map((i) => ({ id: i.id, label: `${i.name} ${i.last}`.trim(), email: i.email }))}
        employers={employers.map((e) => ({ id: e.id, label: e.name, email: e.email }))}
        totals={{ intern: Number(internTotal?.c ?? 0), employer: Number(employerTotal?.c ?? 0) }}
        query={query}
      />

      <Panel>
        <PanelHeader
          title="Recently sent"
          description="The 15 newest sends, one line each (automatic reminders are left out)."
          action={<Link href="/admin/notification-history" className="text-sm font-medium text-foreground underline underline-offset-4 hover:text-brand-700 touch:inline-flex touch:min-h-11 touch:items-center">Full history</Link>}
        />
        <PanelBody className="p-0">
          {history.length === 0 ? (
            <AdminEmpty
              title="Nothing sent yet"
              body="Notifications you send from the composer above will be listed here."
            />
          ) : (
            <ul className="divide-y divide-[color:var(--admin-rule)]">
              {history.map((n) => (
                <li key={n.key} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-[var(--admin-pad-panel)] py-3.5">
                  <div className="min-w-0 flex-1 basis-64">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="min-w-0 text-sm font-medium text-foreground">{n.title}</p>
                      <p className="nums flex flex-wrap items-center gap-2 text-xs text-text-subtle">
                        <StatusBadge tone="neutral" dot={false} label={audienceLabel(n.interns, n.employers)} />
                        <StatusBadge tone="info" dot={false} label={humanizeStatus(n.type)} />
                        {n.createdAt
                          ? new Date(n.createdAt).toLocaleString("en-IN", {
                              day: "2-digit",
                              month: "2-digit",
                              year: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                              timeZone: "Asia/Kolkata",
                            })
                          : "-"}
                      </p>
                    </div>
                    <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-text-subtle">{n.message}</p>
                    <p className="nums mt-1 text-xs text-text-subtle">{n.read} of {n.total} read</p>
                  </div>
                  {/* Sends from before batches existed have no id: they stay as they were, with no undo. */}
                  {n.batchId ? <UndoSendButton batchId={n.batchId} title={n.title} count={n.total} read={n.read} /> : null}
                </li>
              ))}
            </ul>
          )}
        </PanelBody>
      </Panel>
    </div>
  );
}

type Send = { key: string; batchId: string | null; title: string; type: string; message: string; createdAt: Date | null; total: number; read: number; interns: number; employers: number };

/** The 15 newest sends, one row each: rows of one batch are folded together; older rows with no batch id stay one each. */
async function recentSends(db: ReturnType<typeof getDb>): Promise<Send[]> {
  const n = schema.notifications;
  const batch = sql`${n.data}->>${sql.raw(`'${BATCH_KEY}'`)}`;
  const auto = sql.join(AUTO_NOTIFICATION_TYPES.map((t) => sql`${t}`), sql`, `);
  const r = await db.execute(sql`
    SELECT coalesce(${batch}, ${n.id}) AS key, max(${batch}) AS batch_id, min(${n.title}) AS title, min(${n.type}) AS type,
           min(${n.message}) AS message, (max(${n.createdAt}) AT TIME ZONE 'UTC') AS created_at,
           count(*)::int AS total, (count(*) FILTER (WHERE ${n.isRead}))::int AS read,
           (count(*) FILTER (WHERE ${n.recipientType} = 'intern'))::int AS interns,
           (count(*) FILTER (WHERE ${n.recipientType} = 'employer'))::int AS employers
      FROM ${n} WHERE ${n.type} NOT IN (${auto}) GROUP BY 1 ORDER BY max(${n.createdAt}) DESC LIMIT 15`);
  return (r.rows as Record<string, unknown>[]).map((x) => ({
    key: String(x.key),
    batchId: x.batch_id ? String(x.batch_id) : null,
    title: String(x.title),
    type: String(x.type),
    message: String(x.message),
    createdAt: (x.created_at as Date | null) ?? null,
    total: Number(x.total),
    read: Number(x.read),
    interns: Number(x.interns),
    employers: Number(x.employers),
  }));
}
