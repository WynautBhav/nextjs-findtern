import type { Metadata } from "next";
import Link from "next/link";

import { InternHeader } from "@/components/admin/finance/intern-header";
import { InternTreeDiagram, type TreeEdge, type TreeNode } from "@/components/admin/finance/intern-tree";
import { AdminLoadError, Panel, PanelHeader } from "@/components/admin/panel";
import { formatMoneyTotal, type Money } from "@/lib/admin/billing/currency";
import { financeHref, internTabPath } from "@/lib/admin/finance/contract";
import { internTree, TREE_SCOPE_LABEL, TREE_SCOPES, type InternTree, type TreeInput, type TreeScope } from "@/lib/admin/finance/intern-tree";
import { loadInternTreeInput } from "@/lib/admin/finance/intern-tree-load";
import { flattenParams, type RawSearchParams } from "@/lib/admin/params";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Intern billing · Finance · Admin" };
export const dynamic = "force-dynamic";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const n = (x: number) => x.toLocaleString("en-IN");
const money = (m: Money) => formatMoneyTotal(m, "split");
const inr = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false });
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—");
const scopeHref = (s: TreeScope) => (s === "paid" ? internTabPath("dashboard") : `${internTabPath("dashboard")}?scope=${s}`);
/** A fee figure, or why it is missing: hires whose paid order recorded no fee are "not on file", never a ₹0 charge. */
const feeSub = (missing: number, fallback: string) => (missing ? `${plural(missing, "hire", "hires")} with no fee on file` : fallback);
const plural = (k: number, one: string, many: string) => `${n(k)} ${k === 1 ? one : many}`;

function build(t: InternTree): { columns: TreeNode[][]; edges: TreeEdge[]; outline: (TreeNode & { depth: number })[] } {
  const inScope = (g: string) => g !== "unpaid" && (t.scope === "paid" || g === t.scope);
  const groups: TreeNode[] = t.groups.map((g) => ({
    id: `g-${g.key}`,
    label: g.label,
    value: n(g.count),
    sub: `${pct(g.count, t.signedUp)} of sign-ups${g.waived ? ` · ${n(g.waived)} fully waived` : ""}`,
    href: g.key === "unpaid" ? "/admin/interns?payment=unpaid" : scopeHref(g.key as TreeScope),
    lit: inScope(g.key),
    current: g.key === t.scope,
  }));
  const signed: TreeNode = { id: "signed", label: "Total signed up", value: n(t.signedUp), sub: "Every intern account", lit: true };
  const paid: TreeNode = { id: "paid", label: t.scope === "paid" ? "All paid" : TREE_SCOPE_LABEL[t.scope], value: n(t.paid), sub: `${n(t.hired)} hired · ${pct(t.hired, t.paid)}`, lit: true, lead: true, href: financeHref("candidates", { view: "fees", ...(t.scope !== "paid" ? { route: t.scope } : {}) }) };
  const tracks: TreeNode[] = [
    { id: "t-intern", label: "Hired on internship", value: n(t.internship.students), sub: `Students · ${plural(t.internship.hires, "hire", "hires")}`, lit: true },
    { id: "t-ft", label: "Hired on full time", value: n(t.fulltime.students), sub: `Students · ${plural(t.fulltime.hires, "hire", "hires")}`, lit: true, href: financeHref("employers", { view: "payments", type: "fulltime" }) },
    { id: "t-payroll", label: "Payroll hired", value: n(t.payroll.students), sub: "Students on Findtern payroll", lit: true, href: internTabPath("payroll") },
    { id: "t-none", label: "Not hired yet", value: n(t.notHired), sub: "Students, paid, no hire" },
  ];
  const bands: TreeNode[] = t.internship.bands.map((b) => ({ id: `b-${b.id ?? "none"}`, label: b.label, value: n(b.count), sub: plural(b.count, "hire", "hires"), lit: b.count > 0 }));
  const leaves: TreeNode[] = [
    { id: "m-hire", label: "Hiring fee + stipend", value: money(t.internship.hiringFee), sub: `${feeSub(t.internship.feeNotOnFile, "Hiring fees received")} · + ${inr(t.internship.stipendInr)} stipend paid to interns`, lit: true, href: financeHref("employers", { view: "payments", type: "internship" }) },
    { id: "m-ft", label: "Consultancy fees", value: money(t.fulltime.consultancyFee), sub: feeSub(t.fulltime.feeNotOnFile, "Full-time hiring fees received"), lit: true, href: financeHref("employers", { view: "payments", type: "fulltime" }) },
    { id: "m-payroll", label: "Payroll fees", value: money(t.payroll.payrollFee), sub: "Paid payroll invoices, less salary", lit: true, href: internTabPath("payroll") },
  ];
  const edges: TreeEdge[] = [
    ...t.groups.map((g) => ({ from: "signed", to: `g-${g.key}`, weight: g.count, lit: inScope(g.key) })),
    ...t.groups.filter((g) => inScope(g.key)).map((g) => ({ from: `g-${g.key}`, to: "paid", weight: g.count, lit: true })),
    { from: "paid", to: "t-intern", weight: t.internship.students, lit: true },
    { from: "paid", to: "t-ft", weight: t.fulltime.students, lit: true },
    { from: "paid", to: "t-payroll", weight: t.payroll.students, lit: true },
    { from: "paid", to: "t-none", weight: t.notHired },
    ...t.internship.bands.map((b) => ({ from: "t-intern", to: `b-${b.id ?? "none"}`, weight: b.count, lit: true })),
    ...t.internship.bands.map((b) => ({ from: `b-${b.id ?? "none"}`, to: "m-hire", weight: b.count, lit: true })),
    { from: "t-ft", to: "m-ft", weight: t.fulltime.hires, lit: true },
    { from: "t-payroll", to: "m-payroll", weight: t.payroll.hires, lit: true },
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
    { ...leaves[2], depth: 3 },
    { ...tracks[3], depth: 2 },
  ];
  return { columns: [[signed], groups, [paid], tracks, bands, leaves], edges, outline };
}

