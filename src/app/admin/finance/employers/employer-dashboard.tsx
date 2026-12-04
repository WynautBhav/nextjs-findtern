import { FinanceHeader } from "@/components/admin/finance/finance-header";
import { InternTreeDiagram, type TreeEdge, type TreeNode } from "@/components/admin/finance/intern-tree";
import { ViewTabs } from "@/components/admin/finance/section-view";
import { AdminLoadError } from "@/components/admin/panel";
import { formatMoneyTotal, type Money } from "@/lib/admin/billing/currency";
import { employerLeadTabs, financeHref, SECTION_PATH, VIEW_LABEL, VIEWS } from "@/lib/admin/finance/contract";
import { BRANCH_LABEL, BRANCHES, employerTree, MONEY_HEADER, NODE_TITLE, type Branch, type EmployerTree, type EmpTreeNode, type NodeStat } from "@/lib/admin/finance/employer-tree";
import { loadEmployerTreeInput } from "@/lib/admin/finance/employer-tree-load";

const n = (x: number) => x.toLocaleString("en-IN");
const plural = (k: number, one: string, many: string) => `${n(k)} ${k === 1 ? one : many}`;
/** ₹ and $ apart ("₹1,20,000 + $450"), never one blended figure (owner, 4 Dec 2026). */
const money = (m: Money) => (m.inr || m.usd ? formatMoneyTotal(m, "split") : "nothing received yet");
const list = (node: EmpTreeNode) => `/api/admin/finance/employers/dashboard?node=${node}`;

/** One node: its count large, its money (and, below "Proposal sent", how many employers) under it. */
function node(id: EmpTreeNode, label: string, s: NodeStat, opts: { offers?: boolean; extra?: string; lead?: boolean } = {}): TreeNode {
  const suffix = id === "total" ? "" : id.slice(id.startsWith("drive") ? 5 : 6);
  // Employers: what they paid. Offers: how many employers, and what that kind of offer brought in, named.
  const has = s.money.inr > 0 || s.money.usd > 0;
  const got = opts.offers ? `${MONEY_HEADER[suffix]}: ${has ? money(s.money) : "none yet"}` : has ? `Paid ${money(s.money)}` : "Nothing paid yet";
  const sub = s.count === 0 ? "None yet" : [opts.offers ? plural(s.employers, "employer", "employers") : null, got, opts.extra].filter(Boolean).join(" · ");
  return {
    id,
    label,
    value: n(s.count),
    sub,
    breakdown: list(id),
    lit: s.count > 0,
    lead: opts.lead,
    storage: "emp-dash",
  };
}

/**
 * The owner's sketch as drawn, left to right: Total employers → Drive / Direct → Proposal sent / No proposal / Not
 * onboarded → Internship offer / Full-time offer → Hired intern / Full-time hired → Full-time converted / Payroll →
 * Payroll. Flow thickness is the count going that way. The two payroll nodes stay apart in both branches.
 */
