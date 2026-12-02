"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";

import { PromoFormDialog } from "@/components/admin/promo-form-dialog";
import { useProgressRouter } from "@/components/layout/navigation-progress";
import { buttonClass } from "@/components/ui/button";
import { csrfFetch } from "@/lib/client-fetch";
import type { PromoCode } from "@/lib/db/schema";
import { cn } from "@/lib/utils";

const AUDIENCES = ["intern"] as const;
const TEXT_ACTION = "inline-flex min-h-9 items-center rounded-sm px-2 text-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60 max-lg:min-h-11";

/** The screen's one primary button: a new Individual promo code. College codes are one per college, set on its page. */
export function CreatePromoButton({ canMintWaiver }: { canMintWaiver: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={buttonClass({ variant: "primary", size: "md" })} onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden />
        Create new promo
      </button>
      <PromoFormDialog
        open={open}
        onOpenChange={setOpen}
        editing={null}
        canMintWaiver={canMintWaiver}
        audiences={AUDIENCES}
        note={
          <>
            College codes are set on the{" "}
            <Link href="/admin/colleges" className="font-medium underline underline-offset-2">
              college&apos;s page
            </Link>
            .
          </>
        }
      />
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
