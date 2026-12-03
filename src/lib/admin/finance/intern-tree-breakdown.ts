import { toInrMinor } from "../money.ts";
import type { Money } from "../billing/currency.ts";
import type { DataColumn, DataRow, DataSet } from "./data-set.ts";

/** The admin profile page of a candidate. */
export const profileHref = (internId: string) => `/admin/interns/${encodeURIComponent(internId)}`;
import { BAND_LABEL, BAND_RANGE, FEE_GROUP_LABEL, groupOf, TREE_SCOPE_LABEL, type FeeGroup, type TreeHire, type TreeInput, type TreeScope } from "./intern-tree.ts";

/**
 * The list behind each figure on the Intern dashboard (owner spec, 3 Dec 2026: every card opens a floating list).
 * Pure: the tree's own input, filtered the same way `internTree` counts, so a pop-up always has as many rows as its card
 * says. Only money coming in is listed (hiring fees, stipend months the company paid, consultancy fees); payroll and
 * payouts have their own tabs.
 */

export const TREE_NODES = ["signed", "g-full", "g-promo", "g-college", "g-unpaid", "paid", "hired", "t-intern", "t-ft", "t-none", "b-standard", "b-skilled", "b-assured", "b-none", "m-hire", "m-ft"] as const;
export type TreeNodeKey = (typeof TREE_NODES)[number];
export const isTreeNode = (v: string | null | undefined): v is TreeNodeKey => (TREE_NODES as readonly string[]).includes(v ?? "");

/** Money in ₹ paise for a list (a $ part at the app's INR rate), null when there is none. */
const inrOf = (m: Money | undefined): number | null => (m && (m.inr || m.usd) ? Math.round(m.inr + toInrMinor(m.usd, "USD")) : null);
const band = (h: TreeHire) => ({ band: h.band, score: h.score ?? null });
const TRACK = { internship: "Internship", fulltime: "Full time", payroll: "Full time (payroll)" } as const;

const STUDENT_COLS: DataColumn[] = [
  { key: "name", header: "Student", fixed: true },
  { key: "email", header: "Email" },
  { key: "phone", header: "Phone" },
  { key: "group", header: "Fee group", kind: "badge" },
  { key: "signedUp", header: "Signed up", kind: "date" },
  { key: "hires", header: "Hires", kind: "number" },
];
const HIRE_COLS: DataColumn[] = [
  { key: "name", header: "Candidate", fixed: true },
  { key: "email", header: "Email" },
  { key: "phone", header: "Phone" },
  { key: "track", header: "Hired on", kind: "badge" },
  { key: "band", header: "Findtern Score band", kind: "band" },
  { key: "company", header: "Company" },
  { key: "role", header: "Role", defaultHidden: true },
  { key: "hiredAt", header: "Hired on date", kind: "date" },
  { key: "fee", header: "Fee received", kind: "money" },
];

const GROUP_TONE: Record<FeeGroup, "success" | "info" | "neutral" | "warning"> = { full: "success", promo: "info", college: "neutral", unpaid: "warning" };

