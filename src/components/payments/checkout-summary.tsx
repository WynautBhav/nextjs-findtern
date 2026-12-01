"use client";

import { useState } from "react";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";

import { Pill } from "@/components/app/primitives";
import { scheduleSummary } from "@/lib/dues-display";
import { promoTotals } from "@/lib/checkout-selection";
import { FULL_TIME_FEE, feeRateLabel } from "@/lib/checkout";
import { planCreditUse } from "@/lib/employer-credit";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CheckoutPay } from "./checkout-pay";

export type SummaryLine = {
  id: string;
  internId: string;
  /** The candidate's profile (photo and initials before hire, as everywhere else). */
  profileHref: string;
  /** Initials before hire, the name after. */
  who: string;
  roleTitle: string;
  projectName: string | null;
  currency: "INR" | "USD";
  /** "3 months", "Month 2 of 3" or "Full-time role". */
  durationLabel: string;
  monthlyRateMinor: number | null;
  /** One-time hiring fee inside the upfront figure (0 on a later month). */
  feeMinor: number;
  /** The list amount of a hiring fee that is waived (free band): shown struck through with (FREE); 0 when none. */
  feeWaivedListMinor: number;
  /** The whole engagement paid now (or the full-time fee). */
  upfrontMinor: number;
  /** The monthly charges for the whole internship, before the upfront discount and without the hiring fee; 0 on a due month or full-time. */
  engagementMinor: number;
  /** What paying the whole internship now takes off the monthly charges (0 when it does not qualify). */
  upfrontDiscountMinor: number;
  /** That discount as a percent, for the wording (0 when none). */
  upfrontDiscountPercent: number;
  /** A running placement's due month (no fee); null on a new hire. */
  monthlyMinor: number | null;
  /** The hiring charge + Month 1 charge, paid now; months 2+ are due 2 days before the intern's pay day; null when not offered (score below 6, full-time). */
  postpaidMinor: number | null;
  /** YYYY-MM-DD each later month falls due, month 2 first (post-paid; month 1 is paid now). */
  schedule: string[];
  monthlyBlocked: string | null;
  /** A running monthly placement: only its due month can be paid. */
  due: boolean;
  /** Payments already made for this hire (the due month's index). */
  monthsPaid: number;
  /** YYYY-MM-DD the due month falls due. */
  dueOn: string | null;
  months: number;
  fullTimeCtcMinor: number | null;
  /** The full-time fee rate on the offer (8.33%, or 1% from a campus drive). */
  fullTimeFeeRate?: number | null;
};

type Mode = "upfront" | "monthly" | "postpaid";

/** Rolled-over timesheet credit per currency, oldest first ("Credit from Oct 2026"). */
export type CheckoutCredits = Record<"INR" | "USD", { id: string; amountMinor: number; label: string }[]>;

/**
 * Checkout, as one flow: pick the hire on the left, see exactly what is
 * charged on the right, pay. One hire per payment (legacy checkout), so an
 * invoice, a refund or a dispute always maps to one candidate. A new
 * hire (score 6+) pays the hiring charge + Month 1 charge now, then months 2+ as each falls
 * due, by default, or the whole internship now; a running placement pays
 * its due month.
 */
