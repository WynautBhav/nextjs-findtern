"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { buttonClass } from "@/components/ui/button";
import { StipendDialog, type StipendPreset } from "@/app/admin/billing/stipend-dialog";

/**
 * "Enter a new payment" (Payments to candidates) and "Record salary paid" (a payroll row): one button, the existing
 * payment dialog. A stipend or a payroll salary; completion bonuses keep their own flow and refunds go through the
 * guarantee refund flow. With `preset` the candidate, type and offer are fixed. The page refreshes after a save, so
 * the new payment is in the list and the figures at once.
 */
export function EnterPaymentButton({ label = "Enter a new payment", preset, variant = "primary", kinds = ["stipend", "payroll"] }: { label?: string; preset?: StipendPreset; variant?: "primary" | "outline"; kinds?: ("stipend" | "payroll")[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  return (
    <>
      <button type="button" onClick={() => { setSaved(null); setOpen(true); }} className={buttonClass({ variant, size: variant === "outline" ? "sm" : "md" })}>
        {label}
      </button>
      {saved ? (
        <p role="status" className="basis-full text-sm text-text-subtle">
          {saved}
        </p>
      ) : null}
      {open ? (
        <StipendDialog
          edit={null}
          kinds={kinds}
          preset={preset}
          onClose={() => setOpen(false)}
          onSaved={(message) => {
            setOpen(false);
            setSaved(message);
            router.refresh();
          }}
        />
      ) : null}
    </>
  );
}
