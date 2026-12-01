import { formatDate, formatMoney } from "../format.ts";
import { actionLabel, redactMeta } from "./audit.ts";
import { financeHref } from "./finance/contract.ts";

/**
 * Turns an audit row's stored meta into one human line for the table and the CSV.
 * Pure (no DB): the query resolves the names, this only words them. Everything is
 * redacted first, so a secret that slipped into meta is never shown.
 */

/** Names the query resolved for this page of rows: id (or role key) → display name. */
export type AuditNames = {
  intern: Map<string, string>;
  company: Map<string, string>;
  college: Map<string, string>;
  /** Role display names by key ("exec_sales") and by id. */
  role: Map<string, string>;
  /** Staff by id. */
  admin: Map<string, string>;
  /** Promo code text by id. */
  promo: Map<string, string>;
  /** College officers (TPOs) by id, as "Name (email)". */
  collegeAdmin: Map<string, string>;
};

export function emptyNames(): AuditNames {
  return { intern: new Map(), company: new Map(), college: new Map(), role: new Map(), admin: new Map(), promo: new Map(), collegeAdmin: new Map() };
}

type Ctx = { action: string; meta: Record<string, unknown>; names: AuditNames };

/** Platform setting keys as the Pricing and fees page names them. */
const SETTING_NAMES: Record<string, string> = {
  completion_bonus_bands: "Completion bonus",
  intern_stipend_bands: "Intern stipend",
  per_hire_fee_bands: "Hiring fee per band",
  intern_activation_fee_minor: "Activation fee",
  upfront_discount: "Upfront payment discount",
};

const LABELS: Record<string, string> = {
  internId: "Candidate",
  employerId: "Company",
  companyId: "Company",
  collegeId: "College",
  referenceId: "Reference",
  isPartner: "Partner",
  showOnWebsite: "On website",
  isActive: "Active",
  maxUsages: "Max uses",
  minOrderAmountMinor: "Minimum order",
  bonusBelow6Minor: "Bonus, score below 6",
  bonus6To8Minor: "Bonus, 6 to under 8",
  bonus8UpMinor: "Bonus, 8 and up",
  aisheCode: "AISHE code",
  emailDomains: "Email domains",
  adminEmail: "Staff email",
  targetEmail: "Viewing as",
  credentialsReset: "Password reset",
  validFrom: "Valid from",
  validUntil: "Valid until",
  discountType: "Discount type",
  discountValue: "Discount",
  appliesTo: "Applies to",
  findternScore: "Findtern score",
  featureList: "Feature list",
  value: "Value",
  ip: "IP address",
};

