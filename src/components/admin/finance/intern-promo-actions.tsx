"use client";

import { useState } from "react";
import { Building2, GraduationCap, Plus } from "lucide-react";

import { CollegePromoDialog, type CollegeChoice } from "@/components/admin/finance/college-promo-dialog";
import { PromoFormDialog } from "@/components/admin/promo-form-dialog";
import { useProgressRouter } from "@/components/layout/navigation-progress";
import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { csrfFetch } from "@/lib/client-fetch";
import type { PromoCode } from "@/lib/db/schema";
import { cn } from "@/lib/utils";

const AUDIENCES = ["intern"] as const;
const TEXT_ACTION = "inline-flex min-h-9 items-center rounded-sm px-2 text-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60 max-lg:min-h-11";
const CHOICE = "flex w-full items-center gap-3 rounded-apple-sm border border-ink-200 bg-surface p-4 text-left transition-colors hover:border-ink-400 hover:bg-ink-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** The screen's one primary button. It opens a first step: a code for Students or for Colleges (one per college). */
export function CreatePromoButton({ canMintWaiver, colleges }: { canMintWaiver: boolean; colleges: CollegeChoice[] }) {
  const [step, setStep] = useState<"choose" | "student" | "college" | null>(null);
  return (
    <>
      <button type="button" className={buttonClass({ variant: "primary", size: "md" })} onClick={() => setStep("choose")}>
        <Plus className="size-4" aria-hidden />
        Create new promo code
      </button>
      <Dialog open={step === "choose"} onOpenChange={(o) => !o && setStep(null)}>
        <DialogContent className="apple-admin max-w-md sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold tracking-[-0.02em]">Create new promo code</DialogTitle>
            <DialogDescription className="text-sm">Who is the code for?</DialogDescription>
          </DialogHeader>
          <div className="space-y-2 pt-2">
            <button type="button" className={CHOICE} onClick={() => setStep("student")}>
              <GraduationCap className="size-5 shrink-0 text-brand-600" aria-hidden />
              <span>
                <span className="block text-sm font-semibold text-ink-900">Create promo code for Students</span>
                <span className="block text-xs text-ink-600">Any student can use it at checkout.</span>
              </span>
            </button>
            <button type="button" className={CHOICE} onClick={() => setStep("college")}>
              <Building2 className="size-5 shrink-0 text-brand-600" aria-hidden />
              <span>
                <span className="block text-sm font-semibold text-ink-900">Create promo code for Colleges</span>
                <span className="block text-xs text-ink-600">One code per college, for its verified students.</span>
              </span>
            </button>
          </div>
        </DialogContent>
      </Dialog>
      <PromoFormDialog open={step === "student"} onOpenChange={(o) => !o && setStep(null)} editing={null} canMintWaiver={canMintWaiver} audiences={AUDIENCES} />
      <CollegePromoDialog open={step === "college"} onOpenChange={(o) => !o && setStep(null)} colleges={colleges} />
    </>
  );
}

/** A row's two actions: Edit (the shared dialog) and switching the code off or on (PUT isActive, the same call as the Promo codes screen). */
export function PromoRowActions({ promo, canMintWaiver }: { promo: PromoCode; canMintWaiver: boolean }) {
  const router = useProgressRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    setBusy(true);
    setError(null);
    const res = await csrfFetch(`/api/admin/promo-codes/${promo.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !promo.isActive }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      const data = (await res?.json().catch(() => null)) as { error?: string } | null;
      setError(data?.error ?? "Not saved. Try again.");
      return;
    }
    router.refresh();
  }

  return (
    <div className="flex flex-col items-end">
      <div className="flex items-center justify-end gap-1">
        <button type="button" className={TEXT_ACTION} onClick={() => setOpen(true)} aria-label={`Edit ${promo.code}`}>
          Edit
        </button>
        <button type="button" className={cn(TEXT_ACTION)} disabled={busy} onClick={toggle} aria-label={`${promo.isActive ? "Deactivate" : "Activate"} ${promo.code}`}>
          {promo.isActive ? "Deactivate" : "Activate"}
        </button>
      </div>
      <p role="alert" className={error ? "max-w-48 text-right text-xs text-danger" : "sr-only"}>{error}</p>
      <PromoFormDialog open={open} onOpenChange={setOpen} editing={promo} canMintWaiver={canMintWaiver} audiences={AUDIENCES} />
    </div>
  );
}
