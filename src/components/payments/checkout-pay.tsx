"use client";

/**
 * Employer pay button.
 *
 * One button per currency total on the checkout page - a Razorpay order is
 * single-currency, and silently converting would bill the employer the wrong
 * amount, so mixed carts are paid as separate orders.
 *
 * Flow: create the order server-side (`POST .../payment/razorpay/order`,
 * which also writes the `created` employer_payments row), open the modal,
 * then verify the HMAC signature server-side before anything counts as paid.
 * The client never decides a price; it only carries ids between the two
 * server routes.
 */

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, CreditCard, Loader2, Tag } from "lucide-react";

import { csrfFetch } from "@/lib/client-fetch";
import { AFTER_PAYMENT_HREF } from "@/lib/checkout-selection";
import { formatMoney } from "@/lib/format";
import { loadRazorpay, RAZORPAY_THEME_COLOR } from "./razorpay-client";
import { buttonClass } from "@/components/ui/button";
import { fieldClass } from "@/components/employer/ui-tokens";
import { cn } from "@/lib/utils";

type Props = {
  employerId: string;
  currency: "INR" | "USD";
  amountMinor: number;
  prefill: { name?: string; email?: string; contact?: string };
  /** Pay for these accepted proposals only. */
  proposalIds?: string[];
  mode?: "upfront" | "monthly" | "postpaid";
  /** Payments already made for this hire (0 = first), so a repeat submit can't pay the next month. */
  paymentIndex?: number;
  /** PAYMENTS_MODE=free: the order completes without Razorpay. */
  testMode?: boolean;
  /** Rolled-over timesheet credit the server takes off this payment (shown on the button); 0 when none. */
  creditMinor?: number;
  /** Tells the page which promo is applied (and its discount), so it can lock the monthly option and show the discounted total. */
  onPromoChange?: (promo: { code: string; discountMinor: number; fullWaiver?: boolean } | null) => void;
};

type AppliedPromo = { code: string; discountMinor: number; fullWaiver?: boolean };

// fetch rejects with a TypeError ("Failed to fetch") when offline; never show that raw.
function errorText(e: unknown, fallback: string): string {
  if (e instanceof TypeError) return "Couldn't reach the server. Check your connection and try again.";
  return e instanceof Error && e.message ? e.message : fallback;
}

