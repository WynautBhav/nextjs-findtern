"use client";

import { useMemo } from "react";

import { PromoRowActions } from "@/components/admin/finance/intern-promo-actions";
import { BreakdownTrigger, SmartTable, type SmartColumn } from "@/components/admin/finance/smart-table";
import { StatusBadge } from "@/components/admin/status-badge";
import type { PromoCode } from "@/lib/db/schema";
import { PROMO_COLUMNS, PROMO_STATUS_LABEL, PROMO_TYPE_LABEL, seatShare, type InternPromoRow, type PromoColumnKey } from "@/lib/admin/finance/intern-promo";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const n = (x: number) => x.toLocaleString("en-IN");
const date = (iso: string | null) => (iso ? formatDate(iso) : <span className="text-text-subtle">—</span>);
const TONE = { active: "success", inactive: "neutral", expired: "neutral", full: "neutral" } as const;
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** What each column draws and sorts on; the headers and which columns are figures come from PROMO_COLUMNS, the list the CSV reads too. */
const COLUMN: Record<PromoColumnKey, Pick<SmartColumn<InternPromoRow>, "cell" | "sortValue">> = {
  promo: {
    sortValue: (r) => r.code.toLowerCase(),
    cell: (r) => (
      <span className="block min-w-0">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-medium text-foreground">{r.code}</span>
          {r.fullWaiver ? <StatusBadge tone="danger" label="Full waiver" dot={false} className="shrink-0" /> : null}
        </span>
        {r.description ? <span className="block truncate text-xs text-text-subtle">{r.description}</span> : null}
      </span>
    ),
  },
  type: { sortValue: (r) => PROMO_TYPE_LABEL[r.type], cell: (r) => PROMO_TYPE_LABEL[r.type] },
  status: { sortValue: (r) => PROMO_STATUS_LABEL[r.status], cell: (r) => <StatusBadge tone={TONE[r.status]} label={PROMO_STATUS_LABEL[r.status]} /> },
  seatsIssued: { sortValue: (r) => r.seatsIssued, cell: (r) => (r.seatsIssued === null ? <span className="text-text-subtle">No limit</span> : n(r.seatsIssued)) },
  seatsFilled: {
    sortValue: (r) => r.seatsFilled,
    // Every row opens who used the code, even at 0 (the pop-up then says so).
    cell: (r) => {
      const share = seatShare(r);
      return (
        <BreakdownTrigger
          href={`/api/admin/finance/intern/promo/${r.id}/redemptions`}
          label={`See who used ${r.code}, ${n(r.seatsFilled)} seats filled`}
          storageKey="intern-promo-redemptions"
          className={cn("-my-1 -mr-1 inline-flex min-h-9 flex-col items-end justify-center gap-1 rounded-sm px-1 underline decoration-dotted underline-offset-4 hover:decoration-solid max-lg:min-h-11", FOCUS)}
        >
          <span>{n(r.seatsFilled)}{r.seatsIssued !== null ? <span className="sr-only"> of {n(r.seatsIssued)}</span> : null}</span>
          {share !== null ? (
            <span aria-hidden className="block h-0.5 w-16 rounded-full bg-[color:var(--admin-rule)]">
              <span className="block h-full rounded-full bg-foreground" style={{ width: `${share * 100}%` }} />
            </span>
          ) : null}
        </BreakdownTrigger>
      );
    },
  },
  discount: { sortValue: (r) => r.discountSort, cell: (r) => r.discountLabel },
  issued: { sortValue: (r) => r.issuedAt, cell: (r) => date(r.issuedAt) },
  expiry: { sortValue: (r) => r.expiresAt, cell: (r) => date(r.expiresAt) },
};

/** The promo list: sorts on several columns, shows or hides columns, red rows for full waivers. Rows are already filtered by the page's URL filters. */
export function PromoTable({ rows, promos, mayWrite, canMintWaiver, caption, empty }: { rows: InternPromoRow[]; promos: PromoCode[]; mayWrite: boolean; canMintWaiver: boolean; caption: string; empty: string }) {
  const byId = useMemo(() => new Map(promos.map((p) => [p.id, p])), [promos]);
  const columns = useMemo<SmartColumn<InternPromoRow>[]>(
    () => [
      ...PROMO_COLUMNS.map((c) => ({ key: c.key, header: c.header, numeric: c.numeric, fixed: c.key === "promo", ...COLUMN[c.key] })),
      ...(mayWrite
        ? [{ key: "actions", header: "Actions", fixed: true, className: "text-right", cell: (r: InternPromoRow) => (byId.get(r.id) ? <PromoRowActions promo={byId.get(r.id)!} canMintWaiver={canMintWaiver} /> : null) }]
        : []),
    ],
    [byId, mayWrite, canMintWaiver],
  );
  return (
    <SmartTable
      columns={columns}
      rows={rows}
      rowKey={(r) => r.id}
      caption={caption}
      storageKey="intern-promo"
      empty={empty}
      rowClassName={(r) => (r.fullWaiver ? "bg-danger-soft/50 shadow-[inset_3px_0_0_0_var(--color-danger)] hover:bg-danger-soft" : undefined)}
    />
  );
}
