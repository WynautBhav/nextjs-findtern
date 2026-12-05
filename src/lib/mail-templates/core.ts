import type { EmailContent } from "../emails.ts";

/**
 * Admin › Mails (owner brief, 5 Dec 2026): the words of every automated email can be edited; the layout, branding and
 * styling never can (renderEmail draws them, and it escapes every text it is given).
 *
 * How an edit reaches a real send, safely:
 * - Each email builder is wrapped (`templated`). When it runs, it is run a second time with every non-empty text input
 *   replaced by a placeholder (`{{name}}`), so each text field is known in two forms: the real one and the placeholder
 *   one (`base`). The real text inputs are kept as the placeholder values (`vars`).
 * - A saved edit names a field ("subject", "lines.0", ...), the placeholder text it was written against (`base`) and the
 *   new text. At send time it is used only when the email's own placeholder text for that field still equals `base`:
 *   a field built from a live date or number, a branch the email took this time, or a default changed in code since,
 *   all fall back to the default instead of sending stale or broken words.
 * - Placeholders in the new text are filled from `vars`; an unknown one makes the edit fall back too.
 */

export type FieldPath = string; // "subject" | "preheader" | "heading" | "greeting" | "status" | "cta" | "reason" | `lines.${n}` | `bullets.${n}`
export type TemplateTag = { key: string; base: Record<FieldPath, string>; vars: Record<string, string> };
export type FieldOverride = { base: string; text: string };
export type TemplateOverride = Record<FieldPath, FieldOverride>;

const SINGLE = ["subject", "preheader", "heading", "greeting", "status", "reason"] as const;

/** Every editable text of an email, by path. Facts, codes and links are data, not copy: not editable. */
export function fieldsOf(c: EmailContent): Record<FieldPath, string> {
  const out: Record<FieldPath, string> = {};
  for (const k of SINGLE) if (typeof c[k] === "string" && c[k]) out[k] = c[k] as string;
  c.lines.forEach((l, i) => (out[`lines.${i}`] = l));
  (c.bullets ?? []).forEach((b, i) => (out[`bullets.${i}`] = b));
  if (c.cta?.label) out.cta = c.cta.label;
  return out;
}

/** A copy of the email with these fields' texts replaced. */
export function withFields(c: EmailContent, set: Record<FieldPath, string>): EmailContent {
  const next: EmailContent = { ...c, lines: [...c.lines], bullets: c.bullets ? [...c.bullets] : undefined, cta: c.cta ? { ...c.cta } : undefined };
  for (const [path, text] of Object.entries(set)) {
    const [head, idx] = path.split(".");
    if (head === "lines" && idx !== undefined && Number(idx) < next.lines.length) next.lines[Number(idx)] = text;
    else if (head === "bullets" && idx !== undefined && next.bullets && Number(idx) < next.bullets.length) next.bullets[Number(idx)] = text;
    else if (head === "cta" && next.cta) next.cta.label = text;
    else if ((SINGLE as readonly string[]).includes(head)) (next as Record<string, unknown>)[head] = text;
  }
  return next;
}

export const PLACEHOLDER = /\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g;
export const placeholdersIn = (text: string): string[] => [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1]))];
const token = (name: string) => `{{${name}}}`;

/** The arguments with every non-empty top-level text replaced by its placeholder; everything else unchanged. */
export function tokenize<A>(args: A): { tokens: A; vars: Record<string, string> } {
  if (!args || typeof args !== "object" || Array.isArray(args)) return { tokens: args, vars: {} };
  const tokens: Record<string, unknown> = {};
  const vars: Record<string, string> = {};
  for (const [k, v] of Object.entries(args as Record<string, unknown>)) {
    // Ids, links and paths stay real: they build buttons and addresses, and are never words to edit.
    if (typeof v === "string" && v.trim() !== "" && /^[a-zA-Z][a-zA-Z0-9_]*$/.test(k) && !/(?:^id|Id|Url|url|Path|path|Link|link|Href|href|otp|Otp|Code|code)$/.test(k)) {
      tokens[k] = token(k);
      vars[k] = v;
    } else tokens[k] = v;
  }
  return { tokens: tokens as A, vars };
}

