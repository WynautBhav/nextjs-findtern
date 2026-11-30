/**
 * Contact-message envelope, shared by the in-app report widget (writer) and
 * the admin inbox (reader).
 *
 * The legacy app (server/routes.ts `/api/support/feedback`) stores support
 * reports as plain text with header lines, and its admin inbox parses them
 * back out (admin-contact-messages.tsx `parseSupportMeta`):
 *
 *   kind: report
 *   userType: intern
 *   userId: <id>
 *   pageUrl: https://findtern.in/dashboard
 *   message:
 *   <body, any number of lines>
 *   video: /uploads/support/<file>
 *   attachments: /uploads/support/<a>, /uploads/support/<b>
 *
 * Both apps share the table, so the new app writes the same shape and reads
 * every shape that is in it: legacy reports, website contact-form messages
 * (no header at all) and the first new-app rows ("Attachment: <url>").
 *
 * Pure functions only, so the parsing is unit tested.
 */

import { CONTACT_TYPES, type ContactType } from "../contact-types.ts";

export type ContactKind = "report" | "feedback" | "website";
export type ContactRole = "intern" | "employer" | "college";

/**
 * Who sent a message: ONE definition for the "From" filter (the page builds
 * its SQL from these rules) and the inbox label (contactRoleOf below).
 * `header` is the in-app "userType:" value; `queryTypes` are the website
 * form's query types, used only when the message has no userType header.
 */
export const ROLE_RULES: Record<ContactRole, { header: string; queryTypes: string[] }> = {
  intern: { header: "intern", queryTypes: ["intern"] },
  employer: { header: "employer", queryTypes: ["hiring", "employer"] },
  college: { header: "college", queryTypes: ["college"] },
};

/**
 * The Contact-us form's own labels, keyed by CONTACT_TYPES. `employer` is the
 * legacy name for hiring. Each type lists the stored values it matches.
 */
export const QUERY_TYPE_LABEL: Record<ContactType, string> = {
  general: "General question",
  hiring: "Hiring an intern",
  intern: "Looking for an internship",
  college: "College partnership",
};
export const QUERY_TYPE_VALUES: Record<ContactType, string[]> = {
  general: ["general"],
  hiring: ["hiring", "employer"],
  intern: ["intern"],
  college: ["college"],
};

export type ContactMeta = {
  /** Legacy kind: in-app "report" / "feedback"; null for the website form. */
  kind: "report" | "feedback" | "website" | null;
  /** Sender role from the header (or the query type for website messages). */
  role: ContactRole | null;
  userId: string | null;
  pageUrl: string | null;
  /** Optional finer topic the new widget adds (bug / idea / question). */
  topic: string | null;
  /** The message without its header and attachment lines. */
  body: string;
  /** Safe, clickable file links: video first, then attachments, then URLs in the body. */
  files: ContactFile[];
};

export type ContactFile = { href: string; name: string; type: "image" | "video" | "pdf" | "file" };

const HEADER = /^([A-Za-z][A-Za-z ]{0,39}):\s*(.*)$/;
const KNOWN_HEADERS = new Set(["kind", "usertype", "userid", "pageurl", "topic"]);
const FILE_LINE = /^(video|attachments?)\s*:\s*(.*)$/i;
const SUPPORT_FILE = /^\/api\/admin\/support-file\/[A-Za-z0-9_.-]+$/;
const LEGACY_UPLOAD = /^\/uploads\/[\w\-./%]+$/;

/**
 * Turns a stored link into a same-origin path the admin can open, or null.
 * Only the two access-checked file routes are allowed: `/uploads/...`
 * (legacy store, admin-only for support files) and the new support-file
 * route. Absolute legacy links (`https://findtern.in/uploads/x`) keep only
 * their path, so they open through the same check.
 */
export function safeFileHref(raw: string): string | null {
  let value = raw.trim().replace(/[),.\]]+$/g, "");
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) {
    try {
      value = new URL(value).pathname;
    } catch {
      return null;
    }
  } else if (value.startsWith("uploads/")) {
    value = `/${value}`;
  }
  if (value.includes("..")) return null;
  if (SUPPORT_FILE.test(value) || LEGACY_UPLOAD.test(value)) return value;
  return null;
}

function fileOf(href: string): ContactFile {
  const name = decodeURIComponent(href.split("/").pop() ?? "file");
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  const type: ContactFile["type"] = ["png", "jpg", "jpeg", "webp", "gif"].includes(ext)
    ? "image"
    : ["mp4", "webm", "mov", "m4v"].includes(ext)
      ? "video"
      : ext === "pdf"
        ? "pdf"
        : "file";
  return { href, name, type };
}

