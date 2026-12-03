"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";

import { csvFilename } from "@/lib/admin/csv";
import { FILTER_BUTTON } from "./filter-controls.tsx";

/** The text of a cell as people read it: separate lines (name, email) joined with " · ", runs inside one element kept whole. */
export function cellText(cell: Element): string {
  // A control in a cell exports its current value, not every option it offers.
  const select = cell.querySelector("select");
  if (select) return (select as HTMLSelectElement).selectedOptions?.[0]?.textContent?.trim() ?? "";
  const on = cell.querySelector('[aria-checked="true"], [aria-pressed="true"], input:checked');
  if (on) return (on.getAttribute("aria-label") ?? on.closest("label")?.textContent ?? on.textContent ?? "").trim();
  const parts: string[] = [];
  let lastParent: Node | null = null;
  const walker = cell.ownerDocument.createTreeWalker(cell, 4 /* NodeFilter.SHOW_TEXT */);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (el?.closest("[aria-hidden=true], .sr-only, script, style, button, option")) continue;
    const t = (n.textContent ?? "").replace(/\s+/g, " ");
    if (!t.trim()) continue;
    if (el === lastParent && parts.length) parts[parts.length - 1] += t;
    else parts.push(t.trim());
    lastParent = el;
  }
  return parts.map((p) => p.trim()).filter(Boolean).join(" · ");
}

/** Header cells and body rows of the table marked `data-export-id={id}` in a parsed page; action columns (no header) are left out. */
export function readTable(doc: Document, id: string): { header: string[]; rows: string[][] } | null {
  const table = doc.querySelector(`table[data-export-id="${CSS.escape(id)}"]`);
  if (!table) return null;
  const heads = [...table.querySelectorAll("thead th")].map((th) => cellText(th));
  const keep = heads.map((h, i) => (h && !/^actions?$/i.test(h) ? i : -1)).filter((i) => i >= 0);
  const rows = [...table.querySelectorAll("tbody tr")]
    .map((tr) => [...tr.querySelectorAll(":scope > td")])
    .filter((tds) => tds.length === heads.length)
    .map((tds) => keep.map((i) => cellText(tds[i])));
  return { header: keep.map((i) => heads[i]), rows };
}

const csvCell = (v: string) => (/[",\r\n]/.test(v) || /^[=+\-@]/.test(v) ? `"${(/^[=+\-@]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"` : v);

/**
 * Export for a server-paged admin list: every page of the list as it stands (search, filters and sort from the URL), with
 * the columns on screen. It opens the same pages the admin would, one by one in a hidden same-origin frame, and reads each
 * table as rendered, so the file matches the screen exactly.
 */
export function PagesExport({ id, name, pages, pageKey }: { id: string; name: string; pages: number; pageKey: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Opens one page of the list in a hidden same-origin frame and reads its table once React has rendered every row. */
  async function readPage(frame: HTMLIFrameElement, page: number): Promise<{ header: string[]; rows: string[][] } | null> {
    const url = new URL(window.location.href);
    url.searchParams.set(pageKey, String(page));
    await new Promise<void>((resolve, reject) => {
      frame.onload = () => resolve();
      frame.onerror = () => reject(new Error("load"));
      frame.src = url.toString();
    });
    // Streamed parts of the page land after load: wait until the table holds rows that match its header (or 10 s).
    for (let i = 0; i < 100; i += 1) {
      const doc = frame.contentDocument;
      const got = doc ? readTable(doc, id) : null;
      if (got && got.rows.length && got.rows.every((r) => r.some(Boolean))) return got;
      await new Promise((r) => setTimeout(r, 100));
    }
    return frame.contentDocument ? readTable(frame.contentDocument, id) : null;
  }

  async function run() {
    setError(null);
    const all: string[][] = [];
    let header: string[] = [];
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.cssText = "position:fixed;left:-10000px;top:0;width:1440px;height:900px;border:0;visibility:hidden";
    document.body.appendChild(frame);
    try {
      for (let p = 1; p <= Math.max(1, pages); p += 1) {
        setBusy(`${p}/${Math.max(1, pages)}`);
        const got = await readPage(frame, p);
        if (!got || !got.rows.length) break;
        header = got.header;
        all.push(...got.rows);
      }
      if (!header.length) throw new Error("empty");
      const body = `\uFEFF${[header, ...all].map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
      const href = URL.createObjectURL(new Blob([body], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = href;
      a.download = csvFilename(name);
      a.click();
      URL.revokeObjectURL(href);
    } catch {
      setError("Could not export. Try again.");
    } finally {
      frame.remove();
      setBusy(null);
    }
  }

  return (
    <>
      <button type="button" onClick={run} disabled={busy !== null} className={FILTER_BUTTON} aria-describedby={error ? `${id}-export-error` : undefined}>
        {busy ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Download className="size-4" aria-hidden />}
        {busy ? `Exporting ${busy}` : "Export"}
      </button>
      {error ? (
        <span id={`${id}-export-error`} role="alert" className="text-xs text-[color:var(--admin-bad,#b42318)]">
          {error}
        </span>
      ) : null}
    </>
  );
}