/** `hiringFee`: the band hiring fee as shown (from the pricing config), for the hiring-fee list's title. */
export function treeBreakdown(input: TreeInput, scope: TreeScope, node: TreeNodeKey, opts: { hiringFee?: string } = {}): DataSet {
  const groupOfStudent = new Map(input.students.map((s) => [s.id, groupOf(s.cohort)]));
  const inScope = (id: string) => {
    const g = groupOfStudent.get(id);
    return g !== undefined && g !== "unpaid" && (scope === "paid" || g === scope);
  };
  const person = new Map(input.students.map((s) => [s.id, s]));
  const hires = input.hires.filter((h) => inScope(h.internId));
  const hiresOf = new Map<string, number>();
  for (const h of input.hires) hiresOf.set(h.internId, (hiresOf.get(h.internId) ?? 0) + 1);
  const scopeName = scope === "paid" ? "everyone who paid" : TREE_SCOPE_LABEL[scope].toLowerCase();

  const studentRows = (ids: Iterable<string>): DataRow[] =>
    [...ids].map((id) => {
      const s = person.get(id);
      const g = groupOfStudent.get(id) ?? "unpaid";
      return { id, name: s?.name ?? "Candidate", email: s?.email ?? null, phone: s?.phone ?? null, profile: profileHref(id), group: { label: FEE_GROUP_LABEL[g], tone: GROUP_TONE[g] }, signedUp: s?.signedUpAt ?? null, hires: hiresOf.get(id) ?? 0 };
    });
  // `profile`: the candidate's admin profile, so every name in a pop-up opens it (owner, 3 Dec 2026). Not a column, so not exported.
  const contact = (h: TreeHire) => ({ email: person.get(h.internId)?.email ?? null, phone: person.get(h.internId)?.phone ?? null, profile: profileHref(h.internId) });
  const hireRows = (list: readonly TreeHire[]): DataRow[] =>
    list.map((h) => ({
      id: h.proposalId,
      name: person.get(h.internId)?.name ?? "Candidate",
      ...contact(h),
      track: { label: TRACK[h.track], tone: h.track === "internship" ? "success" : "info" },
      band: band(h),
      company: h.company ?? null,
      role: h.role || null,
      hiredAt: h.hiredAt ?? null,
      fee: h.track === "payroll" ? null : inrOf(h.fee),
    }));
  const students = (title: string, description: string, ids: Iterable<string>): DataSet => ({ title, description, columns: STUDENT_COLS, rows: studentRows(ids), initialSort: [{ key: "signedUp", dir: "desc" }] });
  const hireSet = (title: string, description: string, list: readonly TreeHire[]): DataSet => ({ title, description, columns: HIRE_COLS, rows: hireRows(list), initialSort: [{ key: "hiredAt", dir: "desc" }], note: list.some((h) => h.track === "payroll") ? "Payroll hires earn a payroll fee, shown on the Payroll tab." : undefined });

  const intern = hires.filter((h) => h.track === "internship");
  const ft = hires.filter((h) => h.track !== "internship");

  switch (node) {
    case "signed":
      return students("Total signed up", "Every intern account, with how their activation fee was settled.", input.students.map((s) => s.id));
    case "g-full":
    case "g-promo":
    case "g-college":
    case "g-unpaid": {
      const g = node.slice(2) as FeeGroup;
      return students(FEE_GROUP_LABEL[g], g === "unpaid" ? "Signed up, activation fee not paid." : `Students in the ${FEE_GROUP_LABEL[g].toLowerCase()} group.`, input.students.filter((s) => groupOfStudent.get(s.id) === g).map((s) => s.id));
    }
    case "paid":
      return students(scope === "paid" ? "Everyone who paid" : TREE_SCOPE_LABEL[scope], `Students in ${scopeName}.`, input.students.filter((s) => inScope(s.id)).map((s) => s.id));
    case "hired":
      return hireSet(`Hired · ${scope === "paid" ? "everyone who paid" : TREE_SCOPE_LABEL[scope]}`, `${hires.length} ${hires.length === 1 ? "hire" : "hires"}: ${intern.length} internship + ${ft.length} full time. A student hired twice is listed twice.`, hires);
    case "t-intern":
      return hireSet("Hired on internship", `Internship hires of ${scopeName}.`, intern);
    case "t-ft":
      return hireSet("Hired on full time", `Full-time hires of ${scopeName}.`, ft);
    case "t-none": {
      const hired = new Set(hires.map((h) => h.internId));
      return students("Not hired yet", `Paid, no hire yet (${scopeName}).`, input.students.filter((s) => inScope(s.id) && !hired.has(s.id)).map((s) => s.id));
    }
    case "b-standard":
    case "b-skilled":
    case "b-assured":
    case "b-none": {
      const id = node.slice(2);
      const list = intern.filter((h) => (id === "none" ? h.band === null : h.band === id));
      const title = id === "none" ? "No score yet" : `${BAND_LABEL[id as keyof typeof BAND_LABEL]} band (score ${BAND_RANGE[id as keyof typeof BAND_RANGE]})`;
      return hireSet(title, `Internship hires of ${scopeName} in this band.`, list);
    }
    case "m-hire":
      return {
        title: opts.hiringFee ? `Hiring fee (${opts.hiringFee}) + stipend received` : "Hiring fee + stipend received",
        description: "What each internship hire brought in: the hiring fee and the internship months the company has paid.",
        columns: [
          { key: "name", header: "Candidate", fixed: true },
          { key: "email", header: "Email" },
          { key: "phone", header: "Phone" },
          { key: "band", header: "Findtern Score band", kind: "band" },
          { key: "company", header: "Company" },
          { key: "hiredAt", header: "Hired on", kind: "date", defaultHidden: true },
          { key: "fee", header: "Hiring fee", kind: "money" },
          { key: "stipend", header: "Stipend received", kind: "money" },
          { key: "total", header: "Total earned", kind: "money" },
        ],
        rows: intern.map((h) => {
          const fee = inrOf(h.fee);
          const stipend = inrOf(h.stipendReceived);
          return { id: h.proposalId, name: person.get(h.internId)?.name ?? "Candidate", ...contact(h), band: band(h), company: h.company ?? null, hiredAt: h.hiredAt ?? null, fee, stipend, total: fee === null && stipend === null ? null : (fee ?? 0) + (stipend ?? 0) };
        }),
        initialSort: [{ key: "total", dir: "desc" }],
        note: "A dash is a fee not on file (older orders) or no internship month paid yet. Dollar amounts are shown in rupees.",
      };
    case "m-ft": {
      const consult = hires.filter((h) => h.track === "fulltime" || h.track === "payroll"); // payroll hires pay the consulting fee too
      return {
        title: "Consulting fee (full time)",
        description: "Each full-time placement and the rate it was charged: 8.33% of annual CTC on the standard channel, 1% from a college virtual drive.",
        columns: [
          { key: "name", header: "Candidate", fixed: true },
          { key: "email", header: "Email" },
          { key: "phone", header: "Phone" },
          { key: "band", header: "Findtern Score band", kind: "band" },
          { key: "company", header: "Company" },
          { key: "channel", header: "Channel", kind: "badge" },
          { key: "rate", header: "Rate", kind: "pct" },
          { key: "ctc", header: "Annual CTC", kind: "money" },
          { key: "fee", header: "Consulting fee received", kind: "money" },
        ],
        rows: consult.map((h) => ({
          id: h.proposalId,
          name: person.get(h.internId)?.name ?? "Candidate",
          ...contact(h),
          band: band(h),
          company: h.company ?? null,
          channel: h.channel === "campus" ? { label: "College virtual drive", tone: "info" } : h.track === "payroll" ? { label: "Payroll (USD)", tone: "neutral" } : { label: "Standard", tone: "neutral" },
          rate: h.feeRatePct ?? 8.33,
          ctc: inrOf(h.ctc),
          fee: inrOf(h.fee),
        })),
        initialSort: [{ key: "fee", dir: "desc" }],
      };
    }
  }
}
