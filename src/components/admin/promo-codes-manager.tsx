"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Check,
  Copy,
  Download,
  Edit2,
  Loader2,
  Plus,
  Receipt,
  Search,
  ShieldAlert,
  Tag,
  Trash2,
  X,
} from "lucide-react";

import { csrfFetch } from "@/lib/client-fetch";
import { formatDate, formatIstStamp, formatMoney } from "@/lib/format";
import type { PromoCode } from "@/lib/db/schema";
import { AdminEmpty } from "@/components/admin/panel";
import { buttonClass } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { useConfirm } from "@/components/app/use-confirm";
import { ADMIN_PILL_PRIMARY, ADMIN_PILL_SECONDARY, ADMIN_SURFACE } from "@/components/admin/surface";
import { FILTER_CONTROL, FILTER_SELECT, FilterBar, FilterField } from "@/components/admin/filter-controls";
import { COLLEGE_CODE_LOCKED, promoExpiryProblem, promoState, type PromoAppliesTo, type PromoState } from "@/lib/promo-rules";
import { FullWaiverDialog, type Audience as WaiverAudience } from "@/components/admin/full-waiver-dialog";
import { isFullWaiver } from "@/lib/full-waiver";
import { fullDiscountUsesWaiver } from "@/lib/admin/promo-edit-rules";
import { isoToIstInput, istInputToIso } from "@/lib/admin/promo-form-time";
import { filterPromosByAudience, paginate, sortPromos, type PromoAudienceFilter, type PromoSort, type Redemption } from "@/lib/admin/promo-redemptions";

const PAGE_SIZE = 10;
const SORT_LABELS: Record<PromoSort, string> = { newest: "Newest first", used: "Most used", code: "Code A to Z", ending: "Ending soonest" };

type RedemptionsView = { code: string; usedCount: number; totalDiscountInrMinor: number; redemptions: (Omit<Redemption, "redeemedAt"> & { redeemedAt: string | null })[] };

const inputClass =
  "mt-1.5 min-h-11 w-full rounded-apple-sm border border-ink-200 bg-surface px-3 text-base sm:text-sm text-ink-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring placeholder:text-text-subtle focus:border-brand-500";

/** The old tab's columns in the old order, with Audience (after Discount) and College added. */
const COLUMNS = ["Code", "Discount", "Audience", "College", "Used", "Min order", "Valid period", "Status", "Actions"] as const;
/** First and last cells line up with the panel's own padding (same rule as DataTable). */
const EDGE_PAD = "first:pl-[var(--admin-pad-panel)] last:pr-[var(--admin-pad-panel)]";

/** Who a code is for, as the list says it. */
function audienceLabel(appliesTo: string | null | undefined): string {
  return appliesTo === "intern" ? "Interns only" : appliesTo === "employer" ? "Companies only (hiring)" : appliesTo === "subscription" ? "Employer subscription only" : "Interns and companies";
}

/** The old tab's Discount cell: "10%" or "₹500"; a full waiver says so. */
function discountLabel(promo: PromoCode): string {
  if (isFullWaiver(promo)) return "100% (full waiver)";
  return promo.discountType === "percentage" ? `${promo.discountValue}%` : formatMoney(Number(promo.discountValue), "INR", { zeroLabel: false });
}

const STATE_LABEL: Record<PromoState, string> = { active: "Active", "used up": "Used up", expired: "Expired", off: "Disabled" };

