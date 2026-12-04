"use client";

import { useId, useMemo, useState } from "react";
import { Loader2, Search, X } from "lucide-react";

import { DateInput } from "@/components/admin/date-input";
import { inputClass } from "@/components/admin/promo-form-dialog";
import { useProgressRouter } from "@/components/layout/navigation-progress";
import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PROMO_PRODUCT_LABEL, PROMO_PRODUCTS, type PromoRow } from "@/lib/admin/finance/employer-promo";
import { emptyPromoForm, filterEmployers, formFromRow, nextDay, toPromoInput, validatePromoForm, type PromoErrors, type PromoField, type PromoFormValues } from "@/lib/admin/finance/employer-promo-form";
import { csrfFetch } from "@/lib/client-fetch";
import { cn } from "@/lib/utils";

export type EmployerChoice = { id: string; name: string };

const LABEL = "block text-sm font-semibold text-ink-800";
const HELP = "mt-1 text-xs text-text-subtle";
const ERR = "mt-1 text-xs font-medium text-danger";
const ORDER: PromoField[] = ["code", "product", "discount", "maxUses", "expiresOn", "employers"];

/** Create new promo (sketch B) and, with `editing`, Edit promo: the same pop-up, the same fields. The server decides; these checks only save a trip. */
export function EmployerPromoDialog({ open, onOpenChange, editing, employers, today }: { open: boolean; onOpenChange: (open: boolean) => void; editing: PromoRow | null; employers: EmployerChoice[]; today: string }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="apple-admin max-w-md sm:max-w-lg" aria-describedby={undefined}>
        <PromoForm editing={editing} employers={employers} today={today} close={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function PromoForm({ editing, employers, today, close }: { editing: PromoRow | null; employers: EmployerChoice[]; today: string; close: () => void }) {
  const uid = useId();
  const id = (f: string) => `${uid}-${f}`;
  const router = useProgressRouter();
  const [v, setV] = useState<PromoFormValues>(() => (editing ? formFromRow(editing) : emptyPromoForm()));
  const keepDate = useMemo(() => (editing ? formFromRow(editing).expiresOn : null), [editing]);
  const [errors, setErrors] = useState<PromoErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  const set = <K extends keyof PromoFormValues>(k: K, val: PromoFormValues[K]) => setV((x) => ({ ...x, [k]: val }));

  // Names for the chips: the picker's list first, then the code's own saved employers (a company the list no longer holds).
  const names = useMemo(() => new Map([...(editing?.employers ?? []), ...employers].map((e) => [e.id, e.name])), [editing, employers]);
  const { shown, total } = useMemo(() => filterEmployers(employers, query), [employers, query]);
  const picked = new Set(v.employerIds);
  const minDate = keepDate && keepDate < nextDay(today) ? keepDate : nextDay(today);

  const bad = (f: PromoField) => (errors[f] ? ({ "aria-invalid": true, "aria-describedby": id(`${f}-err`) } as const) : {});
  const fieldError = (f: PromoField) => (errors[f] ? <p id={id(`${f}-err`)} className={ERR}>{errors[f]}</p> : null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setServerError(null);
    const found = validatePromoForm(v, today, keepDate);
    setErrors(found);
    const first = ORDER.find((f) => found[f]);
    if (first) {
      document.getElementById(id(first))?.focus();
      return;
    }
    setSaving(true);
    try {
      const res = await csrfFetch(editing ? `/api/admin/finance/employers/promo/${encodeURIComponent(editing.id)}` : "/api/admin/finance/employers/promo", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(toPromoInput(v)),
      });
      if (!res.ok) {
        const out = (await res.json().catch(() => null)) as { error?: string } | null;
        setServerError(res.status === 403 ? "You need permission to change transactions." : (out?.error ?? "Could not save the code. Try again."));
        return;
      }
      close();
      router.refresh();
    } catch {
      setServerError("Couldn't reach the server. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const toggle = (empId: string, on: boolean) => set("employerIds", on ? [...v.employerIds, empId] : v.employerIds.filter((x) => x !== empId));

  return (
    <>
      <DialogHeader>
        <DialogTitle className="text-lg font-semibold tracking-[-0.02em]">{editing ? "Edit promo" : "Create new promo"}</DialogTitle>
        <DialogDescription className="text-sm">{editing ? `Change ${editing.code}. Uses so far stay as they are.` : "One code, for one product."}</DialogDescription>
      </DialogHeader>
      <form onSubmit={save} noValidate className="space-y-4 pt-2">
        {serverError ? (
          <div role="alert" className="rounded-apple-sm bg-danger-soft p-3 text-sm font-medium text-danger">
            {serverError}
          </div>
        ) : null}

        <div>
          <label htmlFor={id("code")} className={LABEL}>Code name</label>
          <input
            id={id("code")}
            {...bad("code")}
            type="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={v.code}
            onChange={(e) => set("code", e.target.value)}
            onBlur={(e) => set("code", e.target.value.trim().toUpperCase())}
            placeholder="HIRE10"
            className={`${inputClass} uppercase tracking-[0.08em]`}
          />
          {fieldError("code")}
        </div>

        <div>
          <label htmlFor={id("description")} className={LABEL}>Description</label>
          <input id={id("description")} type="text" value={v.description} onChange={(e) => set("description", e.target.value)} maxLength={140} placeholder="10% off the hiring fee for pilot companies" className={inputClass} />
        </div>

        <div>
          <label htmlFor={id("product")} className={LABEL}>Type</label>
          <select id={id("product")} {...bad("product")} aria-describedby={errors.product ? id("product-err") : id("product-help")} value={v.product} onChange={(e) => set("product", e.target.value as PromoFormValues["product"])} className={inputClass}>
            <option value="">Choose a type</option>
            {PROMO_PRODUCTS.map((p) => (
              <option key={p} value={p}>{PROMO_PRODUCT_LABEL[p]}</option>
            ))}
          </select>
          {errors.product ? fieldError("product") : <p id={id("product-help")} className={HELP}>Who can use it</p>}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={id("discount")} className={LABEL}>Discount</label>
            <div className="relative">
              <input id={id("discount")} {...bad("discount")} type="number" inputMode="numeric" min={1} max={100} step={1} value={v.discount} onChange={(e) => set("discount", e.target.value)} placeholder="10" className={`${inputClass} nums pr-9 tabular-nums`} />
              <span aria-hidden className="pointer-events-none absolute top-1.5 right-3 flex min-h-11 items-center text-sm text-text-subtle">%</span>
            </div>
            {fieldError("discount")}
          </div>
          <div>
            <label htmlFor={id("maxUses")} className={LABEL}>Max use</label>
            <input id={id("maxUses")} {...bad("maxUses")} type="number" inputMode="numeric" min={1} step={1} value={v.maxUses} onChange={(e) => set("maxUses", e.target.value)} placeholder="50" className={`${inputClass} nums tabular-nums`} />
            {fieldError("maxUses")}
          </div>
        </div>

        <div>
          <label htmlFor={id("expiresOn")} className={LABEL}>Expiry date</label>
          <DateInput id={id("expiresOn")} {...bad("expiresOn")} min={minDate} value={v.expiresOn} onChange={(e) => set("expiresOn", e.target.value)} className={inputClass} />
          {errors.expiresOn ? fieldError("expiresOn") : <p className={HELP}>Works up to the end of this day (IST).</p>}
        </div>

        <fieldset className="space-y-2">
          <legend className={LABEL}>Who can use it</legend>
          {(
            [
              ["all", "All employers"],
              ["picked", "Only these employers"],
            ] as const
          ).map(([val, label]) => (
            <label key={val} className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm text-ink-900 max-lg:min-h-11">
              <input type="radio" name={id("audience")} value={val} checked={v.audience === val} onChange={() => set("audience", val)} className="size-4 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" />
              {label}
            </label>
          ))}

          {v.audience === "picked" ? (
            <div className="space-y-2 rounded-apple-sm border border-ink-200 p-3">
              <div className="relative">
                <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-subtle" />
                <input
                  id={id("employers")}
                  {...bad("employers")}
                  type="search"
                  autoComplete="off"
                  aria-label="Search employers"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search employers"
                  className="min-h-10 w-full rounded-apple-sm border border-ink-200 bg-surface pr-3 pl-9 text-base text-ink-900 placeholder:text-text-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:text-sm"
                />
              </div>
              {v.employerIds.length ? (
                <ul aria-label="Picked employers" className="flex flex-wrap gap-1.5">
                  {v.employerIds.map((eid) => (
                    <li key={eid} className="inline-flex max-w-full items-center gap-1 rounded-full bg-[color:var(--admin-panel-2)] py-0.5 pr-0.5 pl-2.5 text-xs text-foreground">
                      <span className="truncate">{names.get(eid) ?? "Unknown employer"}</span>
                      <button type="button" onClick={() => toggle(eid, false)} aria-label={`Remove ${names.get(eid) ?? "employer"}`} className="grid size-6 shrink-0 place-items-center rounded-full text-text-subtle hover:bg-[color:var(--admin-panel)] hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring max-lg:size-8">
                        <X aria-hidden className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              <ul aria-label="Employers" className="max-h-44 overflow-y-auto overscroll-contain rounded-apple-sm border border-ink-200">
                {shown.map((emp) => (
                  <li key={emp.id} className="border-b border-ink-100 last:border-b-0">
                    <label className="flex min-h-9 cursor-pointer items-center gap-2.5 px-3 text-sm text-ink-900 hover:bg-[color:var(--admin-panel-2)] max-lg:min-h-11">
                      <input type="checkbox" checked={picked.has(emp.id)} onChange={(e) => toggle(emp.id, e.target.checked)} className="size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" />
                      <span className="truncate">{emp.name}</span>
                    </label>
                  </li>
                ))}
                {shown.length === 0 ? <li className="px-3 py-3 text-sm text-text-subtle">{employers.length === 0 ? "No employers yet." : "No employer matches."}</li> : null}
              </ul>
              <p className={cn(HELP, "mt-0", "nums")} aria-live="polite">
                {v.employerIds.length} picked{total > shown.length ? ` · showing ${shown.length} of ${total}, type to narrow` : ""}
              </p>
              {fieldError("employers")}
            </div>
          ) : null}
        </fieldset>

        <DialogFooter className="sticky bottom-0 -mb-6 bg-background pt-2 pb-6">
          <button type="button" onClick={close} className={buttonClass({ variant: "ghost", size: "md" })}>Cancel</button>
          <button type="submit" disabled={saving} className={buttonClass({ variant: "primary", size: "md" })}>
            {saving ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
            {editing ? "Save changes" : "Create code"}
          </button>
        </DialogFooter>
      </form>
    </>
  );
}
