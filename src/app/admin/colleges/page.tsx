import { count, inArray, sql } from "drizzle-orm";

import { AdminTabs, type AdminTabItem } from "@/components/admin/admin-tabs";
import { AddCollegeButton, CollegeFeeSetting } from "@/components/admin/college-partners-manager";
import { getSetting } from "@/lib/platform-settings";
import { DataTable, IdentityCell } from "@/components/admin/data-table";
import { AdminLoadError, AdminPageHeader, Panel } from "@/components/admin/panel";
import { StatusBadge } from "@/components/admin/status-badge";
import { ViewAsButton } from "@/components/admin/view-as-button";
import { canViewAs } from "@/lib/admin/impersonation";
import { flattenParams, parsePageRequest, searchAny, toPage, toQueryString } from "@/lib/admin/params";
import { canWrite } from "@/lib/admin/permissions";
import { getSession } from "@/lib/auth";
import { q } from "@/lib/college/sql";
import { getDb, schema } from "@/lib/db";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { loadDashboardBoard, type BoardCollege } from "@/lib/admin/dashboard-board";
import { COLLEGE_HEALTH, collegeJourney, weeklyReportRows } from "@/lib/admin/college-journey";
import { WeeklyCollegeReportButton } from "@/components/admin/weekly-college-report-button";

export const dynamic = "force-dynamic";

/** Headers for the journey columns, from the dashboard's own stop names. */
const collegeJourneyLabels = collegeJourney({ funnel: { onboarded: [], verified: [], profile80: [], aiScored: [], gotOffer: [], hired: [] } }).map((s) => s.label);

type View = "" | "students" | "withdrawals";

