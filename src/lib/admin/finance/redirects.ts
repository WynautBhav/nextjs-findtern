import { LEGACY_FINANCE_ROUTES } from "./contract.ts";

type FinanceRedirect = { source: string; destination: string; permanent: true; has?: [{ type: "query"; key: "tab"; value: string }] };

/**
 * The old Finance URLs as Next.js redirects (for `redirects()` in next.config.ts): 308, one per LEGACY_FINANCE_ROUTES row.
 * Next tries redirects in order, so the `?tab=` rows come before the plain one of the same path.
 * Next merges the old URL's query into the destination (destination keys win), so other params (range, q ...) carry over
 * and `tab` stays on the new URL as a stale param: the Finance pages read only their own keys and ignore it.
 */
export function legacyFinanceRedirects(): FinanceRedirect[] {
  const make = (r: (typeof LEGACY_FINANCE_ROUTES)[number]): FinanceRedirect => ({
    source: r.from,
    destination: r.to,
    permanent: true,
    ...(r.tab ? { has: [{ type: "query", key: "tab", value: r.tab }] as FinanceRedirect["has"] } : {}),
  });
  return [...LEGACY_FINANCE_ROUTES.filter((r) => r.tab), ...LEGACY_FINANCE_ROUTES.filter((r) => !r.tab)].map(make);
}
