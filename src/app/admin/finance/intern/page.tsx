import type { Metadata } from "next";
import Link from "next/link";

import { InternHeader } from "@/components/admin/finance/intern-header";
import { InternTreeDiagram, type TreeEdge, type TreeNode } from "@/components/admin/finance/intern-tree";
import { BreakdownTrigger } from "@/components/admin/finance/smart-table";
import { AdminLoadError, Panel, PanelHeader } from "@/components/admin/panel";
import { formatMoneyTotal, type Money } from "@/lib/admin/billing/currency";
import { INTERN_EXTRA_PAGES, internTabPath } from "@/lib/admin/finance/contract";
import { BAND_RANGE, hiringFeeLabel, internTree, TREE_SCOPE_LABEL, TREE_SCOPES, type InternTree, type TreeInput, type TreeScope } from "@/lib/admin/finance/intern-tree";
import type { TreeNodeKey } from "@/lib/admin/finance/intern-tree-breakdown";
import { loadInternTreeInput } from "@/lib/admin/finance/intern-tree-load";
import { flattenParams, type RawSearchParams } from "@/lib/admin/params";
import { getPricingConfig } from "@/lib/platform-settings";
import { CandidateLedger } from "@/components/admin/finance/candidate-ledger";
import { loadCandidateLedger } from "@/lib/admin/finance/candidate-ledger-load";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Intern billing · Finance · Admin" };
export const dynamic = "force-dynamic";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const n = (x: number) => x.toLocaleString("en-IN");
const money = (m: Money) => formatMoneyTotal(m, "split");
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—");
const scopeHref = (s: TreeScope) => (s === "paid" ? internTabPath("dashboard") : `${internTabPath("dashboard")}?scope=${s}`);
const plural = (k: number, one: string, many: string) => `${n(k)} ${k === 1 ? one : many}`;
/** The JSON list behind a figure, for its pop-up (intern-tree-breakdown.ts). */
const list = (node: TreeNodeKey, scope: TreeScope) => `/api/admin/finance/intern/dashboard?node=${node}&scope=${scope}`;

/**
 * The tree's nodes and flows. Owner spec, 3 Dec 2026: every figure opens its list; hires count over both tracks (a
 * student hired on an internship and then full time is two hires), bands are Findtern Score bands, the hiring-fee card
 * shows counts only, and payroll and money paid out stay off the dashboard (Payroll, Stipend tabs).
 */