/** Every file URL in free text (legacy `extractUploadUrlsFromText` + the new route). */
export function filesInText(text: string): string[] {
  const matches = text.match(/(https?:\/\/[^\s,]+|\/uploads\/[\w\-./%]+|(?<![\w/])uploads\/[\w\-./%]+|\/api\/admin\/support-file\/[A-Za-z0-9_.-]+)/gi) ?? [];
  return matches.map(safeFileHref).filter((x): x is string => Boolean(x));
}

/**
 * The sender role. A "userType:" header decides alone (an unknown one such as
 * admin gives no role); without a header the website query type decides.
 */
export function contactRoleOf(userType: string | null | undefined, queryType: string | null | undefined): ContactRole | null {
  const header = String(userType ?? "").trim().toLowerCase();
  const query = String(queryType ?? "").trim().toLowerCase();
  const rules = Object.entries(ROLE_RULES) as [ContactRole, (typeof ROLE_RULES)[ContactRole]][];
  if (userType != null) return rules.find(([, r]) => header.startsWith(r.header))?.[0] ?? null;
  return rules.find(([, r]) => r.queryTypes.includes(query))?.[0] ?? null;
}

/** "Query type" shown for website Contact-us messages only; in-app reports and feedback have none. */
export function contactQueryTypeLabel(queryType: string | null | undefined, kind: ContactMeta["kind"]): string | null {
  if (kind === "report" || kind === "feedback") return null;
  const raw = String(queryType ?? "").trim();
  if (!raw) return null;
  const type = CONTACT_TYPES.find((t) => QUERY_TYPE_VALUES[t].includes(raw.toLowerCase()));
  return type ? QUERY_TYPE_LABEL[type] : raw;
}

export function parseContactMessage(message: string, queryType?: string | null): ContactMeta {
  const lines = String(message ?? "").replace(/\r\n?/g, "\n").split("\n");
  const meta: Record<string, string> = {};
  let bodyStart = 0;
  let sawHeader = false;

  // Header block: known keys up to "message:" (legacy) or the first other line.
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {
      if (sawHeader) continue;
      break;
    }
    const m = HEADER.exec(line);
    if (!m) break;
    const key = m[1].trim().toLowerCase();
    if (key === "message") {
      meta.message = m[2].trim();
      bodyStart = i + 1;
      sawHeader = true;
      break;
    }
    if (!KNOWN_HEADERS.has(key)) break;
    meta[key] = m[2].trim();
    sawHeader = true;
    bodyStart = i + 1;
  }

  // Trailing file lines (legacy writes them after the body).
  let bodyEnd = lines.length;
  const declared: string[] = [];
  for (let i = lines.length - 1; i >= bodyStart; i--) {
    const line = lines[i].trim();
    if (!line) {
      bodyEnd = i;
      continue;
    }
    const m = FILE_LINE.exec(line);
    if (!m) break;
    declared.unshift(...m[2].split(",").map((s) => s.trim()).filter(Boolean));
    bodyEnd = i;
  }

  const bodyLines = lines.slice(bodyStart, bodyEnd);
  if (meta.message) bodyLines.unshift(meta.message);
  // First new-app rows: "Attachment: <url>" on its own line inside the body.
  const kept: string[] = [];
  for (const line of bodyLines) {
    const m = /^\s*attachment\s*:\s*(\S+)\s*$/i.exec(line);
    if (m && safeFileHref(m[1])) declared.push(m[1]);
    else kept.push(line);
  }
  const body = kept.join("\n").trim();

  const hrefs = [...declared.map(safeFileHref), ...filesInText(body)].filter((x): x is string => Boolean(x));
  const files = [...new Set(hrefs)].map(fileOf);

  const kindRaw = (meta.kind ?? "").toLowerCase();
  const kind = kindRaw === "report" || kindRaw === "feedback" || kindRaw === "website" ? kindRaw : null;

  return {
    kind,
    role: contactRoleOf(meta.usertype, queryType),
    userId: meta.userid?.trim() || null,
    pageUrl: meta.pageurl?.trim() || null,
    topic: meta.topic?.trim() || null,
    body: sawHeader || declared.length ? body : String(message ?? "").trim(),
    files,
  };
}

/** Legacy kind for a new-widget topic: broken things are reports, the rest feedback. */
export function legacyKindOf(topic: string): "report" | "feedback" {
  return topic === "bug" || topic === "report" ? "report" : "feedback";
}

