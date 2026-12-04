import { NO_MONEY, sumMoney, type Money } from "../billing/currency.ts";
import type { DataSet } from "./data-set.ts";

/**
 * Billing & payments › Employers › Dashboard (owner sketch, 4 Dec 2026): every employer, where they came from (a college
 * drive or direct), how far they got, and for those who sent offers, what each offer became and the money it brought in.
 * Pure: no DB, no React. `nodeMembers` is the one rule; the counts and every pop-up read it, so a card and its list agree.
 *
 * Owner rules:
 * - An employer is "drive" when it joined any drive or sent any drive offer, else "direct". One who did both is drive and
 *   is counted in `both` (owner, 4 Dec 2026).
 * - Stage, one per employer: sent an offer (any status but draft), else not onboarded, else no proposal. So a branch is
 *   always sent + no proposal + not onboarded, in count and in money.
 * - Below "Proposal sent" the nodes count offers (an employer who sent both kinds appears under both): internship offer →
 *   hired intern → full-time converted (a hired PPO) → payroll, and full-time offer (not a PPO) → full-time hired →
 *   payroll. The two payroll nodes are never merged (owner, marked important).
 * - Money is ₹ and $ apart (`Money`), never one blended figure. Employer nodes: money received from those employers
 *   (Billing's "By company" paid figure). Offer nodes: the money that kind of offer brought in (hiring fee + stipend
 *   received, conversion or consulting fee, payroll fee).
 */

export const BRANCHES = ["drive", "direct"] as const;
export type Branch = (typeof BRANCHES)[number];
export const BRANCH_LABEL: Record<Branch, string> = { drive: "Drive", direct: "Direct" };

export type TreeEmployer = {
  id: string;
  company: string;
  email: string | null;
  phone: string | null;
  onboarded: boolean;
  /** Joined at least one college drive. */
  onDrive: boolean;
  /** Received from this employer (settled checkout orders), ₹ and $ apart. */
  received: Money;
};

export type TreeOffer = {
  proposalId: string;
  employerId: string;
  /** Sent from a college drive (`proposals.drive_id`). */
  drive: boolean;
  track: "internship" | "fulltime";
  /** A full-time offer built on this employer's internship (intern → full time). */
  ppo: boolean;
  /** A full-time hire whose payroll Findtern runs ($ full time). */
  payroll: boolean;
  hired: boolean;
  /** Hiring fee (internship), or the conversion / consulting fee (full time), received. */
  fee: Money;
  /** Stipend months the company paid (internship). */
  stipend: Money;
  /** Findtern's fee on paid payroll invoices. */
  payrollFee: Money;
  candidate?: string;
  role?: string | null;
  hiredAt?: string | null;
};

export type EmpTreeInput = { employers: readonly TreeEmployer[]; offers: readonly TreeOffer[] };

export type NodeStat = { count: number; employers: number; money: Money };
export type BranchTree = {
  all: NodeStat;
  sent: NodeStat;
  none: NodeStat;
  notOnboarded: NodeStat;
  intOffer: NodeStat;
  intHired: NodeStat;
  converted: NodeStat;
  convertedPayroll: NodeStat;
  ftOffer: NodeStat;
  ftHired: NodeStat;
  ftPayroll: NodeStat;
  /** PPO offers sent and not hired yet: on no node, said under "Hired intern". */
  openConversions: number;
};
export type EmployerTree = { total: NodeStat; both: number } & Record<Branch, BranchTree>;

const SUFFIXES = ["", "-sent", "-none", "-noonb", "-int", "-int-hired", "-conv", "-conv-pay", "-ft", "-ft-hired", "-ft-pay"] as const;
type Suffix = (typeof SUFFIXES)[number];
export const EMP_TREE_NODES = ["total", ...BRANCHES.flatMap((b) => SUFFIXES.map((s) => `${b}${s}` as `${Branch}${Suffix}`))] as const;
export type EmpTreeNode = "total" | `${Branch}${Suffix}`;
export const isEmpTreeNode = (v: string | null | undefined): v is EmpTreeNode => (EMP_TREE_NODES as readonly string[]).includes(v ?? "");

export type Members = { kind: "employers"; employers: TreeEmployer[] } | { kind: "offers"; offers: TreeOffer[]; money: (o: TreeOffer) => Money };

type Index = { branchOf: Map<string, Branch>; stageOf: Map<string, "sent" | "none" | "noonb">; offers: TreeOffer[]; employers: readonly TreeEmployer[] };