function build(t: InternTree, input: TreeInput, hiringFee: string | undefined): { columns: TreeNode[][]; edges: TreeEdge[]; outline: (TreeNode & { depth: number })[] } {
  const inScope = (g: string) => g !== "unpaid" && (t.scope === "paid" || g === t.scope);
  const ftHires = t.fulltime.hires + t.payroll.hires;
  const ftStudents = new Set(input.hires.filter((h) => h.track !== "internship" && inScopeOf(input, t.scope, h.internId)).map((h) => h.internId)).size;
  const groups: TreeNode[] = t.groups.map((g) => ({
    id: `g-${g.key}`,
    label: g.label,
    value: n(g.count),
    sub: `${pct(g.count, t.signedUp)} of sign-ups${g.waived ? ` · ${n(g.waived)} fully waived` : ""}`,
    breakdown: list(`g-${g.key}` as TreeNodeKey, t.scope),
    lit: inScope(g.key),
    current: g.key === t.scope,
  }));
  const signed: TreeNode = { id: "signed", label: "Total signed up", value: n(t.signedUp), sub: "Every intern account", lit: true, breakdown: list("signed", t.scope) };
  const paid: TreeNode = {
    id: "paid",
    label: t.scope === "paid" ? "All paid" : TREE_SCOPE_LABEL[t.scope],
    // The card is the hires (owner spec: Paid the full fee = 5 internship + 1 full time = 6 hired), so its pop-up's rows equal its figure.
    value: `${n(t.hires)} hired`,
    sub: `${n(t.internship.hires)} internship + ${n(ftHires)} full time · of ${plural(t.paid, "paid student", "paid students")}`,
    lit: true,
    lead: true,
    breakdown: list("hired", t.scope),
  };
  const tracks: TreeNode[] = [
    { id: "t-intern", label: "Hired on internship", value: n(t.internship.hires), sub: plural(t.internship.students, "student", "students"), lit: true, breakdown: list("t-intern", t.scope) },
    { id: "t-ft", label: "Hired on full time", value: n(ftHires), sub: plural(ftStudents, "student", "students"), lit: true, breakdown: list("t-ft", t.scope) },
    { id: "t-none", label: "Not hired yet", value: n(t.notHired), sub: "Students, paid, no hire", breakdown: list("t-none", t.scope) },
  ];
  const bands: TreeNode[] = t.internship.bands.map((b) => ({
    id: `b-${b.id ?? "none"}`,
    label: b.id ? `${b.label} band` : b.label,
    value: n(b.count),
    sub: b.id ? `Score ${BAND_RANGE[b.id]} · ${plural(b.count, "hire", "hires")}` : plural(b.count, "hire", "hires"),
    lit: b.count > 0,
    breakdown: list(`b-${b.id ?? "none"}` as TreeNodeKey, t.scope),
  }));
  // Counts only on the card (owner spec); the pop-up has the money, fee and stipend in two columns.
  const internHires = input.hires.filter((h) => h.track === "internship" && inScopeOf(input, t.scope, h.internId));
  const withFee = internHires.filter((h) => h.feeOnFile).length;
  const withStipend = internHires.filter((h) => (h.stipendReceived?.inr ?? 0) + (h.stipendReceived?.usd ?? 0) > 0).length;
  const ft = input.hires.filter((h) => (h.track === "fulltime" || h.track === "payroll") && inScopeOf(input, t.scope, h.internId));
  const campus = ft.filter((h) => h.channel === "campus").length;
  const leaves: TreeNode[] = [
    { id: "m-hire", label: hiringFee ? `Hiring fee (${hiringFee}) + stipend received` : "Hiring fee + stipend received", value: n(t.internship.hires), sub: `${n(withFee)} hiring ${withFee === 1 ? "fee" : "fees"} · ${n(withStipend)} paying stipend`, lit: true, breakdown: list("m-hire", t.scope) },
    { id: "m-ft", label: "Consulting fee (full time)", value: money(t.fulltime.consultancyFee), sub: `${n(ft.length - campus)} at 8.33% · ${n(campus)} at 1% (college drive)`, lit: true, breakdown: list("m-ft", t.scope) },
  ];
  const edges: TreeEdge[] = [
    ...t.groups.map((g) => ({ from: "signed", to: `g-${g.key}`, weight: g.count, lit: inScope(g.key) })),
    ...t.groups.filter((g) => inScope(g.key)).map((g) => ({ from: `g-${g.key}`, to: "paid", weight: g.count, lit: true })),
    { from: "paid", to: "t-intern", weight: t.internship.hires, lit: true },
    { from: "paid", to: "t-ft", weight: ftHires, lit: true },
    { from: "paid", to: "t-none", weight: t.notHired },
    ...t.internship.bands.map((b) => ({ from: "t-intern", to: `b-${b.id ?? "none"}`, weight: b.count, lit: true })),
    ...t.internship.bands.map((b) => ({ from: `b-${b.id ?? "none"}`, to: "m-hire", weight: b.count, lit: true })),
    { from: "t-ft", to: "m-ft", weight: ftHires, lit: true },
  ];
  const outline = [
    { ...signed, depth: 0 },
    ...groups.map((g) => ({ ...g, depth: 1 })),
    { ...paid, depth: 1 },
    { ...tracks[0], depth: 2 },
    ...bands.map((b) => ({ ...b, depth: 3 })),
    { ...leaves[0], depth: 3 },
    { ...tracks[1], depth: 2 },
    { ...leaves[1], depth: 3 },
    { ...tracks[2], depth: 2 },
  ];
  return { columns: [[signed], groups, [paid], tracks, bands, leaves], edges, outline };
}