export function PromoCodesManager({
  initialPromoCodes,
  canWrite,
  canMintWaiver = false,
  discountGiven = {},
  collegeNames = {},
}: {
  initialPromoCodes: PromoCode[];
  canWrite: boolean;
  /** Finance (transactions:write): may create full-waiver codes. */
  canMintWaiver?: boolean;
  /** Discount given per promo id, in INR paise. */
  discountGiven?: Record<string, number>;
  /** College name per college id, for the College column. */
  collegeNames?: Record<string, string>;
}) {
  const router = useRouter();
  const { ask, dialog: confirmDialog } = useConfirm();
  const [promos, setPromos] = useState<PromoCode[]>(initialPromoCodes);
  // router.refresh() hands down a new list; without this the rows kept the first render's copy.
  const [seenPromos, setSeenPromos] = useState(initialPromoCodes);
  if (seenPromos !== initialPromoCodes) {
    setSeenPromos(initialPromoCodes);
    setPromos(initialPromoCodes);
  }

  // Search & Filter state
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [typeFilter, setTypeFilter] = useState<"all" | "percentage" | "fixed" | "full_waiver">("all");
  const [audienceFilter, setAudienceFilter] = useState<PromoAudienceFilter>("all");
  const [waiverOpen, setWaiverOpen] = useState(false);
  // A 100% code picked in the New code form opens the waiver dialog with its audience; the key remounts it fresh each time.
  const [waiverSeed, setWaiverSeed] = useState<{ key: number; audience: WaiverAudience | "" }>({ key: 0, audience: "" });
  const [sort, setSort] = useState<PromoSort>("newest");
  const [page, setPage] = useState(1);

  // Redemptions dialog
  const [redeemFor, setRedeemFor] = useState<PromoCode | null>(null);
  const [redeemView, setRedeemView] = useState<RedemptionsView | null>(null);
  const [redeemError, setRedeemError] = useState("");

  // Modal Dialog state (Add / Edit)
  const [modalOpen, setModalOpen] = useState(false);
  const [editingPromo, setEditingPromo] = useState<PromoCode | null>(null);
  // A college code's discount, audience and cap are changed on the college screen only.
  const collegeLocked = Boolean(editingPromo?.collegeId);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  /** The dialog field (its id) the error is about, so it is marked invalid and focused. */
  const [errorField, setErrorField] = useState<string | null>(null);

  // Form state
  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const [discountType, setDiscountType] = useState<"percentage" | "fixed">("percentage");
  const [discountValue, setDiscountValue] = useState<number | string>(10);
  const [maxUsages, setMaxUsages] = useState<number | string>("");
  const [minOrderAmountRupees, setMinOrderAmountRupees] = useState<number | string>("");
  const [validFrom, setValidFrom] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [reusable, setReusable] = useState(false);
  const [appliesTo, setAppliesTo] = useState<PromoAppliesTo>("intern");

  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Copy feedback
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  // A refused toggle / delete, shown on the card it belongs to.
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);

  function openCreateModal() {
    setEditingPromo(null);
    setCode("");
    setDescription("");
    setDiscountType("percentage");
    setDiscountValue(10);
    setMaxUsages("");
    setMinOrderAmountRupees("");
    setValidFrom("");
    setValidUntil("");
    setIsActive(true);
    setReusable(false);
    setAppliesTo("intern");
    setErrorMsg("");
    setErrorField(null);
    setModalOpen(true);
  }

  async function openRedemptions(promo: PromoCode) {
    setRedeemFor(promo);
    setRedeemView(null);
    setRedeemError("");
    try {
      const res = await fetch(`/api/admin/promo-codes/${promo.id}/redemptions`, { cache: "no-store" });
      const data = (await res.json().catch(() => null)) as (RedemptionsView & { error?: string }) | null;
      if (!res.ok || !data) throw new Error(data?.error || `Could not load (HTTP ${res.status})`);
      setRedeemView(data);
    } catch (err: unknown) {
      setRedeemError(err instanceof Error ? err.message : "Could not load the redemptions.");
    }
  }

  function openEditModal(promo: PromoCode) {
    setEditingPromo(promo);
    setCode(promo.code);
    setDescription(promo.description || "");
    setDiscountType(promo.discountType === "fixed" ? "fixed" : "percentage");
    setDiscountValue(promo.discountType === "fixed" ? promo.discountValue / 100 : promo.discountValue);
    setMaxUsages(promo.maxUsages ?? "");
    setMinOrderAmountRupees(promo.minOrderAmountMinor ? promo.minOrderAmountMinor / 100 : "");
    // The date fields are IST, whatever zone the admin's browser is in.
    setValidFrom(isoToIstInput(promo.validFrom));
    setValidUntil(isoToIstInput(promo.validUntil));
    setIsActive(promo.isActive);
    setReusable(promo.reusable);
    setAppliesTo(promo.appliesTo === "intern" || promo.appliesTo === "employer" || promo.appliesTo === "subscription" ? promo.appliesTo : "both");
    setErrorMsg("");
    setErrorField(null);
    setModalOpen(true);
  }

  function invalid(message: string, field: string) {
    setErrorMsg(message);
    setErrorField(field);
    document.getElementById(field)?.focus();
  }

  /** aria-invalid and the link to the dialog's error text, for the field the error is about. */
  const bad = (id: string) => (errorField === id ? ({ "aria-invalid": true, "aria-describedby": "promo-error" } as const) : {});

  async function handleSavePromo(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg("");
    setErrorField(null);

    const trimmedCode = code.trim().toUpperCase();
    if (!trimmedCode) {
      invalid("Promo code is required.", "promo-code");
      return;
    }
    const valNum = Number(discountValue);
    // Fixed amounts are typed in rupees and stored in paise.
    const stored = discountType === "fixed" ? Math.round(valNum * 100) : valNum;
    if (isNaN(valNum) || valNum <= 0) {
      invalid("Please provide a valid discount value greater than 0.", "promo-value");
      return;
    }
    if (discountType === "percentage" && valNum > 100) {
      invalid("Percentage discount cannot exceed 100%.", "promo-value");
      return;
    }
    // A 100% code for anyone but interns is a full-waiver code (the one code that may make a payment free): hand it to that dialog.
    if (!editingPromo && fullDiscountUsesWaiver({ discountType, discountValue: valNum, appliesTo })) {
      if (!canMintWaiver) {
        invalid("A 100% code for this audience is a full-waiver code. Ask someone with finance access to create it.", "promo-value");
        return;
      }
      setModalOpen(false);
      setWaiverSeed((s) => ({ key: s.key + 1, audience: appliesTo }));
      setWaiverOpen(true);
      return;
    }
    if (discountType === "percentage" && valNum === 100 && appliesTo !== "intern") {
      invalid(
        appliesTo === "subscription"
          ? "A subscription code can't be 100%. To give a subscription away, create a full-waiver code for the subscription."
          : "Only an intern code can be 100%. Company codes can't cover the whole stipend.",
        "promo-value",
      );
      return;
    }
    if (validFrom && validUntil && (istInputToIso(validUntil) ?? "") < (istInputToIso(validFrom) ?? "")) {
      invalid("The end date must be on or after the start date.", "promo-until");
      return;
    }

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        code: trimmedCode,
        // null clears a field that was set before.
        description: description.trim() || null,
        discountType,
        discountValue: stored,
        maxUsages: maxUsages !== "" ? Number(maxUsages) : null,
        minOrderAmountMinor:
          minOrderAmountRupees !== "" ? Math.round(Number(minOrderAmountRupees) * 100) : null,
        validFrom: istInputToIso(validFrom),
        validUntil: istInputToIso(validUntil),
        isActive,
        reusable,
        appliesTo,
      };

      if (editingPromo) {
        // Update
        const res = await csrfFetch(`/api/admin/promo-codes/${editingPromo.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || "Failed to update promo code.");
        }

        setPromos((prev) =>
          prev.map((p) =>
            p.id === editingPromo.id
              ? {
                  ...p,
                  code: trimmedCode,
                  description: description.trim() || null,
                  discountType,
                  discountValue: stored,
                  maxUsages: maxUsages !== "" ? Number(maxUsages) : null,
                  minOrderAmountMinor:
                    minOrderAmountRupees !== "" ? Math.round(Number(minOrderAmountRupees) * 100) : null,
                  validFrom: istInputToIso(validFrom) ? new Date(istInputToIso(validFrom)!) : null,
                  validUntil: istInputToIso(validUntil) ? new Date(istInputToIso(validUntil)!) : null,
                  isActive,
                  reusable,
                  appliesTo,
                  updatedAt: new Date(),
                }
              : p
          )
        );
      } else {
        // Create
        const res = await csrfFetch("/api/admin/promo-codes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || "Failed to create promo code.");
        }

        const data = await res.json();
        if (data.promo) {
          setPromos((prev) => [data.promo, ...prev]);
        }
      }

      setModalOpen(false);
      router.refresh();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "An error occurred.");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(promo: PromoCode) {
    const nextActive = !promo.isActive;
    setRowError(null);
    // Optimistic update
    setPromos((prev) =>
      prev.map((p) => (p.id === promo.id ? { ...p, isActive: nextActive } : p))
    );

    try {
      const res = await csrfFetch(`/api/admin/promo-codes/${promo.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: nextActive }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setPromos((prev) =>
          prev.map((p) => (p.id === promo.id ? { ...p, isActive: promo.isActive } : p))
        );
        setRowError({ id: promo.id, message: data?.error || `Not saved (HTTP ${res.status})` });
      } else {
        router.refresh();
      }
    } catch {
      setPromos((prev) =>
        prev.map((p) => (p.id === promo.id ? { ...p, isActive: promo.isActive } : p))
      );
      setRowError({ id: promo.id, message: "Not saved: the network request failed." });
    }
  }

  async function handleDelete(promo: PromoCode) {
    const ok = await ask({
      title: `Delete ${promo.code}?`,
      body: "This removes the code permanently. A code that has been used can't be deleted: turn it off instead.",
      confirmLabel: "Delete",
    });
    if (!ok) return;
    setDeletingId(promo.id);
    setRowError(null);
    try {
      const res = await csrfFetch(`/api/admin/promo-codes/${promo.id}`, { method: "DELETE" });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to delete promo code.");
      }
      setPromos((prev) => prev.filter((p) => p.id !== promo.id));
      router.refresh();
    } catch (err: unknown) {
      setRowError({ id: promo.id, message: err instanceof Error ? err.message : "Failed to delete" });
    } finally {
      setDeletingId(null);
    }
  }

  async function copyToClipboard(promo: PromoCode) {
    setRowError(null);
    try {
      await navigator.clipboard.writeText(promo.code);
    } catch {
      setRowError({ id: promo.id, message: "Couldn't copy. Select the code and copy it by hand." });
      return;
    }
    setCopiedCode(promo.code);
    setTimeout(() => setCopiedCode(null), 2000);
  }

  // Warn before saving: a code that ends in the past is refused by the server too. An unchanged date on an edit is allowed.
  const untilIso = istInputToIso(validUntil);
  const pastUntil = untilIso ? promoExpiryProblem(new Date(untilIso), editingPromo?.validUntil ? new Date(editingPromo.validUntil) : null) : null;

  // Filtered rows
  const filteredAll = promos.filter((promo) => {
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      promo.code.toLowerCase().includes(q) ||
      (promo.description || "").toLowerCase().includes(q);

    const matchesStatus =
      statusFilter === "all" ||
      (statusFilter === "active" && promoState(promo) === "active") ||
      (statusFilter === "inactive" && promoState(promo) !== "active");

    const matchesType =
      typeFilter === "all" || promo.discountType === typeFilter;

    return matchesSearch && matchesStatus && matchesType;
  });
  const paged = paginate(sortPromos(filterPromosByAudience(filteredAll, audienceFilter), sort), page, PAGE_SIZE);
  const filteredPromos = paged.items;

  return (
    <div className="apple-admin space-y-4">
      {/* Toolbar */}
      <div className={cn(ADMIN_SURFACE, "p-[var(--admin-pad-panel)]")}>
        <FilterBar name="promo-codes">
          <FilterField label="Search" htmlFor="promo-search" className="w-full min-w-[12rem] flex-1 sm:w-auto sm:max-w-sm">
            <div className="relative">
              <Search
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-text-subtle"
              />
              <input
                id="promo-search"
                type="search"
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                placeholder="Search code or description…"
                className={cn(FILTER_CONTROL, "w-full pr-11 pl-10 [&::-webkit-search-cancel-button]:hidden")}
              />
              {search ? (
                <button
                  type="button"
                  onClick={() => { setSearch(""); setPage(1); }}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-0 flex min-h-11 min-w-11 -translate-y-1/2 items-center justify-center rounded-full text-text-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <X className="size-4" />
                </button>
              ) : null}
            </div>
          </FilterField>

          <FilterField label="Status" htmlFor="promo-status" className="max-sm:w-full">
            <select
              id="promo-status"
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value as "all" | "active" | "inactive"); setPage(1); }}
              className={FILTER_SELECT}
            >
              <option value="all">All statuses</option>
              <option value="active">Active only</option>
              <option value="inactive">Inactive only</option>
            </select>
          </FilterField>
          <FilterField label="Discount type" htmlFor="promo-filter-type" className="max-sm:w-full">
            <select
              id="promo-filter-type"
              value={typeFilter}
              onChange={(e) => { setTypeFilter(e.target.value as "all" | "percentage" | "fixed" | "full_waiver"); setPage(1); }}
              className={FILTER_SELECT}
            >
              <option value="all">All types</option>
              <option value="percentage">Percentage</option>
              <option value="fixed">Fixed amount</option>
              <option value="full_waiver">Full waiver</option>
            </select>
          </FilterField>
          <FilterField label="Audience" htmlFor="promo-audience" className="max-sm:w-full">
            <select
              id="promo-audience"
              value={audienceFilter}
              onChange={(e) => { setAudienceFilter(e.target.value as PromoAudienceFilter); setPage(1); }}
              className={FILTER_SELECT}
            >
              <option value="all">All audiences</option>
              <option value="college">College</option>
              <option value="intern">Interns only</option>
              <option value="employer">Companies only</option>
              <option value="both">Interns and companies</option>
              <option value="subscription">Employer subscription</option>
            </select>
          </FilterField>
          <FilterField label="Sort by" htmlFor="promo-sort" className="max-sm:w-full">
            <select
              id="promo-sort"
              value={sort}
              onChange={(e) => { setSort(e.target.value as PromoSort); setPage(1); }}
              className={FILTER_SELECT}
            >
              {(Object.keys(SORT_LABELS) as PromoSort[]).map((k) => <option key={k} value={k}>{SORT_LABELS[k]}</option>)}
            </select>
          </FilterField>

          {canWrite && canMintWaiver ? (
            <FilterField>
              <button
                type="button"
                onClick={() => setWaiverOpen(true)}
                className={buttonClass({ variant: "outline", size: "md", className: cn(ADMIN_PILL_SECONDARY, "h-10 touch:min-h-11") })}
              >
                <ShieldAlert className="size-4" aria-hidden />
                New full-waiver code
              </button>
            </FilterField>
          ) : null}
          {canWrite ? (
            <FilterField>
              <button
                type="button"
                onClick={openCreateModal}
                className={buttonClass({ variant: "primary", size: "md", className: cn(ADMIN_PILL_PRIMARY, "h-10 touch:min-h-11") })}
              >
                <Plus className="size-4" />
                New code
              </button>
            </FilterField>
          ) : null}
        </FilterBar>
      </div>

      {/* The old tab's table: Code, Discount, Used, Min order, Valid period, Status, Actions. Audience and College are the new columns. */}
      {filteredPromos.length === 0 ? (
        <div className={ADMIN_SURFACE}>
          <AdminEmpty
            title="No promo codes found"
            body={
              search || statusFilter !== "all" || typeFilter !== "all" || audienceFilter !== "all"
                ? "Nothing matches these filters. Clear them to see everything."
                : "Create discount vouchers to incentivize hires."
            }
            action={undefined}
            icon={Tag}
          />
        </div>
      ) : (
        <div className={cn(ADMIN_SURFACE, "apple-admin min-w-0 overflow-hidden [&_[data-slot=table-row]]:border-[color:var(--admin-rule)] [&_tbody_[data-slot=table-row]:hover]:bg-[color:var(--admin-panel-2)]")}>
          <div data-stack>
            <Table className="lg:min-w-[64rem]">
              <caption className="sr-only">Promo codes</caption>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  {COLUMNS.map((c) => (
                    <TableHead key={c} scope="col" className={cn("h-11 bg-transparent px-3 py-2.5 text-[0.8125rem] font-medium text-text-subtle", EDGE_PAD, c === "Actions" && cn("text-right", "lg:sticky lg:right-0 lg:z-[1] lg:bg-[color:var(--admin-panel)] lg:shadow-[inset_1px_0_0_var(--admin-rule)]"))}>
                      {c}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredPromos.map((promo) => {
                  const max = promo.maxUsages;
                  const isCopied = copiedCode === promo.code;
                  const state = promoState(promo);
                  const waiver = isFullWaiver(promo);
                  const collegeName = promo.collegeId ? collegeNames[promo.collegeId] : null;
                  const cell = cn("px-3 py-3 align-top text-sm text-foreground", EDGE_PAD);
                  return (
                    <TableRow key={promo.id} className="group/row">
                      <TableCell data-title="" className={cell}>
                        <div className="min-w-0">
                        <p className="flex items-center gap-1">
                          <span className={cn("truncate whitespace-nowrap font-semibold tracking-[0.04em]", promo.isActive ? "text-foreground" : "text-text-subtle")}>{promo.code}</span>
                          <button
                            type="button"
                            onClick={() => void copyToClipboard(promo)}
                            title="Copy code"
                            aria-label={`Copy code ${promo.code}`}
                            className={buttonClass({ variant: "ghost", size: "iconSm", className: "text-text-subtle" })}
                          >
                            {isCopied ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
                          </button>
                        </p>
                        {promo.description ? <p className="text-[0.8125rem] text-ink-600">{promo.description}</p> : null}
                        {waiver ? (
                          <p className="mt-1">
                            <span className="inline-flex items-center gap-1 rounded-full bg-danger-soft px-2 py-0.5 text-[0.6875rem] font-bold tracking-wide text-danger">
                              <ShieldAlert className="size-3" aria-hidden />
                              FULL WAIVER
                            </span>
                          </p>
                        ) : null}
                        {rowError?.id === promo.id ? (
                          <p role="alert" className="mt-1 text-[0.8125rem] font-medium text-danger">{rowError.message}</p>
                        ) : null}
                        </div>
                      </TableCell>
                      <TableCell data-label="Discount" className={cn(cell, "nums font-semibold")}>{discountLabel(promo)}</TableCell>
                      <TableCell data-label="Audience" className={cell}>{audienceLabel(promo.appliesTo)}</TableCell>
                      <TableCell data-label="College" {...(promo.collegeId ? {} : { "data-empty": "" })} className={cell}>
                        {promo.collegeId ? (
                          <Link href={`/admin/colleges/${promo.collegeId}`} className="rounded-sm font-medium hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                            {collegeName ?? "College"}
                          </Link>
                        ) : (
                          "-"
                        )}
                      </TableCell>
                      <TableCell data-label="Used" className={cell}>
                        <p className="nums whitespace-nowrap">{promo.usedCount.toLocaleString("en-IN")}{max ? ` / ${max.toLocaleString("en-IN")}` : " (unlimited)"}</p>
                        <p className="mt-1 flex flex-wrap items-center justify-end gap-x-2 text-[0.8125rem] text-ink-600 lg:justify-start">
                          {discountGiven[promo.id] ? <span className="nums">{formatMoney(discountGiven[promo.id], "INR", { zeroLabel: false })} given</span> : null}
                          <button
                            type="button"
                            onClick={() => void openRedemptions(promo)}
                            className="inline-flex items-center gap-1 rounded-full font-medium text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring touch:min-h-11"
                          >
                            <Receipt className="size-3.5" aria-hidden />
                            Redemptions
                          </button>
                        </p>
                      </TableCell>
                      <TableCell data-label="Min order" className={cn(cell, "nums")}>
                        {promo.minOrderAmountMinor ? formatMoney(promo.minOrderAmountMinor, "INR", { zeroLabel: false }) : "-"}
                      </TableCell>
                      <TableCell data-label="Valid period" className={cn(cell, "nums text-[0.8125rem]")}>
                        {promo.validFrom ? formatDate(new Date(promo.validFrom).toISOString()) : "No start"} - {promo.validUntil ? formatDate(new Date(promo.validUntil).toISOString()) : "No expiry"}
                      </TableCell>
                      <TableCell data-label="Status" className={cell}>
                        <span className="flex items-center gap-2">
                          <Switch
                            checked={state === "active"}
                            disabled={!canWrite || state === "used up" || state === "expired"}
                            onCheckedChange={() => handleToggleActive(promo)}
                            aria-label={`${promo.code} active`}
                          />
                          <span className={cn("text-[0.8125rem] font-medium", state === "used up" || state === "expired" ? "text-danger" : state === "active" ? "text-foreground" : "text-text-subtle")}>
                            {STATE_LABEL[state]}
                          </span>
                        </span>
                      </TableCell>
                      <TableCell className={cn(cell, "lg:text-right", "lg:sticky lg:right-0 lg:z-[1] lg:bg-[color:var(--admin-panel)] lg:shadow-[inset_1px_0_0_var(--admin-rule)]", "lg:group-hover/row:bg-[color:var(--admin-panel-2)]")}>
                        {canWrite ? (
                          <span className="inline-flex items-center justify-end gap-1">
                            {waiver ? null : (
                              <button
                                type="button"
                                onClick={() => openEditModal(promo)}
                                title="Edit code"
                                aria-label={`Edit ${promo.code}`}
                                className={buttonClass({ variant: "ghost", size: "iconSm", className: "text-ink-600" })}
                              >
                                <Edit2 className="size-4" />
                              </button>
                            )}
                            {promo.collegeId ? null : (
                              <button
                                type="button"
                                disabled={deletingId === promo.id}
                                onClick={() => void handleDelete(promo)}
                                title="Delete code"
                                aria-label={`Delete ${promo.code}`}
                                className={buttonClass({ variant: "ghost", size: "iconSm", className: "text-ink-600 hover:bg-danger-soft hover:text-danger" })}
                              >
                                <Trash2 className="size-4" />
                              </button>
                            )}
                          </span>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      {paged.total > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-ink-700">
          <p className="nums" aria-live="polite">Showing {paged.from} to {paged.to} of {paged.total}</p>
          {paged.pages > 1 ? (
            <div className="flex items-center gap-2">
              <button type="button" disabled={paged.page <= 1} onClick={() => setPage(paged.page - 1)} className={buttonClass({ variant: "ghost", size: "md" })}>Previous</button>
              <span className="nums">Page {paged.page} of {paged.pages}</span>
              <button type="button" disabled={paged.page >= paged.pages} onClick={() => setPage(paged.page + 1)} className={buttonClass({ variant: "ghost", size: "md" })}>Next</button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Redemptions */}
      <Dialog open={redeemFor !== null} onOpenChange={(o) => { if (!o) setRedeemFor(null); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl [&>*]:min-w-0 grid-cols-[minmax(0,1fr)]">
          <DialogHeader>
            <DialogTitle>{redeemFor?.code} redemptions</DialogTitle>
            <DialogDescription>Every use of this code: who, the order and the discount given.</DialogDescription>
          </DialogHeader>
          {redeemError ? (
            <p role="alert" className="text-sm font-medium text-danger">{redeemError}</p>
          ) : !redeemView ? (
            <p className="flex items-center gap-2 text-sm text-ink-600"><Loader2 className="size-4 animate-spin" /> Loading</p>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="nums text-sm text-ink-800">
                  <span className="font-semibold">{redeemView.usedCount.toLocaleString("en-IN")}</span> used ·{" "}
                  <span className="font-semibold">{formatMoney(redeemView.totalDiscountInrMinor, "INR", { zeroLabel: false })}</span> discount given
                </p>
                <a
                  href={`/api/admin/promo-codes/${redeemFor?.id}/redemptions?format=csv`}
                  download
                  className={buttonClass({ variant: "ghost", size: "md" })}
                >
                  <Download className="size-4" />
                  Download CSV
                </a>
              </div>
              {redeemView.redemptions.length === 0 ? (
                <p className="rounded-apple-sm bg-ink-50 px-3 py-6 text-center text-sm text-ink-600">No one has used this code yet.</p>
              ) : (
                <div className="max-h-[50dvh] overflow-auto rounded-apple-sm border border-[color:var(--admin-rule)]">
                  <table className="w-full min-w-[34rem] text-left text-sm">
                    <thead className="sticky top-0 bg-background text-[0.8125rem] text-text-subtle">
                      <tr><th className="px-3 py-2 font-medium">Who</th><th className="px-3 py-2 font-medium">Order</th><th className="px-3 py-2 text-right font-medium">Discount</th><th className="px-3 py-2 font-medium">When</th></tr>
                    </thead>
                    <tbody className="divide-y divide-[color:var(--admin-rule)]">
                      {redeemView.redemptions.map((r, i) => (
                        <tr key={`${r.orderId}-${i}`}>
                          <td className="px-3 py-2"><span className="block font-medium text-ink-900">{r.who ?? "Unknown"}</span><span className="block text-xs text-ink-600">{r.kind === "employer" ? "Company" : "Intern"}{r.email ? ` · ${r.email}` : ""}</span></td>
                          <td className="px-3 py-2 font-mono text-xs text-ink-700">{r.orderId ?? "-"}</td>
                          <td className="nums px-3 py-2 text-right">{formatMoney(r.discountMinor, r.currency, { zeroLabel: false })}</td>
                          <td className="nums px-3 py-2 whitespace-nowrap text-ink-700">{formatIstStamp(r.redeemedAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <FullWaiverDialog
        key={waiverSeed.key}
        initialAudience={waiverSeed.audience}
        open={waiverOpen}
        onOpenChange={setWaiverOpen}
        onCreated={(promo) => {
          setPromos((prev) => [promo, ...prev]);
          router.refresh();
        }}
      />

      {/* Add / Edit Dialog */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="apple-admin max-w-md sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg font-semibold tracking-[-0.02em]">
              <Tag className="size-5 text-brand-600" />
              {editingPromo ? "Edit code" : "New code"}
            </DialogTitle>
            <DialogDescription className="text-sm">
              {editingPromo
                ? "Update terms, limits or discount."
                : "A voucher employers or interns apply at checkout."}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSavePromo} className="space-y-4 pt-2">
            {collegeLocked && (
              <p className="rounded-apple-sm bg-ink-50 px-3 py-2 text-sm text-ink-700" role="note">
                {COLLEGE_CODE_LOCKED}
              </p>
            )}
            {errorMsg && (
              <div id="promo-error" role="alert" className="rounded-apple-sm bg-danger-soft p-3 text-sm font-medium text-danger">
                {errorMsg}
              </div>
            )}

            <div>
              <label htmlFor="promo-code" className="block text-sm font-semibold text-ink-800">
                Code
              </label>
              <input
                id="promo-code"
                {...bad("promo-code")}
                type="text"
                required
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="WELCOME20"
                className={`${inputClass} uppercase tracking-[0.08em]`}
              />
            </div>

            <div>
              <label htmlFor="promo-desc" className="block text-sm font-semibold text-ink-800">
                Description <span className="font-normal text-ink-600">(optional)</span>
              </label>
              <input
                id="promo-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Early adopter discount"
                className={inputClass}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="promo-type" className="block text-sm font-semibold text-ink-800">
                  Type
                </label>
                <select
                  id="promo-type"
                  value={discountType}
                  disabled={collegeLocked}
                  onChange={(e) => setDiscountType(e.target.value as "percentage" | "fixed")}
                  className={inputClass}
                >
                  <option value="percentage">Percentage</option>
                  <option value="fixed">Fixed ₹</option>
                </select>
              </div>
              <div>
                <label htmlFor="promo-value" className="block text-sm font-semibold text-ink-800">
                  {discountType === "percentage" ? "Percent" : "Rupees"}
                </label>
                <input
                  id="promo-value"
                {...bad("promo-value")}
                  type="number"
                  min="1"
                  max={discountType === "percentage" ? "100" : undefined}
                  required
                  value={discountValue}
                  disabled={collegeLocked}
                  onChange={(e) => setDiscountValue(e.target.value)}
                  className={`${inputClass} tabular-nums`}
                />
              </div>
            </div>
            {!editingPromo && fullDiscountUsesWaiver({ discountType, discountValue: Number(discountValue), appliesTo }) ? (
              <p className="text-xs text-ink-600">100% for this audience is a full-waiver code: the whole payment is free, no card. Next step sets its uses and expiry.</p>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="promo-max" className="block text-sm font-semibold text-ink-800">
                  Max uses <span className="font-normal text-ink-600">(blank ∞)</span>
                </label>
                <input
                  id="promo-max"
                  type="number"
                  min="1"
                  value={maxUsages}
                  disabled={collegeLocked}
                  onChange={(e) => setMaxUsages(e.target.value)}
                  placeholder="50"
                  aria-describedby="promo-max-help"
                  className={`${inputClass} tabular-nums`}
                />
                <p id="promo-max-help" className="mt-1 text-xs text-ink-600">{reusable ? "An account can use this code again. This is the total across all uses." : "Each account can use a code once. This is the total across all accounts."}</p>
              </div>
              <div>
                <label htmlFor="promo-min" className="block text-sm font-semibold text-ink-800">
                  Min order ₹ <span className="font-normal text-ink-600">(optional)</span>
                </label>
                <input
                  id="promo-min"
                  type="number"
                  min="0"
                  step="0.01"
                  value={minOrderAmountRupees}
                  onChange={(e) => setMinOrderAmountRupees(e.target.value)}
                  placeholder="2499"
                  className={`${inputClass} tabular-nums`}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="promo-from" className="block text-sm font-semibold text-ink-800">
                  From, IST <span className="font-normal text-ink-600">(optional)</span>
                </label>
                <input
                  id="promo-from"
                  type="datetime-local"
                  value={validFrom}
                  onChange={(e) => setValidFrom(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="promo-until" className="block text-sm font-semibold text-ink-800">
                  Until, IST <span className="font-normal text-ink-600">(optional)</span>
                </label>
                <input
                  id="promo-until"
                {...bad("promo-until")}
                  type="datetime-local"
                  value={validUntil}
                  onChange={(e) => setValidUntil(e.target.value)}
                  aria-describedby="promo-until-help"
                  className={inputClass}
                />
                <p id="promo-until-help" className="mt-1 text-xs text-ink-600">Ends at this time, IST.</p>
                {pastUntil ? <p role="alert" className="mt-1 text-xs font-semibold text-danger">{pastUntil}</p> : null}
              </div>
            </div>

            <div className="flex items-center justify-between rounded-apple-sm bg-ink-50 px-3 py-2">
              <span className="text-sm font-medium text-ink-800">
                Active{isActive ? "" : " · disabled"}
              </span>
              <Switch
                checked={isActive}
                onCheckedChange={setIsActive}
                aria-label="Active status"
              />
            </div>

            <div>
              <label htmlFor="promo-applies" className="block text-sm font-semibold text-ink-800">
                Who can use it
              </label>
              <select
                id="promo-applies"
                value={appliesTo}
                disabled={collegeLocked}
                onChange={(e) => setAppliesTo(e.target.value as PromoAppliesTo)}
                aria-describedby="promo-applies-help"
                className={inputClass}
              >
                <option value="both">Interns and companies</option>
                <option value="intern">Interns only (activation fee)</option>
                <option value="employer">Companies only (hiring checkout)</option>
                <option value="subscription">Employer subscription (Findtern Pro)</option>
              </select>
              <p id="promo-applies-help" className="mt-1 text-xs text-ink-600">
                {appliesTo === "subscription"
                  ? "Takes money off the Findtern Pro subscription only. It does not work on hires or intern activation, and hiring codes do not work on the subscription."
                  : "Hiring and activation codes never apply to the Findtern Pro subscription. Choose Employer subscription for a code that does."}
              </p>
            </div>

<div className="flex items-center justify-between gap-3 rounded-apple-sm bg-ink-50 px-3 py-2">
              <span>
                <span id="promo-reusable-label" className="block text-sm font-medium text-ink-800">Same account can use it again</span>
                <span className="block text-xs text-ink-600">For testing. Max uses still caps the total.</span>
              </span>
              <Switch checked={reusable} onCheckedChange={setReusable} disabled={collegeLocked} aria-labelledby="promo-reusable-label" />
            </div>

            <DialogFooter className="sticky bottom-0 -mb-6 bg-background pt-2 pb-6">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className={buttonClass({ variant: "ghost", size: "md" })}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className={buttonClass({ variant: "primary", size: "md" })}
              >
                {saving && <Loader2 className="size-4 animate-spin" />}
                {editingPromo ? "Save changes" : "Create code"}
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {confirmDialog}
    </div>
  );
}