/** Fill `{{name}}` from vars; null when one is unknown (the caller then keeps the default). */
export function fill(text: string, vars: Record<string, string>): string | null {
  let missing = false;
  const out = text.replace(PLACEHOLDER, (_, name: string) => {
    if (!(name in vars)) missing = true;
    return vars[name] ?? "";
  });
  return missing ? null : out;
}

/** The fields whose placeholder form, filled with `vars`, gives back exactly the real text: only these can be edited. */
function consistent(real: EmailContent, tokenForm: EmailContent, vars: Record<string, string>): Record<FieldPath, string> {
  const want = fieldsOf(real);
  const out: Record<FieldPath, string> = {};
  for (const [path, base] of Object.entries(fieldsOf(tokenForm))) if (want[path] !== undefined && fill(base, vars) === want[path]) out[path] = base;
  return out;
}

const CODE_WORD = /^[a-z][a-z_]{0,23}$/;

/**
 * The key of the wording this send took: the template key, plus the switches that chose it, e.g.
 * `meetingScheduled[forEmployer]` or `paymentReminder[type=due]`. Each variant is edited on its own, because its words
 * differ. A switch is a true flag, or a short code word ("due", "full_time") that could not become a placeholder.
 */
export function variantKey(key: string, args: unknown, placeholders: readonly string[]): string {
  if (!args || typeof args !== "object" || Array.isArray(args)) return key;
  const parts: string[] = [];
  for (const [k, v] of Object.entries(args as Record<string, unknown>).sort(([x], [y]) => x.localeCompare(y))) {
    if (v === true) parts.push(k);
    else if (typeof v === "string" && !placeholders.includes(k) && CODE_WORD.test(v)) parts.push(`${k}=${v}`);
  }
  return parts.length ? `${key}[${parts.join(",")}]` : key;
}

/**
 * Wrap an email builder so what it returns carries its template key, its placeholder texts and its text inputs.
 * An input that picks a branch ("employer" or "college", "accepted" or "rejected") is not a word to edit: replacing it
 * with a placeholder changes what the builder writes, so it is found (each input is tried alone) and kept real. Then
 * only fields that fill back to exactly the real text are editable. The builder is pure; a builder that throws on
 * placeholder inputs just returns untagged (never editable, never broken).
 */
export function templated<A>(key: string, build: (a: A) => EmailContent): (a: A) => EmailContent {
  return (args: A) => {
    const real = build(args);
    try {
      const { vars: all } = tokenize(args);
      const safe: string[] = [];
      for (const k of Object.keys(all)) {
        const one = { ...(args as Record<string, unknown>), [k]: token(k) } as A;
        const tokenForm = build(one);
        const realFields = fieldsOf(real);
        const tokenFields = fieldsOf(tokenForm);
        const same = Object.keys(realFields).length === Object.keys(tokenFields).length && Object.entries(tokenFields).every(([p, t]) => fill(t, { [k]: all[k] }) === realFields[p]);
        if (same) safe.push(k);
      }
      const words = safe;
      const tokens = { ...(args as Record<string, unknown>), ...Object.fromEntries(words.map((k) => [k, token(k)])) } as A;
      const tokenForm = build(tokens);
      // Only details the default email already shows can be placed: an edit can move or drop them, never reveal new
      // ones (an employer email never gains a candidate detail its default leaves out).
      const shown = new Set(Object.values(fieldsOf(tokenForm)).flatMap(placeholdersIn));
      const vars = Object.fromEntries(words.filter((k) => shown.has(k)).map((k) => [k, all[k]]));
      return { ...real, template: { key: variantKey(key, args, safe), base: consistent(real, tokenForm, vars), vars } };
    } catch {
      return real;
    }
  };
}