export function CheckoutPay({ employerId, currency, amountMinor, prefill, proposalIds, mode = "upfront", paymentIndex = 0, testMode = false, creditMinor = 0, onPromoChange }: Props) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "busy" | "paid">("idle");
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [promo, setPromo] = useState<AppliedPromo | null>(null);
  // A second click in the same tick, before `state` has re-rendered, must not start a second payment.
  const inFlight = useRef(false);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const payable = Math.max(0, (promo ? Math.max(0, amountMinor - promo.discountMinor) : amountMinor) - creditMinor);
  // Credit covers the whole payment: the server completes it without Razorpay.
  const covered = creditMinor > 0 && payable === 0;
  // A full-waiver code makes the order free: no Razorpay popup, the server completes the hire itself.
  const waived = Boolean(promo?.fullWaiver) && payable === 0;
  // An ordinary promo code is for upfront payment only (the server refuses it on monthly); a full-waiver code works on any plan.
  const needsUpfront = mode !== "upfront";
  const hintId = `promo-hint-${currency}`;
  const setPromoApplied = (next: AppliedPromo | null) => {
    setPromo(next);
    onPromoChange?.(next);
  };

  async function applyCode() {
    if (!code.trim()) return;
    setChecking(true);
    setPromoError(null);
    setPromoApplied(null);
    try {
      const res = await csrfFetch(
        `/api/employer/${encodeURIComponent(employerId)}/payment/validate-promo`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: code.trim(), currency, proposalIds, mode }),
        },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "That code did not work.");
      setPromoApplied({ code: body.code, discountMinor: Number(body.discountMinor) || 0, ...(body.fullWaiver === true ? { fullWaiver: true } : {}) });
    } catch (e) {
      setPromoError(errorText(e, "That code did not work. Try again."));
    } finally {
      setChecking(false);
    }
  }

  async function pay() {
    if (inFlight.current) return;
    inFlight.current = true;
    setState("busy");
    setError(null);
    try {
      const [Razorpay, order] = await Promise.all([
        testMode || waived || covered ? Promise.resolve(null) : loadRazorpay(),
        csrfFetch(`/api/employer/${encodeURIComponent(employerId)}/payment/razorpay/order`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ currency, promoCode: promo?.code, proposalIds, mode, paymentIndex }),
        }).then(async (res) => {
          const body = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(body.error ?? "Could not create the payment order.");
          return body as { orderId: string; amount: number; currency: string; keyId: string; free?: boolean };
        }),
      ]);

      // Test mode: the server already settled the order.
      if (order.free || !Razorpay) {
        setState("paid");
        router.refresh(); // drop pages cached from before the payment
        router.replace(AFTER_PAYMENT_HREF);
        return;
      }

      const rzp = new Razorpay({
        key: order.keyId,
        order_id: order.orderId,
        amount: order.amount,
        currency: order.currency,
        name: "Findtern",
        description: `Internship payment (${order.currency})`,
        prefill,
        theme: { color: RAZORPAY_THEME_COLOR },
        modal: {
          ondismiss: () => {
            setState("idle");
            // Closed without paying: drop the open order so it isn't left dangling.
            void csrfFetch(`/api/employer/${encodeURIComponent(employerId)}/payment/cancel`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ orderId: order.orderId }),
            });
          },
        },
        handler: async (response) => {
          try {
            const res = await csrfFetch(
              `/api/employer/${encodeURIComponent(employerId)}/payment/razorpay/verify`,
              {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  orderId: response.razorpay_order_id,
                  paymentId: response.razorpay_payment_id,
                  signature: response.razorpay_signature,
                }),
              },
            );
            const body = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(body.error ?? "Payment could not be verified.");
            setState("paid");
            router.refresh(); // drop pages cached from before the payment
            router.replace(AFTER_PAYMENT_HREF);
          } catch (e) {
            // The gateway may already have debited: no "try again" here, or a second Pay can charge twice.
            const why = e instanceof TypeError ? "Couldn't reach the server to confirm the payment." : errorText(e, "Payment could not be verified.");
            setError(`${why} If money was debited, it shows under Orders once the gateway confirms it.`);
            setState("idle");
          }
        },
      });

      rzp.on("payment.failed", (response) => {
        setError(response.error.description || "The payment failed. No money was taken.");
        setState("idle");
      });

      rzp.open();
    } catch (e) {
      setError(errorText(e, "Couldn't start the payment. Try again."));
      setState("idle");
    } finally {
      // While the Razorpay popup is open the button stays disabled (state "busy"), so releasing the guard here is safe.
      inFlight.current = false;
    }
  }

  if (state === "paid") {
    return (
      <div role="status" className="rounded-apple-md border border-brand-200 bg-brand-50 p-4 text-sm leading-relaxed text-brand-800">
        {waived ? "Payment received (complimentary, full waiver). The hire is under" : "Payment received. The hire and its invoice are under"}{" "}
        <a href="/employer/orders" className="font-semibold underline underline-offset-4">
          Orders
        </a>
        .
      </div>
    );
  }

  return (
    <div>
      <div className="mb-3">
        <label htmlFor={`promo-${currency}`} className="sr-only">
          Promo code
        </label>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Tag className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-ink-500" aria-hidden />
            <input
              id={`promo-${currency}`}
              value={code}
              onChange={(e) => {
                setCode(e.target.value.toUpperCase());
                if (promo) setPromoApplied(null);
              }}
              placeholder="Promo code"
              autoComplete="off"
              aria-describedby={needsUpfront ? hintId : undefined}
              className={cn(fieldClass, "pl-8 uppercase placeholder:normal-case")}
            />
          </div>
          <button
            type="button"
            onClick={applyCode}
            disabled={!code.trim() || checking || state === "busy"}
            className={buttonClass({ variant: "outline", size: "sm", className: "min-h-11" })}
          >
            {checking ? <Loader2 className="size-4 animate-spin" aria-hidden /> : "Apply"}
          </button>
        </div>
        {promoError ? (
          <p className="mt-1.5 text-xs text-danger" role="alert">
            {promoError}
          </p>
        ) : promo ? (
          <p className="mt-1.5 text-xs text-success" role="status">
            {waived
              ? `FULL WAIVER applied: ${formatMoney(promo.discountMinor, currency)} waived. Nothing is charged.`
              : `${promo.code} applied: ${formatMoney(promo.discountMinor, currency)} off`}
          </p>
        ) : needsUpfront ? (
          <p id={hintId} className="mt-1.5 text-xs text-text-subtle">
            An ordinary promo code only works when the whole engagement is paid upfront. A full-waiver code works on any plan.
          </p>
        ) : null}
      </div>
      <button
        type="button"
        onClick={() => pay()}
        disabled={state === "busy"}
        className={buttonClass({ variant: "primary", block: true, className: "nums" })}
      >
        {state === "busy" ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : waived ? (
          <CheckCircle2 className="size-4" aria-hidden />
        ) : (
          <CreditCard className="size-4" aria-hidden />
        )}
        {testMode ? "Complete for free (test mode)" : waived ? "Complete hire (free, code applied)" : covered ? "Complete payment (covered by credit)" : `Pay ${formatMoney(payable, currency)}`}
        {(promo || creditMinor > 0) && !testMode && !waived ? (
          <span className="text-xs font-normal line-through opacity-70">
            {formatMoney(amountMinor, currency)}
          </span>
        ) : null}
      </button>
      {error ? (
        <p className="mt-2 text-pretty text-xs leading-relaxed text-danger">{error}</p>
      ) : testMode || waived ? (
        <p className="mt-2 text-xs leading-relaxed text-text-subtle">
          {waived ? "No payment is taken. The hire completes as if it were paid." : "Test mode: no payment is taken. The hire completes as if it were paid."}
        </p>
      ) : (
        <p className="mt-2 text-xs leading-relaxed text-text-subtle">
          Razorpay handles the card details; this site never sees them. The signature is verified
          server-side before the payment counts.
        </p>
      )}
    </div>
  );
}