function sentence(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function fieldLabel(key: string): string {
  return LABELS[key] ?? sentence(key.replace(/Minor$/, "").replace(/Id$/, ""));
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isDiff = (v: unknown): v is { from: unknown; to: unknown } => isRecord(v) && "from" in v && "to" in v;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const cap = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const shortId = (s: string) => (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s) ? s.slice(0, 8) : s);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Machine values staff cannot act on (row ids, batch keys, file hashes): never shown. */
const HIDDEN = new Set(["batchId", "campaignId", "idempotencyKey", "sha256"]);
const NAME_KEYS = ["internId", "studentId", "employerId", "companyId", "accountId", "collegeId", "role", "roleKey"];
/** A value that is only an internal id nobody can read: a bare UUID, or a list of them. */
const machineOnly = (v: unknown) => (typeof v === "string" && UUID.test(v)) || (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string" && UUID.test(x)));

function discountType(m: Record<string, unknown>): string | null {
  if (typeof m.discountType === "string") return m.discountType;
  const c = m.changes;
  if (isRecord(c) && isDiff(c.discountType) && typeof c.discountType.to === "string") return c.discountType.to;
  return null;
}

/** The currency a *Minor amount was in: its own "<name>Currency" (expectedMinor → expectedCurrency), else meta.currency, else INR (older rows carry none). */
function currencyOf(key: string, meta: Record<string, unknown>): string {
  const own = meta[`${key.replace(/Minor$/, "")}Currency`];
  const shared = meta.currency;
  return typeof own === "string" && own ? own : typeof shared === "string" && shared ? shared : "INR";
}

function money(n: number, currency = "INR"): string {
  return formatMoney(n, currency, { zeroLabel: false });
}

function fmt(key: string, v: unknown, ctx: Ctx): string {
  if (v == null) return "none";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "number") {
    if (/Minor$/.test(key)) return money(v, currencyOf(key, ctx.meta));
    if (key === "value" && ctx.action === "settings.update") return money(v);
    if (key === "discountValue") {
      const t = discountType(ctx.meta);
      if (t === "fixed") return money(v);
      if (t === "percentage") return `${v}%`;
    }
    return String(v);
  }
  if (typeof v === "string") {
    const n = ctx.names;
    // A name that no longer resolves was deleted; its id would mean nothing to staff.
    const gone = (name: string | undefined) => name ?? (UUID.test(v) ? "removed" : shortId(v));
    if (key === "internId" || key === "studentId") return gone(n.intern.get(v));
    if (key === "employerId" || key === "companyId") return gone(n.company.get(v));
    if (key === "accountId") return gone(n.intern.get(v) ?? n.company.get(v));
    if (key === "collegeId") return gone(n.college.get(v));
    if (key === "role" || key === "roleKey") return n.role.get(v) ?? v;
    if (ISO.test(v) && /(From|Until|At|Date)$/.test(key)) return formatDate(v);
    if (/Id$/.test(key)) return shortId(v);
    return cap(v, 80);
  }
  if (Array.isArray(v)) return cap(v.every((x) => typeof x === "string") ? v.join(", ") : `${v.length} items`, 120);
  if (isRecord(v)) {
    // A small object reads as "key value, key value" (zeros, empties and ids left out), never as JSON.
    const pairs = Object.entries(v)
      .filter(([k, x]) => x != null && x !== "" && x !== 0 && !HIDDEN.has(k) && !machineOnly(x))
      .map(([k, x]) => `${fieldLabel(k).toLowerCase()} ${fmt(k, x, ctx)}`);
    return pairs.length ? cap(pairs.join(", "), 160) : "none";
  }
  return cap(String(v), 120);
}

const strings = (v: unknown): string[] | null => {
  if (v == null) return [];
  return Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null;
};

function entry(key: string, v: unknown, ctx: Ctx): string | null {
  const label = fieldLabel(key);
  if (HIDDEN.has(key)) return null;
  if (key === "ids" && Array.isArray(v)) {
    // A bulk change on people: their names. Ids that name nobody (messages) are dropped.
    const n = ctx.names;
    const named = v.map((x) => (typeof x === "string" ? (n.intern.get(x) ?? n.company.get(x)) : undefined)).filter((x): x is string => Boolean(x));
    if (!named.length) return null;
    const more = v.length - named.length;
    return `Who: ${cap(named.slice(0, 10).join(", "), 200)}${named.length > 10 ? ` and ${named.length - 10} more` : ""}${more ? ` (${more} no longer found)` : ""}`;
  }
  if (!isDiff(v)) {
    // An id that resolves to a name (candidate, company, college) still shows; any other bare id is dropped.
    if (machineOnly(v) && !NAME_KEYS.includes(key)) return null;
    return `${label}: ${fmt(key, v, ctx)}`;
  }
  if ((machineOnly(v.from) || v.from == null) && (machineOnly(v.to) || v.to == null) && !NAME_KEYS.includes(key)) return null;
  if (isRecord(v.from) && isRecord(v.to)) {
    // An object setting (plans on or off): only the keys that changed.
    const from = v.from;
    const to = v.to;
    const keys = [...new Set([...Object.keys(from), ...Object.keys(to)])].filter((k) => JSON.stringify(from[k] ?? null) !== JSON.stringify(to[k] ?? null));
    if (!keys.length) return null;
    return `${label}: ${keys.map((k) => `${fieldLabel(k).toLowerCase()} ${fmt(k, from[k], ctx)} → ${fmt(k, to[k], ctx)}`).join("; ")}`;
  }
  const a = strings(v.from);
  const b = strings(v.to);
  if (Array.isArray(v.from) || Array.isArray(v.to)) {
    if (!a || !b) return JSON.stringify(v.from) === JSON.stringify(v.to) ? null : `${label}: changed`;
    const added = b.filter((x) => !a.includes(x));
    const removed = a.filter((x) => !b.includes(x));
    if (!added.length && !removed.length) return null;
    return `${label}: ${[added.length ? `added ${cap(added.join(", "), 80)}` : "", removed.length ? `removed ${cap(removed.join(", "), 80)}` : ""].filter(Boolean).join("; ")}`;
  }
  if (JSON.stringify(v.from ?? null) === JSON.stringify(v.to ?? null)) return null;
  return `${label}: ${fmt(key, v.from, ctx)} → ${fmt(key, v.to, ctx)}`;
}

const FILTER_NOUNS: Record<string, string> = { payouts: "payouts", dues: "employer dues", users: "registered users", hired: "hired candidates" };

/** What an export row's rows were: "candidates", "employer dues", ... */
export function exportNoun(action: string, meta: Record<string, unknown>): string {
  if (action === "export.payouts") return meta.view === "dues" ? "employer dues" : "payouts";
  if (action === "export.hired") return "hired candidates";
  if (action === "export.users") return "registered users";
  if (action === "export.audit_log") return "audit log entries";
  if (action === "export.companies") return "companies";
  if (action === "export.projects") return "internship postings";
  if (action === "export.meetings") return "meetings";
  if (action === "export.proposals") return "offers";
  if (action === "export.project_offers") return "a project's offers";
  if (action === "export.intern_offers") return "a candidate's offers";
  if (action === "export.cgpa") return "CGPA checks";
  if (action === "export.payments") return meta.ledger === "transactions" ? "transactions" : "employer payments";
  // Older payout exports went through the candidates export and were logged as such; the type in the filters says which.
  const f = isRecord(meta.filters) ? meta.filters : {};
  const asked = [f.type, f.entity, f.kind].find((v): v is string => typeof v === "string" && v in FILTER_NOUNS);
  return asked ? FILTER_NOUNS[asked] : "candidates";
}

/** The action's label, told apart by what an older export row actually exported. */
export function auditActionLabel(action: string, rawMeta: unknown): string {
  if (action === "export.interns" && isRecord(rawMeta)) {
    const noun = exportNoun(action, rawMeta);
    if (noun !== "candidates") return `Exported ${noun}`;
  }
  return actionLabel(action);
}

/**
 * Who a row is attributed to when it has no staff row. Jobs and webhooks write "system" or
 * "system:<job>" as the actor; null means an ordinary id the caller should still try to resolve.
 */
export function actorLabel(adminId: string): string | null {
  return adminId === "system" || adminId.startsWith("system:") ? "Automatic (system)" : null;
}

/** The opening sentence for actions whose raw fields read badly (counts, flags, titles), and the keys it already used. */
function leadOf(action: string, m: Record<string, unknown>): { lines: string[]; used: string[] } | null {
  const num = (k: string) => (typeof m[k] === "number" ? (m[k] as number) : 0);
  const items = Array.isArray(m.items) ? m.items.filter(isRecord) : [];
  const sender = items.length === 1 && typeof items[0].sender === "string" ? `From ${items[0].sender}` : null;
  const title = typeof m.title === "string" && m.title ? `"${cap(m.title, 80)}"` : "A notification";
  if (action === "message.mark_read" || action === "message.delete") {
    const n = num("count") || items.length || (Array.isArray(m.ids) ? m.ids.length : 0) || 1;
    const what = action === "message.delete" ? `Deleted ${plural(n, "message")}` : `Marked ${plural(n, "message")} as ${m.isRead === false ? "unread" : "read"}`;
    return { lines: [what, ...(sender ? [sender] : [])], used: ["count", "isRead", "ids"] };
  }
  if (action === "notification.send") {
    const kind = typeof m.type === "string" && m.type !== "custom" ? `${sentence(m.type)} notification` : "Notification";
    const to = [num("interns") ? plural(num("interns"), "intern") : "", num("employers") ? plural(num("employers"), "employer") : ""].filter(Boolean).join(" and ") || plural(num("count"), "person", "people");
    return { lines: [`${kind} ${title === "A notification" ? "" : `${title} `}sent to ${to}`.replace(/\s+/g, " ")], used: ["type", "title", "count", "interns", "employers"] };
  }
  if (action === "notification.unsend") {
    const read = num("alreadyRead");
    return { lines: [`${title} taken back from ${plural(num("removed"), "person", "people")}`, ...(read ? [`${read} had already read it`] : [])], used: ["type", "title", "removed", "alreadyRead"] };
  }
  return null;
}

/** The readable lines for one audit row: the table shows one per line, the CSV and search join them. */
export function describeAuditParts(action: string, rawMeta: unknown, names: AuditNames = emptyNames()): string[] {
  if (!isRecord(rawMeta)) return [];
  const m = redactMeta(rawMeta) as Record<string, unknown>;
  if (action.startsWith("export.") && typeof m.rows === "number") {
    const line = `Exported ${m.rows} ${m.rows === 1 ? "row" : "rows"} of ${exportNoun(action, m)}`;
    return m.fullAccountNumbers === true ? [line, "full account numbers included"] : [line];
  }
  const ctx: Ctx = { action, meta: m, names };
  const lead = leadOf(action, m);
  const parts: string[] = lead ? [...lead.lines] : [];
  const used = new Set(lead?.used ?? []);
  // before / after snapshots read as one diff: "Status: pending → verified".
  if ("before" in m || "after" in m) {
    const before = isRecord(m.before) ? m.before : {};
    const after = isRecord(m.after) ? m.after : {};
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const e = entry(k, { from: before[k] ?? null, to: after[k] ?? null }, ctx);
      if (e) parts.push(e);
    }
    used.add("before").add("after");
  }
  for (const [k, v] of Object.entries(m)) {
    if (used.has(k)) continue;
    if (k === "filters" || k === "columns" || k === "items") continue; // items: describeAuditItems
    if (k === "code" && action.startsWith("promo.")) continue; // the target shows the code
    if (k === "discountType" && "changes" in m) continue; // context for the discount value only
    if (k === "orderId" && typeof v === "string" && v.startsWith("manual_")) {
      parts.push("Manual payment"); // the internal order id means nothing to staff; the reference follows
      continue;
    }
    if (k === "orderId" && typeof v === "string" && v.startsWith("waiver_")) {
      parts.push("Paid with a full waiver code");
      continue;
    }
    if (k === "changes" && isRecord(v)) {
      const rows = Object.entries(v).map(([ck, cv]) => entry(ck, cv, ctx)).filter((x): x is string => x !== null);
      parts.push(...(rows.length ? rows : ["No fields changed"]));
      continue;
    }
    if (k === "fields" && Array.isArray(v)) {
      parts.push(`Changed: ${v.map((f) => fieldLabel(String(f)).toLowerCase()).join(", ")}`);
      continue;
    }
    const e = entry(k, v, ctx);
    if (e) parts.push(e);
  }
  return parts.map((p) => cap(p, 300));
}

