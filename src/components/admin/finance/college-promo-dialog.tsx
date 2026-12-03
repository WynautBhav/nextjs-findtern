"use client";

import { useState } from "react";
import { Loader2, Tag } from "lucide-react";

import { inputClass } from "@/components/admin/promo-form-dialog";
import { useProgressRouter } from "@/components/layout/navigation-progress";
import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { csrfFetch } from "@/lib/client-fetch";

export type CollegeChoice = { id: string; name: string; city: string | null; code: string | null };

const LABEL = "block text-sm font-semibold text-ink-800";

/** Create promo code for a college: one code per college, so a college that has one is shown disabled with its current code. */
export function CollegePromoDialog({ open, onOpenChange, colleges }: { open: boolean; onOpenChange: (open: boolean) => void; colleges: CollegeChoice[] }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="apple-admin max-w-md sm:max-w-lg">
        <CollegeForm colleges={colleges} close={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function CollegeForm({ colleges, close }: { colleges: CollegeChoice[]; close: () => void }) {
  const router = useProgressRouter();
  const [collegeId, setCollegeId] = useState("");
  const [code, setCode] = useState("");
  const [discountType, setDiscountType] = useState<"percentage" | "fixed">("percentage");
  const [discountValue, setDiscountValue] = useState<number | string>(100);
  const [seats, setSeats] = useState<number | string>("");
  const [error, setError] = useState<{ message: string; field: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const invalid = (message: string, field: string) => {
    setError({ message, field });
    document.getElementById(field)?.focus();
  };
  const bad = (id: string) => (error?.field === id ? ({ "aria-invalid": true, "aria-describedby": "college-promo-error" } as const) : {});

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const value = Number(discountValue);
    const cap = Number(seats);
    if (!collegeId) return invalid("Choose a college.", "college-promo-college");
    if (!code.trim()) return invalid("Promo code is required.", "college-promo-code");
    if (!(value > 0) || (discountType === "percentage" && value > 100)) return invalid(discountType === "percentage" ? "Enter a percent from 1 to 100." : "Enter an amount above 0.", "college-promo-value");
    if (!Number.isInteger(cap) || cap < 1) return invalid("Enter the number of seats, 1 or more.", "college-promo-seats");
    setSaving(true);
    try {
      const res = await csrfFetch("/api/admin/promo-codes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: code.trim().toUpperCase(), discountType, discountValue: discountType === "fixed" ? Math.round(value * 100) : value, maxUsages: cap, appliesTo: "intern", audience: "college", collegeId }),
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || "Could not create the code.");
      close();
      router.refresh();
    } catch (err) {
      setError({ message: err instanceof TypeError ? "Couldn't reach the server. Try again." : err instanceof Error ? err.message : "Could not create the code.", field: "" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 text-lg font-semibold tracking-[-0.02em]">
          <Tag className="size-5 text-brand-600" aria-hidden />
          New college code
        </DialogTitle>
        <DialogDescription className="text-sm">One code per college. Only its verified students can use it.</DialogDescription>
      </DialogHeader>
      <form onSubmit={save} className="space-y-4 pt-2">
        {error ? (
          <div id="college-promo-error" role="alert" className="rounded-apple-sm bg-danger-soft p-3 text-sm font-medium text-danger">
            {error.message}
          </div>
        ) : null}
        <div>
          <label htmlFor="college-promo-college" className={LABEL}>College</label>
          <select id="college-promo-college" {...bad("college-promo-college")} required value={collegeId} onChange={(e) => setCollegeId(e.target.value)} className={inputClass}>
            <option value="">Choose a college</option>
            {colleges.map((c) => (
              <option key={c.id} value={c.id} disabled={c.code !== null}>
                {c.name}{c.city ? `, ${c.city}` : ""}{c.code ? ` (has code ${c.code})` : ""}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="college-promo-code" className={LABEL}>Code</label>
          <input id="college-promo-code" {...bad("college-promo-code")} type="text" required value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="JKLU2026" className={`${inputClass} uppercase tracking-[0.08em]`} />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="college-promo-type" className={LABEL}>Type</label>
            <select id="college-promo-type" value={discountType} onChange={(e) => setDiscountType(e.target.value as "percentage" | "fixed")} className={inputClass}>
              <option value="percentage">Percentage</option>
              <option value="fixed">Fixed ₹</option>
            </select>
          </div>
          <div>
            <label htmlFor="college-promo-value" className={LABEL}>{discountType === "percentage" ? "Percent" : "Rupees"}</label>
            <input id="college-promo-value" {...bad("college-promo-value")} type="number" min="1" max={discountType === "percentage" ? "100" : undefined} required value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} className={`${inputClass} tabular-nums`} />
          </div>
        </div>
        <div>
          <label htmlFor="college-promo-seats" className={LABEL}>Seats</label>
          <input id="college-promo-seats" {...bad("college-promo-seats")} type="number" min="1" step="1" required value={seats} onChange={(e) => setSeats(e.target.value)} placeholder="300" className={`${inputClass} tabular-nums`} />
        </div>
        <DialogFooter className="sticky bottom-0 -mb-6 bg-background pt-2 pb-6">
          <button type="button" onClick={close} className={buttonClass({ variant: "ghost", size: "md" })}>Cancel</button>
          <button type="submit" disabled={saving} className={buttonClass({ variant: "primary", size: "md" })}>
            {saving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            Create code
          </button>
        </DialogFooter>
      </form>
    </>
  );
}
