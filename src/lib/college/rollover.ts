/**
 * Rolling a college's bonus balance over to its next order (owner rule, 1 Dec 2026), pure so the route, the order
 * creation and the tests share one answer. Paise, integers. No expiry; a balance is rolled or withdrawn, never both:
 * a rollover is a wallet debit, so the withdrawable balance already excludes it, and a rollover waits while a withdrawal is open.
 */

const rupees = (minor: number) => `₹${(minor / 100).toLocaleString("en-IN", { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** Null when `amountMinor` may be rolled over; otherwise the reason. */
export function rolloverProblem(input: { amountMinor: unknown; balanceMinor: number; openRequestMinor: number | null }): string | null {
  const { amountMinor } = input;
  if (typeof amountMinor !== "number" || !Number.isInteger(amountMinor)) return "Enter a valid amount.";
  if (amountMinor <= 0) return "Enter an amount above zero.";
  if (input.openRequestMinor !== null) return "A withdrawal is waiting. Pay or reject it first; a balance cannot be both withdrawn and rolled over.";
  if (amountMinor > input.balanceMinor) return `That is more than the balance (${rupees(input.balanceMinor)}).`;
  return null;
}

/** The credit a new order takes: what was rolled over and not yet used, never more than the order itself. The rest stays for the next order. */
export function rolloverCredit(input: { rolledMinor: number; usedMinor: number; orderAmountMinor: number }): { availableMinor: number; appliedMinor: number } {
  const availableMinor = Math.max(0, input.rolledMinor - input.usedMinor);
  return { availableMinor, appliedMinor: Math.min(availableMinor, Math.max(0, input.orderAmountMinor)) };
}
