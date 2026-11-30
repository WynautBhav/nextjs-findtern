/**
 * What a destructive action puts in its audit row: a readable copy of the row before it went, so the log
 * still says what was lost. Pure; the audit writer redacts secrets and account numbers on top (redactMeta).
 */

/** A bulk delete records at most this many rows; `count` still carries the real total. */
export const SNAPSHOT_MAX_ITEMS = 50;
import { cleanContactBody, parseContactMessage } from "./contact-meta.ts";

const EXCERPT = 200;

/** Whitespace collapsed, cut at 200 characters. */
export function excerpt(text: string | null | undefined, max = EXCERPT): string {
  const flat = (text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

const iso = (d: Date | null | undefined) => (d instanceof Date ? d.toISOString() : undefined);

function readableBody(message: string, queryType?: string | null): string {
  const meta = parseContactMessage(message, queryType);
  return cleanContactBody(meta.body, meta.kind).text;
}

export function messageSnapshot(m: { firstName: string; lastName: string; email: string; queryType?: string | null; subject: string | null; message: string; createdAt: Date | null }) {
  return {
    sender: `${m.firstName} ${m.lastName}`.trim() + ` <${m.email}>`,
    queryType: m.queryType ?? undefined,
    subject: m.subject ?? undefined,
    // The text staff saw in the inbox: header lines and system ids are not part of what was written.
    excerpt: excerpt(readableBody(m.message, m.queryType)),
    createdAt: iso(m.createdAt),
  };
}

/** Scalars (and lists of strings) of a row, long text trimmed; ids, empty values and nested objects left out. */
export function rowSnapshot(row: Record<string, unknown>, skip: string[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (k === "id" || skip.includes(k) || v == null || v === "") continue;
    if (v instanceof Date) out[k] = v.toISOString();
    else if (typeof v === "string") { if (!v.startsWith("data:")) out[k] = excerpt(v); } // inline images are not a record of anything
    else if (typeof v === "number" || typeof v === "boolean") out[k] = v;
    else if (Array.isArray(v) && v.every((x) => typeof x === "string")) out[k] = v;
  }
  return out;
}

/**
 * A link reduced to its host and the last 4 characters of its id ("drive.google.com…2345"). The path and query
 * are never kept: a Drive "anyone with the link" file id is the access key. Not a URL: kept as typed.
 */
export function linkForAudit(link: string | null | undefined): string | null {
  const s = (link ?? "").trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    const parts = u.pathname.split("/").filter(Boolean);
    const d = parts.indexOf("d");
    const id = u.searchParams.get("id") ?? (d >= 0 ? parts[d + 1] : parts[parts.length - 1]) ?? "";
    return id ? `${u.host}…${id.slice(-4)}` : u.host;
  } catch {
    return s;
  }
}
