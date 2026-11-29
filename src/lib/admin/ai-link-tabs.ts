import { aiTabOf, expiredAiRows, type AiExpiryInput, type AiTab, type ExpiredAiRow } from "./ai-interview-expiry.ts";
import { daysWaiting, filterAiLinkRows, pickQueue, type AiLinkRow } from "./ai-link-queue.ts";
import { csvFilename, csvResponse, toCsv, type CsvColumn } from "./csv.ts";
import { allows } from "./permissions.ts";

/**
 * The rows of each AI-interviews tab, in one place so the page and the tab's CSV cannot drift apart.
 * The export route (GET /api/admin/ai-interviews/export?filter=waiting|sent|completed&q=) calls this too.
 */

export type AiTabRow = AiLinkRow & AiExpiryInput & { name: string; email: string; phone: string; promo: boolean };
export type OpenTab = Exclude<AiTab, "expired">;

const newestFirst = (a: { createdAt: Date | string | null }, b: { createdAt: Date | string | null }) => +new Date(b.createdAt ?? 0) - +new Date(a.createdAt ?? 0);

export function aiTabRows<T extends AiTabRow>(all: T[], q: string, now: Date, days: number) {
  const matching = filterAiLinkRows(all, q);
  const byTab = (t: AiTab) => matching.filter((r) => aiTabOf(r, now, days) === t).sort(newestFirst);
  const { waiting, unpaid } = pickQueue(matching);
  return { waiting, unpaid, sent: byTab("sent"), completed: byTab("completed"), expired: expiredAiRows(matching, now, days) as ExpiredAiRow<T>[] };
}

const OPEN_TABS: Record<OpenTab, string> = { waiting: "waiting-for-a-link", sent: "link-sent", completed: "completed" };
const day = (d: Date | string | null) => (d ? new Date(d).toISOString() : "");
const payment = (r: AiTabRow) => (r.paid ? (r.promo ? "Promo activated" : "Paid") : "Unpaid");

/** The columns the tab's table shows (ai-link-rows.tsx): who, when they applied, days waiting (Waiting only) and payment. */
function columns(tab: OpenTab, now: Date): CsvColumn<AiTabRow>[] {
  const waitingCol: CsvColumn<AiTabRow>[] = tab === "waiting" ? [{ header: "Days waiting", value: (r) => daysWaiting(r.createdAt, now) }] : [];
  return [
    { header: "Candidate", value: (r) => r.name },
    { header: "Email", value: (r) => r.email },
    { header: "Phone", value: (r) => r.phone },
    { header: "Applied on", value: (r) => day(r.createdAt) },
    ...waitingCol,
    { header: "Payment", value: payment },
  ];
}

export type AiTabExportDeps = {
  session: () => Promise<{ role: string; permissions?: readonly string[] } | null>;
  load: () => Promise<{ rows: AiTabRow[]; days: number }>;
  now: () => Date;
};

const plain = (body: string, status: number) => new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "private, no-store" } });

export async function handleAiTabExport(req: Request, deps: AiTabExportDeps): Promise<Response> {
  const session = await deps.session();
  if (!session || session.role !== "admin") return plain("Sign in as an admin to download this.", 401);
  if (!allows(session.permissions, ["interns:read"])) return plain("Your role doesn't include this export. Ask a super admin for access.", 403);
  const url = new URL(req.url);
  const tab = url.searchParams.get("filter");
  if (tab !== "waiting" && tab !== "sent" && tab !== "completed") return plain("Unknown tab. Use filter=waiting, sent or completed.", 400);
  const now = deps.now();
  try {
    const { rows, days } = await deps.load();
    const picked = aiTabRows(rows, (url.searchParams.get("q") ?? "").trim(), now, days)[tab];
    return csvResponse(toCsv(picked, columns(tab, now)), csvFilename(`ai-interviews-${OPEN_TABS[tab]}`, now));
  } catch (error) {
    console.error("[admin/ai-interviews export]", error);
    return plain("Couldn't build the file. Nothing was changed. Try again in a moment.", 500);
  }
}