/** Is this student in the tree's scope (paid, and in the group when one is picked)? The rule `internTree` counts by. */
function inScopeOf(input: TreeInput, scope: TreeScope, internId: string): boolean {
  const s = input.students.find((x) => x.id === internId);
  if (!s) return false;
  const g = s.cohort === "waived" ? "promo" : s.cohort;
  return g !== "unpaid" && (scope === "paid" || g === scope);
}

const CELL_BTN = cn("rounded-sm underline-offset-4 decoration-[color:var(--admin-hatch)] hover:underline", FOCUS);

/** "Same as above", side by side: each paid group's hires and the money they brought in. Incoming money only. */
function GroupTable({ input, scope }: { input: TreeInput; scope: TreeScope }) {
  const rows = (["full", "promo", "college", "paid"] as const).map((s) => ({ s, t: internTree(input, s) }));
  const head = "px-3 py-2 text-xs font-normal text-text-subtle";
  return (
    <Panel>
      <PanelHeader title="Each group, side by side" description="Hires and the money they brought in. Pick a group to draw its tree; pick a number for its list." />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-[color:var(--admin-rule)] text-left">
              <th scope="col" className={head}>Group</th>
              <th scope="col" className={cn(head, "text-right")}>Students</th>
              <th scope="col" className={cn(head, "text-right")}>Hires</th>
              <th scope="col" className={cn(head, "text-right")}>Hire rate</th>
              <th scope="col" className={cn(head, "text-right")}>Hiring fees</th>
              <th scope="col" className={cn(head, "text-right")}>Consulting fees</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ s, t }) => {
              const total = s === "paid";
              const name = total ? "All paid students" : TREE_SCOPE_LABEL[s];
              return (
                <tr key={s} aria-current={s === scope ? "true" : undefined} className={cn("border-b border-[color:var(--admin-rule)] last:border-0", total && "font-semibold", s === scope && "bg-brand-50")}>
                  <th scope="row" className="px-3 py-2.5 text-left font-medium">
                    <Link href={scopeHref(s)} className={cn("rounded-sm underline-offset-4 hover:underline", FOCUS)}>
                      {name}
                    </Link>
                  </th>
                  <td className="nums px-3 py-2.5 text-right tabular-nums">
                    <BreakdownTrigger href={list("paid", s)} label={`${name}: ${n(t.paid)} students. Open the list`} className={CELL_BTN} storageKey="intern-dash-students">
                      {n(t.paid)}
                    </BreakdownTrigger>
                  </td>
                  <td className="nums px-3 py-2.5 text-right tabular-nums">
                    <BreakdownTrigger href={list("hired", s)} label={`${name}: ${n(t.hires)} hires. Open the list`} className={CELL_BTN} storageKey="intern-dash-hires">
                      {n(t.hires)}
                    </BreakdownTrigger>
                  </td>
                  <td className="nums px-3 py-2.5 text-right tabular-nums text-text-subtle">{pct(t.hired, t.paid)}</td>
                  <td className="nums px-3 py-2.5 text-right tabular-nums">
                    <BreakdownTrigger href={list("m-hire", s)} label={`${name}: hiring fees. Open the list`} className={CELL_BTN} storageKey="intern-dash-m">
                      {money(t.internship.hiringFee)}
                    </BreakdownTrigger>
                  </td>
                  <td className="nums px-3 py-2.5 text-right tabular-nums">
                    <BreakdownTrigger href={list("m-ft", s)} label={`${name}: consulting fees. Open the list`} className={CELL_BTN} storageKey="intern-dash-m">
                      {money(t.fulltime.consultancyFee)}
                    </BreakdownTrigger>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="px-3 pb-3 text-xs text-text-subtle">Hire rate is students hired over students paid; a student hired twice is one student and two hires.</p>
    </Panel>
  );
}