/** Wrap every builder of a set (`emails`), keyed `<prefix><name>`. */
export function templatedSet<T extends Record<string, (a: never) => EmailContent>>(prefix: string, set: T): T {
  const out: Record<string, unknown> = {};
  for (const [name, fn] of Object.entries(set)) out[name] = templated(`${prefix}${name}`, fn as (a: unknown) => EmailContent);
  return out as T;
}

/** Tag an email built inline (no builder to wrap): its placeholder form is given by the caller. */
export function tagged(c: EmailContent, key: string, tokenForm: EmailContent, vars: Record<string, string>): EmailContent {
  return { ...c, template: { key, base: consistent(c, tokenForm, vars), vars } };
}

/** The email with the saved edits that still fit it; everything else stays the default. */
export function applyOverride(c: EmailContent, o: TemplateOverride | undefined): EmailContent {
  const t = c.template;
  if (!t || !o) return c;
  const set: Record<FieldPath, string> = {};
  for (const [path, ov] of Object.entries(o)) {
    if (t.base[path] !== ov.base) continue;
    const text = fill(ov.text, t.vars);
    if (text !== null && text.trim()) set[path] = text;
  }
  return Object.keys(set).length ? withFields(c, set) : c;
}

// ---- Saving ---------------------------------------------------------------------------------------------------------

export const FIELD_MAX = { subject: 200, preheader: 300, heading: 200, greeting: 120, status: 80, cta: 60, reason: 600, line: 2000 } as const;
const maxOf = (path: FieldPath) => (path.startsWith("lines.") || path.startsWith("bullets.") ? FIELD_MAX.line : FIELD_MAX[path as keyof typeof FIELD_MAX] ?? FIELD_MAX.line);

export type FieldProblem = { path: FieldPath; error: string };

/**
 * What is wrong with an edit, field by field. `defaults` is the template's placeholder form; `locked` the fields built
 * from live dates or numbers. Placeholders may be dropped, moved or repeated, never invented.
 */
export function overrideProblems(edit: Record<FieldPath, string>, defaults: Record<FieldPath, string>, locked: readonly FieldPath[], allowed: readonly string[]): FieldProblem[] {
  const problems: FieldProblem[] = [];
  for (const [path, text] of Object.entries(edit)) {
    if (!Object.hasOwn(defaults, path)) problems.push({ path, error: "This email has no such text." });
    else if (locked.includes(path)) problems.push({ path, error: "This text is built from live dates or numbers and cannot be edited." });
    else if (!text.trim()) problems.push({ path, error: "Write some text, or reset this field to the default." });
    else if (text.length > maxOf(path)) problems.push({ path, error: `At most ${maxOf(path)} characters.` });
    else if (/[<>]/.test(text)) problems.push({ path, error: "Plain text only: no < or >." });
    else {
      const unknown = placeholdersIn(text).filter((p) => !allowed.includes(p));
      if (unknown.length) problems.push({ path, error: `Unknown placeholder${unknown.length > 1 ? "s" : ""}: ${unknown.map(token).join(", ")}.` });
      // A {{ that is not a whole placeholder would be sent as written.
      else if (/\{\{|\}\}/.test(text.replace(PLACEHOLDER, ""))) problems.push({ path, error: "A placeholder is not closed: write it as {{name}}." });
    }
  }
  return problems;
}

/** The stored override for an edit: only fields that differ from the default, each with the default it was written on. */
export function toOverride(edit: Record<FieldPath, string>, defaults: Record<FieldPath, string>): TemplateOverride {
  const out: TemplateOverride = {};
  for (const [path, text] of Object.entries(edit)) if (Object.hasOwn(defaults, path) && text !== defaults[path]) out[path] = { base: defaults[path], text };
  return out;
}