/** "Same as above", side by side: each paid group's hires and what they brought in, and the total over all three. */
function GroupTable({ input, scope }: { input: TreeInput; scope: TreeScope }) {
  const rows = (["full", "promo", "college", "paid"] as const).map((s) => ({ s, t: internTree(input, s) }));
  const head = "px-3 py-2 text-xs font-normal text-text-subtle";
  return (
    <Panel>
      <PanelHeader title="Each group, side by side" description="Hires and money per fee group. Pick a row to draw its tree." />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b border-[color:var(--admin-rule)] text-left">
              <th scope="col" className={head}>Group</th>
              <th scope="col" className={cn(head, "text-right")}>Students</th>
              <th scope="col" className={cn(head, "text-right")}>Students hired</th>
              <th scope="col" className={cn(head, "text-right")}>Hire rate</th>
              <th scope="col" className={cn(head, "text-right")}>Hiring fees</th>
              <th scope="col" className={cn(head, "text-right")}>Consultancy</th>
              <th scope="col" className={cn(head, "text-right")}>Payroll fees</th>
              <th scope="col" className={cn(head, "text-right")}>Stipend paid out</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ s, t }) => {
              const hired = t.hired;
              const total = s === "paid";
              return (
                <tr key={s} aria-current={s === scope ? "true" : undefined} className={cn("border-b border-[color:var(--admin-rule)] last:border-0", total && "font-semibold", s === scope && "bg-brand-50")}>
                  <th scope="row" className="px-3 py-2.5 text-left font-medium">
                    <Link href={scopeHref(s)} className={cn("rounded-sm underline-offset-4 hover:underline", FOCUS)}>
                      {total ? "All paid students" : TREE_SCOPE_LABEL[s]}
                    </Link>
                  </th>
                  <td className="nums px-3 py-2.5 text-right tabular-nums">{n(t.paid)}</td>
                  <td className="nums px-3 py-2.5 text-right tabular-nums">{n(hired)}</td>
                  <td className="nums px-3 py-2.5 text-right tabular-nums text-text-subtle">{pct(hired, t.paid)}</td>
                  <td className="nums px-3 py-2.5 text-right tabular-nums">{money(t.internship.hiringFee)}</td>
                  <td className="nums px-3 py-2.5 text-right tabular-nums">{money(t.fulltime.consultancyFee)}</td>
                  <td className="nums px-3 py-2.5 text-right tabular-nums">{money(t.payroll.payrollFee)}</td>
                  <td className="nums px-3 py-2.5 text-right tabular-nums">{inr(t.internship.stipendInr)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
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
  const t = input ? internTree(input, scope) : null;
  const all = input ? internTree(input, "paid") : null;
  const subtitle = all ? `${n(all.signedUp)} signed up · ${n(all.paid)} paid · ${pct(all.hired, all.paid)} of them hired` : undefined;
  const view = t ? build(t) : null;

  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <InternHeader tab="dashboard" subtitle={subtitle} />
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
        </>
      ) : (
        <AdminLoadError what="the intern dashboard" retryHref={internTabPath("dashboard")} />
      )}
    </div>
  );
}
