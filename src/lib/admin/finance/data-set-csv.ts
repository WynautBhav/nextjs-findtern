import { formatDate, formatMoney } from "../../format.ts";
import type { CsvColumn } from "../csv.ts";
import { BAND_NAME, type DataCell, type DataColumn, type DataKind, type DataRow } from "./data-set.ts";

const isObj = (v: DataCell): v is Exclude<DataCell, string | number | null> => typeof v === "object" && v !== null;

/** One cell of a pop-up list as the screen words it (₹ with separators, "4 Dec 2026", the badge label), for its CSV. */
export function dataCellText(kind: DataKind, v: DataCell): string {
  if (v === null || v === undefined || v === "") return "";
  if (isObj(v)) return "band" in v ? (v.band ? `${BAND_NAME[v.band]}${v.score !== null ? ` ${v.score.toFixed(1)}` : ""}` : "") : v.label;
  switch (kind) {
    case "money":
      return typeof v === "number" ? formatMoney(v, "INR", { zeroLabel: false }) : "";
    case "usd":
      return typeof v === "number" ? formatMoney(v, "USD", { zeroLabel: false }) : "";
    case "number":
      return typeof v === "number" ? v.toLocaleString("en-IN") : String(v);
    case "pct":
      return typeof v === "number" ? `${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })}%` : String(v);
    case "date":
      return typeof v === "string" ? formatDate(v) : "";
    default:
      return String(v);
  }
}

/** A pop-up list column as a CSV column; null for a "view" column (a link to a document, not data). */
export function dataCsvColumn(c: DataColumn): CsvColumn<DataRow> | null {
  const kind = c.kind ?? "text";
  return kind === "view" ? null : { header: c.header, value: (r) => dataCellText(kind, r[c.key] ?? null) };
}