function build(t: EmployerTree) {
  const per = (b: Branch) => {
    const x = t[b];
    const k = (s: string) => `${b}${s}` as EmpTreeNode;
    return {
      branch: node(k(""), BRANCH_LABEL[b], x.all, { extra: b === "drive" && t.both ? `${n(t.both)} also direct` : undefined }),
      stages: [node(k("-sent"), NODE_TITLE["-sent"], x.sent), node(k("-none"), NODE_TITLE["-none"], x.none), node(k("-noonb"), NODE_TITLE["-noonb"], x.notOnboarded)],
      offers: [node(k("-int"), NODE_TITLE["-int"], x.intOffer, { offers: true }), node(k("-ft"), NODE_TITLE["-ft"], x.ftOffer, { offers: true })],
      hired: [
        node(k("-int-hired"), NODE_TITLE["-int-hired"], x.intHired, { offers: true, extra: x.openConversions ? `${plural(x.openConversions, "conversion offer", "conversion offers")} open` : undefined }),
        node(k("-ft-hired"), NODE_TITLE["-ft-hired"], x.ftHired, { offers: true }),
      ],
      next: [node(k("-conv"), NODE_TITLE["-conv"], x.converted, { offers: true }), node(k("-ft-pay"), "Payroll", x.ftPayroll, { offers: true })],
      last: [node(k("-conv-pay"), "Payroll", x.convertedPayroll, { offers: true }), { id: `${b}-gap`, label: "", value: "", spacer: true }],
      edges: [
        { from: "total", to: k(""), weight: x.all.count, lit: true },
        { from: k(""), to: k("-sent"), weight: x.sent.count, lit: true },
        { from: k(""), to: k("-none"), weight: x.none.count },
        { from: k(""), to: k("-noonb"), weight: x.notOnboarded.count },
        { from: k("-sent"), to: k("-int"), weight: x.intOffer.count, lit: true },
        { from: k("-sent"), to: k("-ft"), weight: x.ftOffer.count, lit: true },
        { from: k("-int"), to: k("-int-hired"), weight: x.intHired.count, lit: true },
        { from: k("-int-hired"), to: k("-conv"), weight: x.converted.count, lit: true },
        { from: k("-conv"), to: k("-conv-pay"), weight: x.convertedPayroll.count, lit: true },
        { from: k("-ft"), to: k("-ft-hired"), weight: x.ftHired.count, lit: true },
        { from: k("-ft-hired"), to: k("-ft-pay"), weight: x.ftPayroll.count, lit: true },
      ] satisfies TreeEdge[],
    };
  };
  const total = node("total", "Total employers", t.total, { lead: true });
  const [d, x] = BRANCHES.map(per);
  const columns: TreeNode[][] = [[total], [d.branch, x.branch], [...d.stages, ...x.stages], [...d.offers, ...x.offers], [...d.hired, ...x.hired], [...d.next, ...x.next], [...d.last, ...x.last]];
  const outlineOf = (b: typeof d) => [
    { ...b.branch, depth: 1 },
    { ...b.stages[0], depth: 2 },
    { ...b.offers[0], depth: 3 },
    { ...b.hired[0], depth: 4 },
    { ...b.next[0], depth: 5 },
    { ...b.last[0], depth: 6 },
    { ...b.offers[1], depth: 3 },
    { ...b.hired[1], depth: 4 },
    { ...b.next[1], depth: 5 },
    { ...b.stages[1], depth: 2 },
    { ...b.stages[2], depth: 2 },
  ];
  return { columns, edges: [...d.edges, ...x.edges], outline: [{ ...total, depth: 0 }, ...outlineOf(d), ...outlineOf(x)] };
}

/** Billing & payments › Employers › Dashboard: where every employer came from, how far it got, and what its offers brought in. */
export async function EmployerDashboard() {
  const input = await loadEmployerTreeInput().catch((e) => (console.error("[finance/employers] tree load failed", e), null));
  const t = input ? employerTree(input) : null;
  const hires = t ? BRANCHES.reduce((s, b) => s + t[b].intHired.count + t[b].ftHired.count + t[b].converted.count, 0) : 0;
  const subtitle = t ? `${n(t.total.count)} employers · ${n(t.drive.all.count)} drive, ${n(t.direct.all.count)} direct · ${plural(hires, "hire", "hires")}` : undefined;
  const view = t ? build(t) : null;

  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <FinanceHeader section="employers" subtitle={subtitle} />
      <ViewTabs label="Employer billing" active="dashboard" items={[...employerLeadTabs(), ...VIEWS.employers.map((v) => ({ key: v, label: VIEW_LABEL[v] ?? v, href: financeHref("employers", { view: v }) }))]} />
      {t && view ? (
        <section aria-labelledby="emp-tree-title" className="overflow-hidden rounded-[var(--radius-admin-card)] bg-[color:var(--admin-deep)] p-5 text-[color:var(--admin-deep-ink)] sm:p-7">
          <div className="mb-6 flex flex-wrap items-baseline justify-between gap-3">
            <h2 id="emp-tree-title" className="text-base font-semibold">
              From sign-up to payroll
            </h2>
            <p className="text-xs text-[color:color-mix(in_srgb,var(--admin-deep-ink)_72%,transparent)]">Employers, then their offers. Pick any number for its list.</p>
          </div>
          <InternTreeDiagram
            label="Employer money tree"
            grid="lg:grid-cols-[minmax(0,0.9fr)_minmax(0,0.95fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.95fr)] lg:gap-x-6"
            {...view}
          />
        </section>
      ) : (
        <AdminLoadError what="the employer dashboard" retryHref={SECTION_PATH.employers} />
      )}
    </div>
  );
}