function index(input: EmpTreeInput): Index {
  const known = new Set(input.employers.map((e) => e.id));
  // Test employers are not in `employers`; their offers count nowhere.
  const offers = input.offers.filter((o) => known.has(o.employerId));
  const sentBy = new Set(offers.map((o) => o.employerId));
  const driveOffer = new Set(offers.filter((o) => o.drive).map((o) => o.employerId));
  const branchOf = new Map<string, Branch>();
  const stageOf = new Map<string, "sent" | "none" | "noonb">();
  for (const e of input.employers) {
    branchOf.set(e.id, e.onDrive || driveOffer.has(e.id) ? "drive" : "direct");
    stageOf.set(e.id, sentBy.has(e.id) ? "sent" : e.onboarded ? "none" : "noonb");
  }
  return { branchOf, stageOf, offers, employers: input.employers };
}

const feeAndStipend = (o: TreeOffer) => sumMoney(o.fee, o.stipend);
const fee = (o: TreeOffer) => o.fee;
const payrollFee = (o: TreeOffer) => o.payrollFee;

function members(ix: Index, node: EmpTreeNode): Members {
  if (node === "total") return { kind: "employers", employers: [...ix.employers] };
  const b: Branch = node.startsWith("drive") ? "drive" : "direct";
  const s = node.slice(b.length) as Suffix;
  const inBranch = ix.employers.filter((e) => ix.branchOf.get(e.id) === b);
  if (s === "") return { kind: "employers", employers: inBranch };
  if (s === "-sent" || s === "-none" || s === "-noonb") return { kind: "employers", employers: inBranch.filter((e) => ix.stageOf.get(e.id) === s.slice(1)) };
  const offers = ix.offers.filter((o) => ix.branchOf.get(o.employerId) === b);
  const intern = offers.filter((o) => o.track === "internship");
  const conv = offers.filter((o) => o.track === "fulltime" && o.ppo && o.hired);
  const ft = offers.filter((o) => o.track === "fulltime" && !o.ppo);
  switch (s) {
    case "-int":
      return { kind: "offers", offers: intern, money: feeAndStipend };
    case "-int-hired":
      return { kind: "offers", offers: intern.filter((o) => o.hired), money: feeAndStipend };
    case "-conv":
      return { kind: "offers", offers: conv, money: fee };
    case "-conv-pay":
      return { kind: "offers", offers: conv.filter((o) => o.payroll), money: payrollFee };
    case "-ft":
      return { kind: "offers", offers: ft, money: fee };
    case "-ft-hired":
      return { kind: "offers", offers: ft.filter((o) => o.hired), money: fee };
    case "-ft-pay":
      return { kind: "offers", offers: ft.filter((o) => o.hired && o.payroll), money: payrollFee };
  }
}

/** The employers or offers behind one node: the rows of its pop-up, and what its count and money are made of. */
export const nodeMembers = (input: EmpTreeInput, node: EmpTreeNode): Members => members(index(input), node);

function stat(m: Members): NodeStat {
  if (m.kind === "employers") return { count: m.employers.length, employers: m.employers.length, money: m.employers.reduce((x, e) => sumMoney(x, e.received), NO_MONEY) };
  return { count: m.offers.length, employers: new Set(m.offers.map((o) => o.employerId)).size, money: m.offers.reduce((x, o) => sumMoney(x, m.money(o)), NO_MONEY) };
}

export function employerTree(input: EmpTreeInput): EmployerTree {
  const ix = index(input);
  const at = (n: EmpTreeNode) => stat(members(ix, n));
  const branch = (b: Branch): BranchTree => ({
    all: at(b),
    sent: at(`${b}-sent`),
    none: at(`${b}-none`),
    notOnboarded: at(`${b}-noonb`),
    intOffer: at(`${b}-int`),
    intHired: at(`${b}-int-hired`),
    converted: at(`${b}-conv`),
    convertedPayroll: at(`${b}-conv-pay`),
    ftOffer: at(`${b}-ft`),
    ftHired: at(`${b}-ft-hired`),
    ftPayroll: at(`${b}-ft-pay`),
    openConversions: ix.offers.filter((o) => ix.branchOf.get(o.employerId) === b && o.track === "fulltime" && o.ppo && !o.hired).length,
  });
  const drive = branch("drive");
  const both = new Set(ix.offers.filter((o) => !o.drive && ix.branchOf.get(o.employerId) === "drive").map((o) => o.employerId)).size;
  return { total: at("total"), both, drive, direct: branch("direct") };
}

/* The list behind each node (owner: clicking a node opens the employers behind it). Same members as the count. */

