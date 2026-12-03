"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Tag } from "lucide-react";

import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { csrfFetch } from "@/lib/client-fetch";
import type { PromoCode } from "@/lib/db/schema";
import { fullDiscountUsesWaiver } from "@/lib/admin/promo-edit-rules";
import { openPicker } from "@/components/admin/date-input";
import { isoToIstInput, istInputToIso } from "@/lib/admin/promo-form-time";
import { COLLEGE_CODE_LOCKED, promoExpiryProblem, type PromoAppliesTo } from "@/lib/promo-rules";

export const inputClass =
  "mt-1.5 min-h-11 w-full rounded-apple-sm border border-ink-200 bg-surface px-3 text-base sm:text-sm text-ink-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring placeholder:text-text-subtle focus:border-brand-500";

const AUDIENCE_LABEL: Record<PromoAppliesTo, string> = {
  both: "Interns and companies",
  intern: "Interns only (activation fee)",
  employer: "Companies only (hiring checkout)",
  subscription: "Employer subscription (Findtern Pro)",
};

/** What a save changed: a new row, or the edited fields of an existing one (the caller patches its own list). */
export type PromoSaved = { mode: "create"; promo: PromoCode } | { mode: "edit"; id: string; patch: Partial<PromoCode> };

/**
 * The create / edit promo code dialog, shared by the Promo codes screen and Billing > Intern > Promo codes. Same fields,
 * rules and API as ever (POST /api/admin/promo-codes, PUT /api/admin/promo-codes/[id]); the form mounts only while the
 * dialog is open, so it starts fresh from `editing` each time.
 */