export function describeAudit(action: string, rawMeta: unknown, names: AuditNames = emptyNames()): string {
  return cap(describeAuditParts(action, rawMeta, names).join(" · "), 400);
}

/**
 * One line per row a destructive action recorded (meta.items: what was deleted or voided), as "Label: value · ...".
 * Redacted like the summary. The audit log shows them in an expandable list and the CSV appends them.
 */
export function describeAuditItems(rawMeta: unknown, names: AuditNames = emptyNames()): string[] {
  if (!isRecord(rawMeta)) return [];
  const m = redactMeta(rawMeta) as Record<string, unknown>;
  if (!Array.isArray(m.items)) return [];
  return m.items.filter(isRecord).map((item) => {
    // An amount reads in the currency its own row recorded.
    const ctx: Ctx = { action: "", meta: { ...m, ...item }, names };
    return Object.entries(item)
      .filter(([, v]) => v != null && v !== "")
      .map(([k, v]) => entry(k, v, ctx))
      .filter(Boolean)
      .join(" · ");
  });
}

/** Where a target lives in the admin, and its name when we could resolve one. */
export function describeTarget(
  action: string,
  type: string | null,
  id: string | null,
  meta: unknown,
  names: AuditNames,
): { name: string | null; href: string | null } {
  const m = isRecord(meta) ? meta : {};
  const str = (k: string) => (typeof m[k] === "string" ? (m[k] as string) : null);
  if (action.startsWith("export.") && !id) {
    if (action === "export.interns" && exportNoun(action, m) === "payouts") return { name: "Payouts", href: financeHref("candidates", { view: "payouts" }) };
    if (action === "export.interns") return { name: "Candidates", href: "/admin/interns" };
    if (action === "export.users") return { name: "Registered users", href: "/admin/users" };
    if (action === "export.payouts") return { name: "Payouts", href: financeHref("candidates", { view: "payouts" }) };
    if (action === "export.audit_log") return { name: "Audit log", href: "/admin/audit-log" };
    if (action === "export.hired") return { name: "Hired candidates", href: null };
    if (action === "export.companies") return { name: "Companies", href: "/admin/companies" };
    if (action === "export.projects") return { name: "Internship postings", href: "/admin/projects" };
    if (action === "export.meetings") return { name: "Meetings", href: "/admin/proposal-tracker?view=meetings" };
    if (action === "export.proposals") return { name: "Offers", href: "/admin/proposal-tracker" };
    if (action === "export.cgpa") return { name: "CGPA checks", href: "/admin/cgpa-verifications" };
    if (action === "export.payments") return m.ledger === "transactions" ? { name: "Transactions", href: financeHref("invoices") } : { name: "Employer payments", href: financeHref("employers", { view: "payments" }) };
  }
  if (type === "payout") {
    const internId = str("internId");
    const who = internId ? names.intern.get(internId) : null;
    return { name: who ? `Payout to ${who}` : null, href: internId ? `/admin/interns/${internId}` : null };
  }
  if (type === "google") return { name: "Google connection", href: "/admin/settings" };
  if (type === "message") {
    const items = Array.isArray(m.items) ? m.items.filter(isRecord) : [];
    const n = typeof m.count === "number" ? m.count : Array.isArray(m.ids) ? m.ids.length : 1;
    const who = items.length === 1 && typeof items[0].sender === "string" ? items[0].sender.replace(/\s*<[^>]*>$/, "") : null;
    return { name: n > 1 ? `${n} messages` : who ? `Message from ${who}` : "A message", href: "/admin/messages" };
  }
  if (type === "notification") return { name: str("title") ? `"${cap(str("title")!, 60)}"` : "Notification", href: "/admin/notifications" };
  if (type === "platform_setting" && id) return { name: SETTING_NAMES[id] ?? sentence(id.replace(/_/g, " ")), href: "/admin/settings" };
  if (!id) return { name: null, href: null };
  if (type === "intern") return { name: names.intern.get(id) ?? null, href: `/admin/interns/${id}` };
  if (type === "employer") return { name: names.company.get(id) ?? null, href: `/admin/companies/${id}` };
  if (type === "college") return { name: names.college.get(id) ?? null, href: "/admin/colleges" };
  if (type === "promo_code") return { name: names.promo.get(id) ?? str("code"), href: "/admin/promo-codes" };
  if (type === "role") return { name: names.role.get(id) ?? str("name"), href: "/admin/roles" };
  if (type === "admin") return { name: names.admin.get(id) ?? str("name") ?? str("email"), href: "/admin/roles" };
  if (type === "college_admin") return { name: names.collegeAdmin.get(id) ?? str("email"), href: "/admin/colleges" };
  if (type === "pricing_plan") return { name: str("plan"), href: null };
  return { name: null, href: null };
}