/** Billing & payments › Intern › Dashboard: sign-ups → how the fee was settled → hires → the money each hire brought in. */
export default async function InternDashboardPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  const scope: TreeScope = (TREE_SCOPES as readonly string[]).includes(params.scope) ? (params.scope as TreeScope) : "paid";
  let input: TreeInput | null = null;
  try {
    input = await loadInternTreeInput();
  } catch (e) {
    console.error("[finance/intern] tree load failed", e);
  }
  const ledger = await loadCandidateLedger().catch((e) => {
    console.error("[finance/intern] ledger load failed", e);
    return null;
  });
  const t = input ? internTree(input, scope) : null;
  const all = input ? internTree(input, "paid") : null;
  const subtitle = all ? `${n(all.signedUp)} signed up · ${n(all.paid)} paid · ${pct(all.hired, all.paid)} of them hired` : undefined;
  const hiringFee = hiringFeeLabel(await getPricingConfig().catch(() => null));
  const view = t && input ? build(t, input, hiringFee) : null;

  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <InternHeader
        tab="dashboard"
        subtitle={subtitle}
        action={
          <nav aria-label="More intern billing" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {(Object.keys(INTERN_EXTRA_PAGES) as (keyof typeof INTERN_EXTRA_PAGES)[]).map((k) => (
              <Link key={k} href={internTabPath(k)} className={cn("rounded-sm font-medium underline-offset-4 hover:underline", FOCUS)}>
                {INTERN_EXTRA_PAGES[k]}
              </Link>
            ))}
          </nav>
        }
      />
      {t && view && input ? (
        <>
          <section aria-labelledby="tree-title" className="overflow-hidden rounded-[var(--radius-admin-card)] bg-[color:var(--admin-deep)] p-5 text-[color:var(--admin-deep-ink)] sm:p-7">
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
              <h2 id="tree-title" className="text-base font-semibold">
                From sign-up to hire
              </h2>
              <nav aria-label="Whose hires" className="flex gap-1 overflow-x-auto rounded-full bg-[color:color-mix(in_srgb,var(--admin-deep-ink)_9%,transparent)] p-1">
                {TREE_SCOPES.map((s) => (
                  <Link
                    key={s}
                    href={scopeHref(s)}
                    aria-current={s === scope ? "page" : undefined}
                    className={cn(
                      "inline-flex min-h-8 shrink-0 items-center whitespace-nowrap rounded-full px-3 text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--admin-deep-ink)]",
                      s === scope ? "bg-[color:var(--admin-deep-ink)] font-medium text-[color:var(--admin-deep)]" : "hover:bg-[color:color-mix(in_srgb,var(--admin-deep-ink)_12%,transparent)]",
                    )}
                  >
                    {s === "paid" ? "All paid" : TREE_SCOPE_LABEL[s]}
                  </Link>
                ))}
              </nav>
            </div>
            <InternTreeDiagram label={`Intern money tree: ${TREE_SCOPE_LABEL[scope]}`} {...view} />
            {t.outsideScope > 0 ? (
              <p className="mt-5 text-xs text-[color:color-mix(in_srgb,var(--admin-deep-ink)_72%,transparent)]">
                {plural(t.outsideScope, "hire is", "hires are")} of students whose fee is not settled, so they are not counted above.
              </p>
            ) : null}
          </section>
          <GroupTable input={input} scope={scope} />
          <Panel>
            <PanelHeader
              title="Candidate success and earnings"
              description="Everyone hired through Findtern: stipends and bonuses paid, payroll salary paid, and direct placement CTC. Pick a total for its breakdown."
            />
            <div className="px-[var(--admin-pad-panel)] pb-[var(--admin-pad-panel)]">
              {ledger ? <CandidateLedger rows={ledger} /> : <AdminLoadError what="the earnings ledger" retryHref={internTabPath("dashboard")} />}
            </div>
          </Panel>
        </>
      ) : (
        <AdminLoadError what="the intern dashboard" retryHref={internTabPath("dashboard")} />
      )}
    </div>
  );
}