export function PromoFormDialog({
  open,
  onOpenChange,
  editing,
  canMintWaiver = false,
  onWaiver,
  audiences = ["both", "intern", "employer", "subscription"],
  note,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: PromoCode | null;
  /** Finance (transactions:write): may create full-waiver codes. */
  canMintWaiver?: boolean;
  /** A 100% code for a non-intern audience is a full-waiver code: the caller opens its dialog. Without it, the form says where to make one. */
  onWaiver?: (audience: PromoAppliesTo) => void;
  /** The "Who can use it" choices. */
  audiences?: readonly PromoAppliesTo[];
  /** One short line under the title (where a kind of code is set instead). */
  note?: React.ReactNode;
  onSaved?: (saved: PromoSaved) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="apple-admin max-w-md sm:max-w-lg">
        <PromoForm editing={editing} canMintWaiver={canMintWaiver} onWaiver={onWaiver} audiences={audiences} note={note} onSaved={onSaved} close={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function PromoForm({
  editing,
  canMintWaiver,
  onWaiver,
  audiences,
  note,
  onSaved,
  close,
}: {
  editing: PromoCode | null;
  canMintWaiver: boolean;
  onWaiver?: (audience: PromoAppliesTo) => void;
  audiences: readonly PromoAppliesTo[];
  note?: React.ReactNode;
  onSaved?: (saved: PromoSaved) => void;
  close: () => void;
}) {
  const router = useRouter();
  // A college code's discount, audience and cap are changed on the college screen only.
  const collegeLocked = Boolean(editing?.collegeId);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  /** The dialog field (its id) the error is about, so it is marked invalid and focused. */
  const [errorField, setErrorField] = useState<string | null>(null);

  const [code, setCode] = useState(editing?.code ?? "");
  const [description, setDescription] = useState(editing?.description ?? "");
  const [discountType, setDiscountType] = useState<"percentage" | "fixed">(editing?.discountType === "fixed" ? "fixed" : "percentage");
  const [discountValue, setDiscountValue] = useState<number | string>(editing ? (editing.discountType === "fixed" ? editing.discountValue / 100 : editing.discountValue) : 10);
  const [maxUsages, setMaxUsages] = useState<number | string>(editing?.maxUsages ?? "");
  const [minOrderAmountRupees, setMinOrderAmountRupees] = useState<number | string>(editing?.minOrderAmountMinor ? editing.minOrderAmountMinor / 100 : "");
  // The date fields are IST, whatever zone the admin's browser is in.
  const [validFrom, setValidFrom] = useState(isoToIstInput(editing?.validFrom));
  const [validUntil, setValidUntil] = useState(isoToIstInput(editing?.validUntil));
  const [isActive, setIsActive] = useState(editing?.isActive ?? true);
  const [reusable, setReusable] = useState(editing?.reusable ?? false);
  const [appliesTo, setAppliesTo] = useState<PromoAppliesTo>(
    editing ? (editing.appliesTo === "intern" || editing.appliesTo === "employer" || editing.appliesTo === "subscription" ? editing.appliesTo : "both") : "intern",
  );

  function invalid(message: string, field: string) {
    setErrorMsg(message);
    setErrorField(field);
    document.getElementById(field)?.focus();
  }

  /** aria-invalid and the link to the dialog's error text, for the field the error is about. */
  const bad = (id: string) => (errorField === id ? ({ "aria-invalid": true, "aria-describedby": "promo-error" } as const) : {});

  async function handleSave(e: React.FormEvent) {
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
    if (!editing && fullDiscountUsesWaiver({ discountType, discountValue: valNum, appliesTo })) {
      if (!canMintWaiver) {
        invalid("A 100% code for this audience is a full-waiver code. Ask someone with finance access to create it.", "promo-value");
        return;
      }
      if (!onWaiver) {
        invalid("A 100% code for this audience is a full-waiver code. Create it on the Promo codes page.", "promo-value");
        return;
      }
      close();
      onWaiver(appliesTo);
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
      const payload = {
        code: trimmedCode,
        // null clears a field that was set before.
        description: description.trim() || null,
        discountType,
        discountValue: stored,
        maxUsages: maxUsages !== "" ? Number(maxUsages) : null,
        minOrderAmountMinor: minOrderAmountRupees !== "" ? Math.round(Number(minOrderAmountRupees) * 100) : null,
        validFrom: istInputToIso(validFrom),
        validUntil: istInputToIso(validUntil),
        isActive,
        reusable,
        appliesTo,
        // A new intern code from this form is a student code; a college's code is made in its own dialog.
        ...(!editing && appliesTo === "intern" ? { audience: "student" as const } : {}),
      };
      const res = await csrfFetch(editing ? `/api/admin/promo-codes/${editing.id}` : "/api/admin/promo-codes", {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || (editing ? "Failed to update promo code." : "Failed to create promo code."));
      }
      if (editing) {
        onSaved?.({
          mode: "edit",
          id: editing.id,
          patch: {
            ...payload,
            validFrom: payload.validFrom ? new Date(payload.validFrom) : null,
            validUntil: payload.validUntil ? new Date(payload.validUntil) : null,
            updatedAt: new Date(),
          },
        });
      } else {
        const data = await res.json();
        if (data.promo) onSaved?.({ mode: "create", promo: data.promo });
      }
      close();
      router.refresh();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "An error occurred.");
    } finally {
      setSaving(false);
    }
  }

  // Warn before saving: a code that ends in the past is refused by the server too. An unchanged date on an edit is allowed.
  const untilIso = istInputToIso(validUntil);
  const pastUntil = untilIso ? promoExpiryProblem(new Date(untilIso), editing?.validUntil ? new Date(editing.validUntil) : null) : null;

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 text-lg font-semibold tracking-[-0.02em]">
          <Tag className="size-5 text-brand-600" />
          {editing ? "Edit code" : "New code"}
        </DialogTitle>
        <DialogDescription className="text-sm">{editing ? "Update terms, limits or discount." : "A voucher employers or interns apply at checkout."}</DialogDescription>
      </DialogHeader>

      <form onSubmit={handleSave} className="space-y-4 pt-2">
        {note && !editing ? <p className="text-sm text-ink-700">{note}</p> : null}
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
          <input id="promo-desc" type="text" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Early adopter discount" className={inputClass} />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="promo-type" className="block text-sm font-semibold text-ink-800">
              Type
            </label>
            <select id="promo-type" value={discountType} disabled={collegeLocked} onChange={(e) => setDiscountType(e.target.value as "percentage" | "fixed")} className={inputClass}>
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
        {!editing && fullDiscountUsesWaiver({ discountType, discountValue: Number(discountValue), appliesTo }) ? (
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
            <p id="promo-max-help" className="mt-1 text-xs text-ink-600">
              {reusable ? "An account can use this code again. This is the total across all uses." : "Each account can use a code once. This is the total across all accounts."}
            </p>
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
            <input id="promo-from" type="datetime-local" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} onClick={(e) => openPicker(e.currentTarget)} className={inputClass} />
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
              onClick={(e) => openPicker(e.currentTarget)}
              aria-describedby="promo-until-help"
              className={inputClass}
            />
            <p id="promo-until-help" className="mt-1 text-xs text-ink-600">Ends at this time, IST.</p>
            {pastUntil ? <p role="alert" className="mt-1 text-xs font-semibold text-danger">{pastUntil}</p> : null}
          </div>
        </div>

        <div className="flex items-center justify-between rounded-apple-sm bg-ink-50 px-3 py-2">
          <span className="text-sm font-medium text-ink-800">Active{isActive ? "" : " · disabled"}</span>
          <Switch checked={isActive} onCheckedChange={setIsActive} aria-label="Active status" />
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
            {(audiences.includes(appliesTo) ? audiences : [...audiences, appliesTo]).map((a) => (
              <option key={a} value={a}>{AUDIENCE_LABEL[a]}</option>
            ))}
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
          <button type="button" onClick={close} className={buttonClass({ variant: "ghost", size: "md" })}>
            Cancel
          </button>
          <button type="submit" disabled={saving} className={buttonClass({ variant: "primary", size: "md" })}>
            {saving && <Loader2 className="size-4 animate-spin" />}
            {editing ? "Save changes" : "Create code"}
          </button>
        </DialogFooter>
      </form>
    </>
  );
}