/** Builds the stored text in the legacy envelope (see the module comment). */
export function formatSupportMessage(input: {
  kind: "report" | "feedback";
  userType: "intern" | "employer" | "admin";
  userId?: string | null;
  pageUrl?: string | null;
  topic?: string | null;
  message: string;
  video?: string | null;
  attachments?: string[];
}): string {
  const parts = [`kind: ${input.kind}`, `userType: ${input.userType}`];
  if (input.userId) parts.push(`userId: ${input.userId}`);
  if (input.pageUrl) parts.push(`pageUrl: ${input.pageUrl}`);
  if (input.topic) parts.push(`topic: ${input.topic}`);
  parts.push("message:");
  parts.push(input.message.trim());
  if (input.video) parts.push(`video: ${input.video}`);
  if (input.attachments?.length) parts.push(`attachments: ${input.attachments.join(", ")}`);
  return parts.join("\n");
}

/**
 * A page URL from the browser, kept only when it is an http(s) URL or a
 * site path, trimmed to a sane length. It is shown to staff as a link, so
 * nothing else (javascript:, data:) is ever stored.
 */
export function cleanPageUrl(raw: unknown): string | null {
  const value = String(raw ?? "").trim().slice(0, 500);
  if (!value) return null;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/* ── Display cleaning: the stored text keeps its ids, the screen does not ── */

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID_AFTER_NAME = new RegExp(`\\s*\\(${UUID}\\)`, "gi");
const UUID_ONLY_LINE = new RegExp(`^[\\w ]{1,40}:\\s*${UUID}\\s*$`, "i");
const CAMPUS_DRIVE_LINE = new RegExp(`^campusDrive:\\s*${UUID}\\s*\\(([^)]*)\\)\\s*$`, "i");
const OFFER_LETTER_LINE = /^offerLetter:\s*(\S+)\s*$/i;
const OFFER_LETTER_PATH = new RegExp(`^/api/proposals/${UUID}/offer-letter$`, "i");

/** The keys the app itself writes into reports and the full-time-offer message; only these lines are ever cleaned. */
const SYSTEM_KEY_LINE = /^(employer|candidate|proposal|campusDrive|offerLetter|Project|Company)\s*:/i;
/** The full-time-offer message is website-shaped (no kind header), so it is recognised by its own template lines. */
const isOfferTemplate = (body: string) => /^employer:/im.test(body) && /^proposal:/im.test(body);

export type CleanContactBody = { text: string; links: { label: string; href: string }[] };

/** Same-origin path of our own offer-letter route, or null. Anything else (other hosts, other paths) is never a href. */
function offerLetterHref(raw: string): string | null {
  let path = raw.trim();
  if (/^https?:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname;
    } catch {
      return null;
    }
    // shortcut: any host is accepted because only the path is kept; the link then opens on the admin's own origin.
  }
  return OFFER_LETTER_PATH.test(path) ? path : null;
}

/**
 * The message body as shown to staff (list preview and reading pane; stored text and search are untouched).
 * Only app-written messages are cleaned (`kind` report/feedback, or the full-time-offer template), and only their known
 * system-key lines; a person's own text, such as a website contact form, is never touched.
 * " (uuid)" after a name is dropped, a line whose value is only a uuid is dropped, the campus-drive line keeps just
 * its hiring fee, and the offer-letter URL becomes a short "Offer letter" link.
 */
export function cleanContactBody(body: string, kind?: ContactKind | null): CleanContactBody {
  const links: CleanContactBody["links"] = [];
  const lines: string[] = [];
  const text = String(body ?? "");
  const system = kind === "report" || kind === "feedback" || isOfferTemplate(text);
  for (const line of text.split("\n")) {
    if (!system || !SYSTEM_KEY_LINE.test(line.trim())) {
      lines.push(line);
      continue;
    }
    const letter = OFFER_LETTER_LINE.exec(line.trim());
    const href = letter ? offerLetterHref(letter[1]) : null;
    if (href) {
      links.push({ label: "Offer letter", href });
      continue;
    }
    const drive = CAMPUS_DRIVE_LINE.exec(line.trim());
    if (drive) {
      lines.push(`Campus drive: ${drive[1].trim()}`);
      continue;
    }
    if (UUID_ONLY_LINE.test(line.trim())) continue;
    lines.push(line.replace(UUID_AFTER_NAME, ""));
  }
  return { text: lines.join("\n").trim(), links };
}

/** A page URL with each uuid segment shortened to an ellipsis, for display only; the link keeps the full URL. */
export function shortPageUrl(url: string): string {
  return url.replace(new RegExp(UUID, "gi"), "…");
}