const STAGE_LABEL = { sent: "Proposal sent", none: "No proposal", noonb: "Not onboarded" } as const;
export const MONEY_HEADER: Record<string, string> = {
  "-int": "Hiring fee + stipend",
  "-int-hired": "Hiring fee + stipend",
  "-conv": "Conversion fee",
  "-conv-pay": "Payroll fee",
  "-ft": "Consulting fee",
  "-ft-hired": "Consulting fee",
  "-ft-pay": "Payroll fee",
};
export const NODE_TITLE: Record<Suffix | "total", string> = {
  total: "Total employers",
  "": "",
  "-sent": "Proposal sent",
  "-none": "No proposal",
  "-noonb": "Not onboarded",
  "-int": "Internship offer",
  "-int-hired": "Hired intern",
  "-conv": "Full-time converted",
  "-conv-pay": "Payroll (converted)",
  "-ft": "Full-time offer",
  "-ft-hired": "Full-time hired",
  "-ft-pay": "Payroll (full-time hired)",
};
const nz = (x: number) => (x ? x : null);
export const companyHref = (employerId: string) => `/admin/companies/${encodeURIComponent(employerId)}`;

export function empTreeBreakdown(input: EmpTreeInput, node: EmpTreeNode): DataSet {
  const ix = index(input);
  const m = members(ix, node);
  const b = node === "total" ? null : node.startsWith("drive") ? "drive" : "direct";
  const s = (b ? node.slice(b.length) : "total") as Suffix | "total";
  const title = b ? (s === "" ? `${BRANCH_LABEL[b]} employers` : `${BRANCH_LABEL[b]} › ${NODE_TITLE[s]}`) : NODE_TITLE.total;
  if (m.kind === "employers") {
    const offersOf = new Map<string, number>();
    for (const o of ix.offers) offersOf.set(o.employerId, (offersOf.get(o.employerId) ?? 0) + 1);
    return {
      title,
      description: "Received is settled checkout orders, ₹ and $ apart.",
      columns: [
        { key: "name", header: "Company", fixed: true },
        { key: "email", header: "Email" },
        { key: "phone", header: "Phone" },
        { key: "branch", header: "Channel", kind: "badge" },
        { key: "stage", header: "Stage", kind: "badge" },
        { key: "offers", header: "Offers sent", kind: "number" },
        { key: "inr", header: "Received (₹)", kind: "money" },
        { key: "usd", header: "Received ($)", kind: "usd" },
      ],
      rows: m.employers.map((e) => {
        const st = ix.stageOf.get(e.id)!;
        return {
          id: e.id,
          profile: companyHref(e.id),
          name: e.company,
          email: e.email,
          phone: e.phone,
          branch: { label: BRANCH_LABEL[ix.branchOf.get(e.id)!], tone: "neutral" },
          stage: { label: STAGE_LABEL[st], tone: st === "sent" ? "success" : st === "none" ? "info" : "warning" },
          offers: offersOf.get(e.id) ?? 0,
          inr: nz(e.received.inr),
          usd: nz(e.received.usd),
        };
      }),
      initialSort: [{ key: "inr", dir: "desc" }],
    };
  }
  const company = new Map(ix.employers.map((e) => [e.id, e.company]));
  const header = MONEY_HEADER[s] ?? "Received";
  return {
    title,
    description: `${header}, ₹ and $ apart.`,
    columns: [
      { key: "name", header: "Company", fixed: true },
      { key: "candidate", header: "Candidate" },
      { key: "role", header: "Role", defaultHidden: true },
      { key: "offer", header: "Offer", kind: "badge" },
      { key: "from", header: "Sent from", kind: "badge" },
      { key: "status", header: "Status", kind: "badge" },
      { key: "hiredAt", header: "Hired on", kind: "date" },
      { key: "inr", header: `${header} (₹)`, kind: "money" },
      { key: "usd", header: `${header} ($)`, kind: "usd" },
    ],
    rows: m.offers.map((o) => {
      const got = m.money(o);
      return {
        id: o.proposalId,
        profile: companyHref(o.employerId),
        name: company.get(o.employerId) ?? "Employer",
        candidate: o.candidate ?? null,
        role: o.role ?? null,
        offer: { label: o.track === "internship" ? "Internship" : o.ppo ? "Full-time conversion" : "Full-time", tone: "neutral" },
        from: { label: o.drive ? "Drive" : "Direct", tone: "neutral" },
        status: o.hired ? { label: o.payroll ? "Hired · payroll" : "Hired", tone: "success" } : { label: "Not hired", tone: "neutral" },
        hiredAt: o.hiredAt ?? null,
        inr: nz(got.inr),
        usd: nz(got.usd),
      };
    }),
    initialSort: [{ key: "hiredAt", dir: "desc" }],
  };
}
