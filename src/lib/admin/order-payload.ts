const HIDDEN = /signature|secret|token|password|cvv|card/i;
const MAX_DEPTH = 12;

function scrub(value: unknown, depth: number): unknown {
  if (depth > MAX_DEPTH) return "[too deep]";
  if (Array.isArray(value)) return value.map((v) => scrub(v, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, HIDDEN.test(k) ? "[hidden]" : scrub(v, depth + 1)]));
  }
  return value;
}

/** An order's stored gateway payload for the admin "Gateway payload" panel: everything the old Orders dialog showed, minus secrets. */
export function gatewayPayload(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (scrub(raw, 0) as Record<string, unknown>) : {};
}