export default async function AdminCollegesPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = flattenParams(await searchParams);
  const session = await getSession();
  const canEdit = canWrite(session?.permissions, "/admin/colleges");
  const viewAs = await canViewAs(session?.uid, session?.permissions);
  const req = parsePageRequest(params);
  const view: View = params.view === "students" || params.view === "withdrawals" ? params.view : "";
  const db = getDb();
  const c = schema.colleges;
  const cid = q(c, c.id);

  const hasStudents = sql`EXISTS (SELECT 1 FROM ${schema.collegeMemberships} m WHERE m.college_id = ${cid} AND m.left_at IS NULL)`;
  const hasRequest = sql`EXISTS (SELECT 1 FROM ${schema.collegePayouts} p WHERE p.college_id = ${cid} AND p.status = 'requested')`;
  const viewWhere = {
    "": sql`${c.isPartner}`,
    students: sql`NOT ${c.isPartner} AND ${hasStudents}`,
    withdrawals: hasRequest,
  } satisfies Record<View, ReturnType<typeof sql>>;
  // A search looks through the whole directory and ignores the view, so a partner or a college
  // with students is never hidden by the tab it happens to be on.
  const where = req.search
    ? // The two codes have no trigram index, so they match exactly (as membership.ts does); name/city stay substring.
      sql`(${searchAny([sql`${c.name}`, sql`${c.city}`], req.search)} OR ${c.aisheCode} = ${req.search.trim().toUpperCase()} OR ${c.code} = ${req.search.trim().toUpperCase()})`
    : viewWhere[view];

  let loaded;
  try {
    // The dashboard's per-college journey and health (one source with the dashboard's Colleges tab and its weekly report).
    // Never takes the page down: on a failure the new columns show "-" and the rest of the list still loads.
    const boardPromise = loadDashboardBoard().catch((error) => {
      console.error("[admin/colleges] dashboard board", error);
      return null;
    });
    const [[{ total }], [{ partners }], [{ withStudents }], [{ withdrawals }]] = await Promise.all([
      db.select({ total: count() }).from(c).where(where),
      db.select({ partners: count() }).from(c).where(viewWhere[""]),
      db.select({ withStudents: count() }).from(c).where(viewWhere.students),
      db.select({ withdrawals: count() }).from(c).where(viewWhere.withdrawals),
    ]);
    const page = Math.min(req.page, Math.max(1, Math.ceil(total / req.perPage))); // a page past the end shows the last one
    const rows = await db
      .select({
        college: c,
        members: sql<number>`(SELECT count(*)::int FROM ${schema.collegeMemberships} m WHERE m.college_id = ${cid} AND m.left_at IS NULL)`,
        drives: sql<number>`(SELECT count(*)::int FROM ${schema.collegeDrives} d WHERE d.college_id = ${cid})`,
        openRequest: hasRequest.mapWith(Boolean),
        balance: sql<number>`(SELECT coalesce(sum(w.amount_minor), 0)::int FROM ${schema.collegeWalletEntries} w WHERE w.college_id = ${cid})`,
      })
      .from(c)
      .where(where)
      .orderBy(sql`${c.isPartner} DESC`, c.name, c.id)
      .limit(req.perPage)
      .offset((page - 1) * req.perPage);
    const ids = rows.map((r) => r.college.id).concat("");
    const [seatCodes, officers] = await Promise.all([
      db
        .select({ collegeId: schema.promoCodes.collegeId, maxUsages: schema.promoCodes.maxUsages, usedCount: schema.promoCodes.usedCount })
        .from(schema.promoCodes)
        .where(inArray(schema.promoCodes.collegeId, ids)),
      db
        .select({ collegeId: schema.collegeAdmins.collegeId, name: schema.collegeAdmins.name, lastLoginAt: schema.collegeAdmins.lastLoginAt })
        .from(schema.collegeAdmins)
        .where(sql`${schema.collegeAdmins.isActive} AND ${inArray(schema.collegeAdmins.collegeId, ids)}`),
    ]);
    const lines = new Map<string, BoardCollege>(((await boardPromise)?.colleges ?? []).map((l) => [l.id, l]));
    loaded = { total, partners, withStudents, withdrawals, page, rows, seatCodes, officers, lines };
  } catch (error) {
    console.error("[admin/colleges]", error);
    loaded = null;
  }

  const feeMinor = Number(await getSetting("college_fee_per_student_minor"));
  const header = (subtitle?: string) => (
    <AdminPageHeader title="Colleges" subtitle={subtitle} action={canEdit ? <AddCollegeButton /> : undefined} />
  );
  if (!loaded) {
    return (
      <div className="space-y-4">
        {header()}
        <Panel>
          <AdminLoadError what="the college list" retryHref="/admin/colleges" />
        </Panel>
      </div>
    );
  }

  const { rows, seatCodes, officers, lines } = loaded;
  // One journey stop as a column: who got this far, and under it who is still there (as on the dashboard).
  const stopCol = (i: number) => ({
    header: collegeJourneyLabels[i],
    align: "right" as const,
    cell: (r: (typeof rows)[number]) => {
      const line = lines.get(r.college.id);
      if (!line) return i === 0 ? formatNumber(r.members) : <span className="text-text-subtle">-</span>;
      const s = collegeJourney(line)[i];
      const last = i === collegeJourneyLabels.length - 1;
      return (
        <div className="nums whitespace-nowrap">
          <span className="block font-medium text-foreground">{formatNumber(s.reached.length)}</span>
          {!last ? <span className="block text-xs text-text-subtle">{s.waiting.length ? `${formatNumber(s.waiting.length)} still here` : "none here"}</span> : null}
          {s.skipped.length ? <span className="block text-xs text-text-subtle">{formatNumber(s.skipped.length)} moved on without it</span> : null}
        </div>
      );
    },
  });
  const pg = toPage(rows, loaded.total, loaded.page, req.perPage);
  const viewHref = (v: View) => `/admin/colleges${toQueryString({ ...params, view: v, q: "", page: "" })}`;
  const tabs: AdminTabItem[] = [
    { key: "", label: "Partners", count: loaded.partners, href: viewHref("") },
    { key: "students", label: "Not partners, with students", count: loaded.withStudents, href: viewHref("students") },
    { key: "withdrawals", label: "Withdrawals to pay", count: loaded.withdrawals, href: viewHref("withdrawals") },
  ];

  return (
    <div className="space-y-4">
      {header(
        req.search
          ? `${formatNumber(loaded.total)} ${loaded.total === 1 ? "college matches" : "colleges match"} in the whole directory. Open one to make it a partner.`
          : `${formatNumber(loaded.partners)} partner ${loaded.partners === 1 ? "college" : "colleges"}. Search to find any college in the directory.`,
      )}
      <Panel>
        <div className="p-5">
          <CollegeFeeSetting feeMinor={feeMinor} canEdit={canEdit} />
        </div>
      </Panel>
      {/* While searching no tab is selected: the search covers every college. */}
      <AdminTabs items={tabs} active={req.search ? "none" : view} label="College views" />
      <DataTable
        basePath="/admin/colleges"
        params={params}
        page={pg.page}
        pages={pg.pages}
        total={pg.total}
        perPage={pg.perPage}
        rows={rows}
        rowKey={(r) => r.college.id}
        rowHref={(r) => `/admin/colleges/${r.college.id}`}
        keyboardNav
        noun="colleges"
        caption="Colleges"
        searchPlaceholder="Search name, city, AISHE or college code"
        empty={
          view === "withdrawals"
            ? { title: "No withdrawals waiting", body: "When a college asks to withdraw its wallet balance, it shows up here." }
            : view === "students"
              ? { title: "No other colleges with students", body: "Colleges that are not partners but have students signed up appear here." }
              : { title: "No partner colleges yet", body: canEdit ? "Use Add college, then issue its placement officer a login once the first seat batch is paid." : "Partner colleges appear here once they are added." }
        }
        columns={[
          {
            header: "College",
            cell: ({ college: r, openRequest }) => (
              <div className="min-w-0 lg:max-w-80">
                <IdentityCell
                  name={r.name}
                  id={r.id}
                  href={`/admin/colleges/${r.id}`}
                  sub={[r.code ? `Code ${r.code}` : null, r.city].filter(Boolean).join(" · ") || undefined}
                />
                {openRequest || !r.isActive ? (
                  <div className="mt-1.5 flex flex-wrap gap-1.5 pl-[3.25rem]">
                    {openRequest ? <StatusBadge tone="warning" label="Withdrawal requested" dot={false} className="h-5" /> : null}
                    {!r.isActive ? <StatusBadge tone="neutral" label="Inactive" dot={false} className="h-5" /> : null}
                  </div>
                ) : null}
              </div>
            ),
          },
          // Students is the dashboard's Onboarded stop (the college's active memberships); the rest follow it.
          { ...stopCol(0), header: "Students" },
          { header: "On roster", align: "right", cell: (r) => { const line = lines.get(r.college.id); return line ? formatNumber(line.roster) : <span className="text-text-subtle">-</span>; } },
          ...[1, 2, 3, 4, 5].map(stopCol),
          {
            header: "Seats used",
            align: "right",
            cell: (r) => {
              const seat = seatCodes.find((s) => s.collegeId === r.college.id);
              if (seat) return `${formatNumber(seat.usedCount)} of ${formatNumber(seat.maxUsages ?? 0)}`;
              return r.college.isPartner ? <span className="text-text-subtle">Awaiting payment</span> : <span className="text-text-subtle">-</span>;
            },
          },
          {
            header: "Drives",
            align: "right",
            cell: (r) => {
              const line = lines.get(r.college.id);
              return (
                <div className="nums whitespace-nowrap">
                  <span className="block text-foreground">{formatNumber(r.drives)}</span>
                  {line ? <span className="block text-xs text-text-subtle">{formatNumber(line.activeDrives)} active of {formatNumber(line.drives)} not turned off</span> : null}
                </div>
              );
            },
          },
          { header: "Wallet", align: "right", cell: (r) => <span className="nums">{formatMoney(r.balance, "INR", { zeroLabel: false })}</span> },
          {
            header: "Health",
            cell: (r) => {
              const line = lines.get(r.college.id);
              if (!line) return <span className="text-text-subtle">-</span>;
              return (
                <dl className="grid grid-cols-[auto_auto] gap-x-2 text-xs whitespace-nowrap">
                  {COLLEGE_HEALTH.map((h) => (
                    <div key={h.k} className="contents">
                      <dt className="text-text-subtle">{h.l}</dt>
                      <dd className="nums text-right text-foreground">{formatNumber(line.health[h.k].length)}</dd>
                    </div>
                  ))}
                </dl>
              );
            },
          },
          {
            header: "Placement officer",
            cell: (r) => {
              const mine = officers.filter((o) => o.collegeId === r.college.id);
              if (mine.length === 0) return <span className="text-text-subtle">No login yet</span>;
              const [first] = mine;
              return (
                <div className="min-w-0">
                  <span className="block font-medium text-foreground">
                    {first.name}
                    {mine.length > 1 ? <span className="font-normal text-text-subtle"> +{mine.length - 1} more</span> : null}
                  </span>
                  <span className="block text-xs text-text-subtle">{first.lastLoginAt ? `Signed in ${formatDate(first.lastLoginAt)}` : "Never signed in"}</span>
                </div>
              );
            },
          },
          {
            header: "Weekly report",
            align: "right",
            cell: (r) => {
              const line = lines.get(r.college.id);
              return line ? <WeeklyCollegeReportButton name={line.name} rows={weeklyReportRows(line)} label="Download" /> : <span className="text-text-subtle">-</span>;
            },
          },
          ...(viewAs
            ? [{ header: "College portal", align: "right" as const, cell: (r: (typeof rows)[number]) => <ViewAsButton targetType="college" targetId={r.college.id} label="View as college" /> }]
            : []),
        ]}
      />
    </div>
  );
}
