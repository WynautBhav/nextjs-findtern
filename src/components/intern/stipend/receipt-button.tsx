"use client";

import { useState } from "react";
import { Download } from "lucide-react";

import { downloadInvoice } from "@/lib/invoice";

/** Downloads the payment advice for one paid payout. The HTML is rendered on the server from the session's own payout. */
export function ReceiptButton({ html, fileName }: { html: string; fileName: string }) {
  const [error, setError] = useState(false);
  return (
    <span className="mt-1 block">
      <button
        type="button"
        onClick={() => {
          setError(false);
          downloadInvoice(html, fileName).catch(() => setError(true));
        }}
        className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring touch:min-h-11"
      >
        <Download className="size-3" aria-hidden /> Payment advice
      </button>
      {error ? <span role="alert" className="ml-2 text-xs text-danger">Could not generate it. Try again.</span> : null}
    </span>
  );
}