export function CheckoutSummary({
  employerId,
  lines,
  prefill,
  initialId,
  testMode = false,
  credits,
}: {
  employerId: string;
  testMode?: boolean;
  credits?: CheckoutCredits;
  lines: SummaryLine[];
  prefill: { name?: string; email?: string; contact?: string };
  /** Preselected line (?proposal=). */
  initialId?: string | null;
}) {
  const [selectedId, setSelectedId] = useState(lines.find((l) => l.id === initialId)?.id ?? lines[0]?.id ?? "");
  const line = lines.find((l) => l.id === selectedId) ?? lines[0];
  const [picked, setPicked] = useState<Mode>("postpaid");
  // A promo code is for the whole engagement paid upfront: while one is applied, monthly payment is locked.
  // A full-waiver code works on every plan, so it does not lock the plan; the plan picker clears it (the pay box below restarts with the plan).
  const [promo, setPromo] = useState<{ code: string; discountMinor: number; fullWaiver?: boolean } | null>(null);
  const promoApplied = promo !== null && !promo.fullWaiver;

  const canPostpaid = Boolean(line && line.postpaidMinor != null) && !promoApplied;
  const mode: Mode = line?.due ? "monthly" : canPostpaid ? picked : "upfront";
  const amountOf = (l: SummaryLine, m: Mode) =>
    l.due ? (l.monthlyMinor ?? 0) : m === "postpaid" && l.postpaidMinor != null ? l.postpaidMinor : l.upfrontMinor;
  const amountMinor = line ? amountOf(line, mode) : 0;
  const { discountMinor, totalMinor: beforeCreditMinor } = promoTotals(amountMinor, promo?.discountMinor ?? 0);
  // The same rule the server applies at checkout (lib/employer-credit.ts planCreditUse): never on a full waiver or in test mode.
  const credit = line && !testMode && !promo?.fullWaiver ? planCreditUse(credits?.[line.currency] ?? [], beforeCreditMinor) : { appliedMinor: 0, uses: [] };
  const creditLabelOf = (id: string) => credits?.[line?.currency ?? "INR"]?.find((c) => c.id === id)?.label ?? "Credit";
  const totalMinor = beforeCreditMinor - credit.appliedMinor;
  const m = (minor: number, cur: string) => formatMoney(minor, cur, { zeroLabel: false });
  // The one-time fee row: the amount when charged; struck through with (FREE) when the band is waived.
  const fee = line ? (
    line.feeMinor > 0 ? (
      <Row label="Hiring charge (one-time)">{m(line.feeMinor, line.currency)}</Row>
    ) : line.feeWaivedListMinor > 0 ? (
      <Row label="Hiring charge (one-time)">
        <s className="mr-1.5 font-normal text-text-subtle">{m(line.feeWaivedListMinor, line.currency)}</s>
        <span className="font-semibold text-success">(FREE)</span>
      </Row>
    ) : null
  ) : null;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
      {/* ── What can be paid ───────────────────────────────────────── */}
      <fieldset className="min-w-0">
        <legend className="mb-4 text-xl font-medium tracking-[-0.02em] text-ink-900">
          {lines.length === 1 ? "Ready to pay" : `${lines.length} ready to pay`}
          <span className="ml-2 text-sm font-normal text-ink-600">one hire per payment</span>
        </legend>
        <ul className="space-y-3">
          {lines.map((l) => {
            const selected = l.id === line?.id;
            return (
              <li key={l.id}>
                <label
                  className={cn(
                    "apple-spring tile-lift flex cursor-pointer gap-4 rounded-[24px] border bg-white p-5 shadow-tile",
                    "has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-brand-600/30",
                    selected ? "border-brand-600 ring-1 ring-brand-600" : "border-transparent ring-1 ring-ink-100 hover:ring-brand-300",
                  )}
                >
                  <input
                    type="radio"
                    name="checkout-line"
                    className="mt-1 size-4 shrink-0 accent-brand-700"
                    checked={selected}
                    onChange={() => {
                      setSelectedId(l.id);
                      setPromo(null);
                    }}
                  />
                  <span className="grid min-w-0 flex-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-[0.9375rem] font-semibold text-ink-900">{l.who}</span>
                        {l.due ? (
                          <Pill tone="waiting">{l.durationLabel}</Pill>
                        ) : l.fullTimeCtcMinor != null ? (
                          <Pill tone="new">Full-time</Pill>
                        ) : (
                          <Pill tone="live">Accepted</Pill>
                        )}
                      </span>
                      <span className="mt-0.5 block break-words text-sm text-ink-600">
                        {l.roleTitle}
                        {l.projectName && l.projectName !== l.roleTitle ? ` · ${l.projectName}` : ""}
                      </span>
                      <Link
                        href={l.profileHref}
                        className="mt-1 inline-flex min-h-6 items-center text-sm font-medium text-brand-700 underline-offset-4 hover:underline touch:min-h-11"
                      >
                        View profile<span className="sr-only"> of {l.who}</span>
                      </Link>
                      <span className="nums mt-1.5 block text-sm text-ink-600">
                        {l.fullTimeCtcMinor != null
                          ? `Annual CTC ${m(l.fullTimeCtcMinor, l.currency)}`
                          : l.due
                            ? l.dueOn
                              ? `Due ${formatDate(l.dueOn)}`
                              : "Next month of a running placement"
                            : `${l.durationLabel}${l.monthlyRateMinor != null ? ` · ${m(l.monthlyRateMinor, l.currency)}/month` : ""}`}
                      </span>
                    </span>
                    <span className="nums text-left sm:text-right">
                      <span className="block text-2xl font-light tracking-[-0.03em] text-ink-900">{m(amountOf(l, l.id === line?.id ? mode : picked), l.currency)}</span>
                      <span className="block text-xs text-text-subtle">
                        {l.due ? "this month" : l.fullTimeCtcMinor != null ? "one-time fee" : l.postpaidMinor != null && (l.id === line?.id ? mode : picked) === "postpaid" ? "hiring charge + month 1, due now" : "whole internship"}
                      </span>
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        <p className="mt-4 flex items-start gap-2 text-sm leading-relaxed text-ink-600">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-brand-700" aria-hidden />
          Amounts are the terms each candidate accepted, recalculated on our side before you pay. You see each candidate&apos;s name once the hire is paid.
        </p>
      </fieldset>

      {/* ── Order summary (sticky) ─────────────────────────────────── */}
      {line ? (
        <section aria-label="Order summary" className="min-w-0 rounded-[24px] bg-white p-6 shadow-tile ring-1 ring-ink-100 lg:sticky lg:top-24">
          <h2 className="text-base font-semibold text-ink-900">Order summary</h2>
          <p className="mt-0.5 truncate text-sm text-ink-600">
            {line.who} · {line.roleTitle}
          </p>

          {!line.due && line.fullTimeCtcMinor == null ? (
            <fieldset className="mt-4 min-w-0 border-t border-ink-100 pt-4">
              <legend className="float-left mb-2 w-full text-sm font-medium text-ink-800">How to pay</legend>
              <div className="clear-left space-y-1">
                <label
                  className={cn(
                    "flex min-h-11 items-center gap-2.5 rounded-apple-sm px-2 py-1 text-sm text-ink-800",
                    canPostpaid ? "cursor-pointer hover:bg-ink-50" : "opacity-60",
                  )}
                >
                  <input
                    type="radio"
                    name="checkout-mode"
                    className="size-4 shrink-0 accent-brand-700"
                    checked={mode === "postpaid"}
                    disabled={!canPostpaid}
                    onChange={() => {
                      setPicked("postpaid");
                      setPromo(null);
                    }}
                  />
                  <span className="min-w-0 flex-1">
                    {line.postpaidMinor != null ? `${m(line.postpaidMinor, line.currency)} now (hiring charge + Month 1 charge)${line.months > 1 ? ", then each later month's charge due 2 days before the month's pay date" : ""}` : "Each month's charge due 2 days before the month's pay date"}
                    <span className="block text-xs text-text-subtle">
                      {promoApplied ? "Not with a promo code" : canPostpaid ? "Recommended" : line.monthlyBlocked}
                    </span>
                  </span>
                </label>
                <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-apple-sm px-2 text-sm text-ink-800 hover:bg-ink-50">
                  <input
                    type="radio"
                    name="checkout-mode"
                    className="size-4 accent-brand-700"
                    checked={mode === "upfront"}
                    onChange={() => {
                      setPicked("upfront");
                      setPromo(null);
                    }}
                  />
                  <span className="min-w-0 flex-1">
                    Pay the whole internship now
                    <span className="block text-xs text-text-subtle">
                      {line.upfrontDiscountMinor > 0 ? (
                        <span className="nums font-medium text-success">Save {m(line.upfrontDiscountMinor, line.currency)} ({line.upfrontDiscountPercent}% off the monthly charges)</span>
                      ) : (
                        "Paid once, now"
                      )}
                    </span>
                  </span>
                  <span className="nums shrink-0 text-ink-700">{m(line.upfrontMinor, line.currency)}</span>
                </label>
              </div>
            </fieldset>
          ) : null}

          <dl className="mt-4 space-y-2 border-t border-ink-100 pt-4 text-sm">
            {line.fullTimeCtcMinor != null ? (
              <Row label={`Hiring fee (${feeRateLabel(line.fullTimeFeeRate ?? FULL_TIME_FEE)} of annual CTC)`}>{m(line.upfrontMinor, line.currency)}</Row>
            ) : (
              <>
                {mode === "postpaid" ? (
                  <>
                    {fee}
                    <Row label="Month 1 charge">{m(amountMinor - line.feeMinor, line.currency)}</Row>
                  </>
                ) : (
                  <>
                    <Row
                      label={
                        line.due
                          ? line.durationLabel
                          : line.monthlyRateMinor != null && line.engagementMinor > 0
                            ? `Monthly charges (${m(line.monthlyRateMinor, line.currency)} × ${line.months} month${line.months === 1 ? "" : "s"})`
                            : "Monthly charges, whole internship"
                      }
                    >
                      {m(line.due ? amountMinor : line.engagementMinor > 0 ? line.engagementMinor : amountMinor - line.feeMinor, line.currency)}
                    </Row>
                    {!line.due && line.upfrontDiscountMinor > 0 ? (
                      <div className="flex items-baseline justify-between gap-3">
                        <dt className="text-ink-600">Upfront discount ({line.upfrontDiscountPercent}%)</dt>
                        <dd className="nums font-medium text-success">−{m(line.upfrontDiscountMinor, line.currency)}</dd>
                      </div>
                    ) : null}
                    {!line.due ? fee : null}
                  </>
                )}
              </>
            )}
            {line && promo && discountMinor > 0 ? <Row label={`Promo ${promo.code}`}>{`−${m(discountMinor, line.currency)}`}</Row> : null}
            {line ? credit.uses.map((u) => <Row key={u.id} label={creditLabelOf(u.id)}>{`−${m(u.minor, line.currency)}`}</Row>) : null}
            {line && promo?.fullWaiver ? (
              <p role="status" className="rounded-apple-sm bg-success-soft px-3 py-2 text-xs font-medium text-success">
                Complimentary (full waiver): nothing is charged, hiring fee included.
              </p>
            ) : null}
            <div className="flex items-baseline justify-between gap-3 border-t border-ink-100 pt-3">
              <dt className="text-sm font-medium text-ink-800">{mode === "upfront" ? "Total" : "Due now"}</dt>
              <dd className="nums text-4xl font-light tracking-[-0.04em] text-ink-900">{m(totalMinor, line.currency)}</dd>
            </div>
          </dl>

          {/* What paying it all now is worth: the same internship month by month, and the difference. */}
          {!line.due && line.fullTimeCtcMinor == null && line.upfrontDiscountMinor > 0 ? (
            <p className="nums mt-4 rounded-apple-sm bg-success-soft px-3 py-2 text-sm text-ink-800">
              {mode === "upfront" ? (
                <>
                  Paid month by month, this internship costs {m(line.engagementMinor + line.feeMinor, line.currency)} in total. Paying it all now costs{" "}
                  {m(line.upfrontMinor, line.currency)}, so you save <span className="font-semibold text-success">{m(line.upfrontDiscountMinor, line.currency)}</span>. The hiring charge is never discounted.
                </>
              ) : (
                <>
                  Pay the whole internship now and save <span className="font-semibold text-success">{m(line.upfrontDiscountMinor, line.currency)}</span>: {m(line.upfrontMinor, line.currency)} instead of{" "}
                  {m(line.engagementMinor + line.feeMinor, line.currency)} month by month.
                </>
              )}
            </p>
          ) : null}

          {mode === "postpaid" && line.schedule.length > 0 ? (
            <div className="mt-4 border-t border-ink-100 pt-4 text-sm">
              <p className="font-medium text-ink-800">{scheduleSummary(line.schedule, line.monthlyRateMinor, (n) => m(n, line.currency))}</p>
              <p className="mt-0.5 text-xs text-text-subtle">Each month is due 2 days before the intern&apos;s pay day. You can pay the next month any time.</p>
            </div>
          ) : null}

          <div className="mt-4">
            <CheckoutPay
              key={`${line.id}:${mode}`}
              employerId={employerId}
              currency={line.currency}
              amountMinor={amountMinor}
              prefill={prefill}
              proposalIds={[line.id]}
              mode={mode}
              paymentIndex={line.monthsPaid}
              testMode={testMode}
              creditMinor={credit.appliedMinor}
              onPromoChange={setPromo}
            />
          </div>
          <p className="mt-4 text-xs leading-relaxed text-text-subtle">
            {line.currency === "INR" ? "Prices include GST. " : "Billed in US dollars. "}
            {promo?.fullWaiver ? "A full-waiver code covers the hiring fee too." : "The one-time hiring fee is never discounted by an ordinary code."}{" "}
            <Link href="/employer/orders" className="font-medium text-brand-700 underline-offset-4 hover:underline">
              Past payments
            </Link>
          </p>
        </section>
      ) : null}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-ink-600">{label}</dt>
      <dd className="nums font-medium text-ink-900">{children}</dd>
    </div>
  );
}
