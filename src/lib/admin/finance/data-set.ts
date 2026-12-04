import type { SortKey } from "./multi-sort.ts";

/**
 * A list as plain JSON (owner spec, 3 Dec 2026: every KPI, count and row action opens a floating list): a server page
 * or an admin JSON route builds it, the client's DataSetTable renders it with sorting and column toggles.
 * Money is ₹ paise; dates are ISO strings.
 */
export type CellTone = "success" | "warning" | "danger" | "info" | "neutral";
export type CellBadge = { label: string; tone: CellTone };
export type CellView = { label: string; href: string; title: string };
export type CellBand = { band: "standard" | "skilled" | "assured" | null; score: number | null };
export type DataCell = string | number | null | CellBadge | CellView | CellBand;
/** `money` is ₹ paise; `usd` is $ cents, its own column (employer money keeps ₹ and $ apart). */
export type DataKind = "text" | "number" | "money" | "usd" | "date" | "badge" | "view" | "band" | "pct";
export type DataColumn = { key: string; header: string; kind?: DataKind; defaultHidden?: boolean; fixed?: boolean };
export type DataRow = { id: string } & Record<string, DataCell>;
export type DataSet = { title: string; description?: string; columns: DataColumn[]; rows: DataRow[]; note?: string; initialSort?: SortKey[] };

/** The coffee names the Intern billing lists use for the three score bands (one place, so the screen and its CSV agree). */
export const BAND_NAME = { standard: "Espresso", skilled: "Cappuccino", assured: "Latte" } as const;
